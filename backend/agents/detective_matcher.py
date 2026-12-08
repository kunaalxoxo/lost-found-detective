"""DetectiveMatcherAgent: hybrid vector + geo + causal time scoring and reasoning."""

from __future__ import annotations

import json

from backend.models.schemas import (
    DetectiveMatchCandidateResult,
    DetectiveMatcherOutput,
    ItemInternalRecord,
    ScoreBreakdown,
)
from backend.services.genai_client import GenAIClientWrapper
from backend.services.matching_math import (
    compute_geo_score,
    compute_hybrid_score,
    compute_time_score,
    cosine_similarity,
    passes_causal_time_filter,
    qualifies_as_candidate,
)

MIN_CONFIRMED_CONFIDENCE = 0.60


class DetectiveMatcherAgent:
    """Evaluates opposite-type candidate items using hybrid math and Gemini reasoning."""

    def __init__(self, genai: GenAIClientWrapper) -> None:
        self.genai = genai

    def _score_candidate(
        self,
        source: ItemInternalRecord,
        candidate: ItemInternalRecord,
    ) -> ScoreBreakdown | None:
        """Compute hybrid breakdown for an opposite-type candidate, or None if filtered."""
        if candidate.status == "recovered":
            return None
        lost_item = source if source.type == "lost" else candidate
        found_item = candidate if source.type == "lost" else source
        if not passes_causal_time_filter(lost_item.event_timestamp, found_item.event_timestamp):
            return None

        vec_score = cosine_similarity(source.embedding, candidate.embedding)
        if vec_score < 0.35:
            return None

        geo_score = compute_geo_score(
            source.location.lat,
            source.location.lng,
            candidate.location.lat,
            candidate.location.lng,
        )
        time_score = compute_time_score(lost_item.event_timestamp, found_item.event_timestamp)
        cat_match = source.category == candidate.category
        breakdown = compute_hybrid_score(
            vector_score=vec_score,
            geo_score=geo_score,
            time_score=time_score,
            category_match=cat_match,
        )
        if qualifies_as_candidate(vec_score, breakdown.hybrid_score, cat_match):
            return breakdown
        return None

    def _select_results(
        self,
        source: ItemInternalRecord,
        top_candidates: list[tuple[ItemInternalRecord, ScoreBreakdown]],
        llm_out: DetectiveMatcherOutput | None,
    ) -> list[tuple[ItemInternalRecord, ScoreBreakdown, DetectiveMatchCandidateResult]]:
        """Filter and rank candidate results from LLM reasoning or deterministic fallback."""
        if llm_out and llm_out.ranked_matches:
            by_id = {cand.id: (cand, br) for cand, br in top_candidates}
            results = [
                (*by_id[res.candidate_id], res)
                for res in llm_out.ranked_matches
                if res.candidate_id in by_id
                and res.confirmed_match
                and res.adjusted_confidence >= MIN_CONFIRMED_CONFIDENCE
            ]
        else:
            results = [
                (
                    cand,
                    br,
                    DetectiveMatchCandidateResult(
                        candidate_id=cand.id,
                        confirmed_match=True,
                        adjusted_confidence=br.hybrid_score,
                        reasoning_trace=(
                            f"Matched {source.category} near {cand.location.label} "
                            f"(vector={br.vector:.2f}, geo={br.geo:.2f}, time={br.time:.2f})."
                        ),
                    ),
                )
                for cand, br in top_candidates
                if br.hybrid_score >= MIN_CONFIRMED_CONFIDENCE
            ]
        results.sort(key=lambda x: x[2].adjusted_confidence, reverse=True)
        return results

    async def find_matches(
        self,
        source: ItemInternalRecord,
        opposite_items: list[ItemInternalRecord],
        top_k: int = 5,
    ) -> list[tuple[ItemInternalRecord, ScoreBreakdown, DetectiveMatchCandidateResult]]:
        """Score opposite-type open/matched items and return ranked confirmed matches."""
        scored = [
            (cand, br)
            for cand in opposite_items
            if (br := self._score_candidate(source, cand)) is not None
        ]
        if not scored:
            return []

        scored.sort(key=lambda pair: pair[1].hybrid_score, reverse=True)
        top_candidates = scored[:top_k]

        prompt_payload = {
            "source_item": {
                "id": source.id,
                "type": source.type,
                "category": source.category,
                "title": source.title,
                "public_description": source.public_description,
                "public_traits": source.public_traits.model_dump(),
                "location": source.location.label,
            },
            "candidates": [
                {
                    "id": cand.id,
                    "category": cand.category,
                    "title": cand.title,
                    "public_description": cand.public_description,
                    "public_traits": cand.public_traits.model_dump(),
                    "location": cand.location.label,
                    "hybrid_score": br.hybrid_score,
                }
                for cand, br in top_candidates
            ],
        }
        prompt = (
            "You are DetectiveMatcherAgent. Evaluate if each candidate matches the source item.\n"
            "Rules: NEVER mention private clues. Base reasoning only on public traits, category, "
            "location proximity, and timestamp alignment.\n"
            f"Input:\n{json.dumps(prompt_payload)}"
        )

        llm_out = await self.genai.generate_structured(
            model=self.genai.settings.gemini_reasoning_model,
            prompt=prompt,
            response_schema=DetectiveMatcherOutput,
        )
        return self._select_results(source, top_candidates, llm_out)
