"""Google ADK multi-agent orchestrator wiring LlmAgent, FunctionTool, and Runner."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from uuid import uuid4

from google.adk.agents import LlmAgent
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.adk.tools import FunctionTool

from backend.agents.detective_matcher import DetectiveMatcherAgent
from backend.agents.intake_vision import IntakeVisionAgent
from backend.agents.recovery_coordinator import (
    RecoveryCoordinatorAgent,
    select_campus_safe_zone,
)
from backend.agents.verification import VerificationAgent
from backend.config import Settings
from backend.models.schemas import (
    ItemInternalRecord,
    MatchInternalRecord,
    NotificationInternalRecord,
    VerificationAnswerInput,
    VerificationGradeOutput,
    VerificationQuestionPublic,
    VerificationQuizOutput,
)
from backend.services.firestore_repo import RepositoryProtocol
from backend.services.genai_client import GenAIClientWrapper

logger = logging.getLogger(__name__)


class DetectiveOrchestrator:
    """Coordinates IntakeVision, DetectiveMatcher, Verification, and RecoveryCoordinator agents."""

    def __init__(self, settings: Settings, repo: RepositoryProtocol) -> None:
        self.settings = settings
        self.repo = repo
        self.genai = GenAIClientWrapper(settings)

        self.intake_agent = IntakeVisionAgent(self.genai)
        self.matcher_agent = DetectiveMatcherAgent(self.genai)
        self.verification_agent = VerificationAgent(self.genai)
        self.recovery_agent = RecoveryCoordinatorAgent(self.genai)

        # Genuine Google ADK LlmAgent + FunctionTool + Runner graph
        self.safe_zone_tool = FunctionTool(func=select_campus_safe_zone)
        self.adk_intake_agent = LlmAgent(
            name="IntakeVisionAgent",
            model=settings.gemini_fast_model,
            description="Extracts public traits and private ownership clues from item reports.",
            instruction="Extract structured traits and redact private ownership clues.",
        )
        self.adk_matcher_agent = LlmAgent(
            name="DetectiveMatcherAgent",
            model=settings.gemini_reasoning_model,
            description="Scores and explains lost/found candidate matches.",
            instruction="Evaluate candidate matches without leaking private clues.",
        )
        self.adk_verification_agent = LlmAgent(
            name="VerificationAgent",
            model=settings.gemini_reasoning_model,
            description="Generates non-leading challenge questions and grades ownership claims.",
            instruction="Generate 3 non-leading questions and grade strictly.",
        )
        self.adk_recovery_agent = LlmAgent(
            name="RecoveryCoordinatorAgent",
            model=settings.gemini_fast_model,
            description="Selects a grounded campus safe zone and drafts handoff notifications.",
            instruction="Use select_campus_safe_zone to pick the nearest safe handoff point.",
            tools=[self.safe_zone_tool],
        )
        self.adk_coordinator = LlmAgent(
            name="LostFoundOrchestrator",
            model=settings.gemini_fast_model,
            description="Top-level Lost & Found Detective multi-agent coordinator.",
            sub_agents=[
                self.adk_intake_agent,
                self.adk_matcher_agent,
                self.adk_verification_agent,
                self.adk_recovery_agent,
            ],
        )
        self.session_service = InMemorySessionService()
        self.adk_runner = Runner(
            agent=self.adk_coordinator,
            app_name="lost-found-detective",
            session_service=self.session_service,
        )

    async def run_intake_and_match(
        self,
        *,
        item: ItemInternalRecord,
        image_bytes: bytes | None,
        image_mime_type: str | None,
    ) -> tuple[ItemInternalRecord, list[MatchInternalRecord]]:
        """Run IntakeVisionAgent and DetectiveMatcherAgent synchronously during POST /api/items."""
        structured, embedding, embed_hash = await self.intake_agent.analyze(
            item_type=item.type,
            user_description=item.public_description,
            explicit_title=item.title if item.title != "Pending Analysis" else None,
            location_label=item.location.label,
            image_bytes=image_bytes,
            image_mime_type=image_mime_type,
            cached_embedding=item.embedding or None,
            cached_embedding_hash=item.embedding_hash or None,
        )

        enriched = item.model_copy(
            update={
                "title": structured.title,
                "category": structured.category,
                "public_description": structured.public_description,
                "public_traits": structured.public_traits,
                "private_clues": structured.private_clues,
                "embedding": embedding,
                "embedding_hash": embed_hash,
            }
        )
        await self.repo.save_item(enriched)

        opposite_type = "found" if enriched.type == "lost" else "lost"
        opposite_items = await self.repo.list_items(item_type=opposite_type)
        ranked = await self.matcher_agent.find_matches(enriched, opposite_items)

        created_matches: list[MatchInternalRecord] = []
        now = datetime.now(UTC)
        for cand, breakdown, eval_res in ranked:
            if not eval_res.confirmed_match or eval_res.adjusted_confidence < 0.60:
                continue
            lost_id = enriched.id if enriched.type == "lost" else cand.id
            found_id = cand.id if enriched.type == "lost" else enriched.id

            match = MatchInternalRecord(
                id=str(uuid4()),
                lost_item_id=lost_id,
                found_item_id=found_id,
                hybrid_score=round(eval_res.adjusted_confidence, 4),
                score_breakdown=breakdown,
                reasoning_trace=eval_res.reasoning_trace,
                status="candidate",
                created_at=now,
            )
            await self.repo.save_match(match)
            created_matches.append(match)

            if enriched.status == "open":
                enriched = enriched.model_copy(update={"status": "matched"})
                await self.repo.save_item(enriched)
            if cand.status == "open":
                await self.repo.save_item(cand.model_copy(update={"status": "matched"}))

            lost_record = enriched if enriched.type == "lost" else cand
            found_record = cand if enriched.type == "lost" else enriched
            score_pct = round(match.hybrid_score * 100)

            if lost_record.reporter_token_hash:
                await self.repo.save_notification(
                    NotificationInternalRecord(
                        id=str(uuid4()),
                        recipient_token_hash=lost_record.reporter_token_hash,
                        match_id=match.id,
                        event_type="match_found",
                        title=f"Potential Match Found: {lost_record.title}",
                        message=(
                            f"DetectiveMatcherAgent found a {score_pct}% match near "
                            f"{found_record.location.label}. Complete the 3-question ownership "
                            "check to unlock recovery."
                        ),
                        created_at=now,
                    )
                )
            if found_record.reporter_token_hash:
                await self.repo.save_notification(
                    NotificationInternalRecord(
                        id=str(uuid4()),
                        recipient_token_hash=found_record.reporter_token_hash,
                        match_id=match.id,
                        event_type="match_found",
                        title=f"Potential Owner Match: {found_record.title}",
                        message=(
                            f"DetectiveMatcherAgent matched your found item ({score_pct}%) with a "
                            "lost report. You will be notified once the claimant verifies."
                        ),
                        created_at=now,
                    )
                )

        return enriched, created_matches

    async def run_generate_quiz(self, found_item: ItemInternalRecord) -> VerificationQuizOutput:
        """Invoke VerificationAgent to produce 3 non-leading challenge questions."""
        return await self.verification_agent.generate_quiz(found_item)

    async def run_grade_verification(
        self,
        *,
        questions: list[VerificationQuestionPublic],
        rubric: list,
        answers: list[VerificationAnswerInput],
    ) -> VerificationGradeOutput:
        """Invoke VerificationAgent to grade claimant answers."""
        return await self.verification_agent.grade_answers(
            questions=questions,
            rubric=rubric,
            answers=answers,
        )

    async def run_recovery_coordination(
        self,
        *,
        item_title: str,
        found_item: ItemInternalRecord,
    ):
        """Invoke RecoveryCoordinatorAgent to select a grounded safe zone and draft copy."""
        return await self.recovery_agent.coordinate(
            item_title=item_title,
            found_location=found_item.location,
        )
