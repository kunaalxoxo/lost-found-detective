"""VerificationAgent: generates non-leading challenge questions and grades claimant answers."""

from __future__ import annotations

import json
import re

from backend.models.schemas import (
    ItemInternalRecord,
    QuestionGrade,
    VerificationAnswerInput,
    VerificationGradeOutput,
    VerificationQuestionPublic,
    VerificationQuizOutput,
    VerificationRubricItem,
)
from backend.services.genai_client import GenAIClientWrapper


def _tokenize(text: str) -> set[str]:
    return {t for t in re.findall(r"[a-z0-9]+", text.lower()) if len(t) > 2}


def _heuristic_quiz(found_item: ItemInternalRecord) -> VerificationQuizOutput:
    """Generate 3 non-leading challenge questions when Gemini is unavailable."""
    clues = found_item.private_clues
    questions: list[VerificationQuestionPublic] = []
    rubric: list[VerificationRubricItem] = []

    prompts = [
        "Describe any specific stickers, engravings, wallpaper, or hidden markings on the item.",
        "What unique contents, accessories, or attachments were with the item?",
        "Mention any subtle wear, scratches, or identifying code/label only the owner would know.",
    ]

    for idx in range(3):
        qid = f"q{idx + 1}"
        clue_text = (
            clues[idx].detail
            if idx < len(clues)
            else (clues[0].detail if clues else found_item.public_description)
        )
        questions.append(VerificationQuestionPublic(id=qid, prompt=prompts[idx]))
        key_facts = sorted(_tokenize(clue_text))[:6]
        rubric.append(
            VerificationRubricItem(
                question_id=qid,
                reference_answer=clue_text,
                key_facts=key_facts,
            )
        )

    return VerificationQuizOutput(questions=questions, expected_rubric=rubric)


def _heuristic_grade(
    rubric: list[VerificationRubricItem],
    answers: list[VerificationAnswerInput],
) -> VerificationGradeOutput:
    """Deterministic token-overlap grading fallback with strict pass thresholds."""
    ans_map = {a.question_id: a.answer for a in answers}
    per_q: list[QuestionGrade] = []
    strong_count = 0

    for item in rubric:
        ans_tokens = _tokenize(ans_map.get(item.question_id, ""))
        ref_tokens = _tokenize(item.reference_answer) | set(item.key_facts)
        if not ref_tokens:
            score = 0.0
            matched = []
        else:
            matched = sorted(ans_tokens & ref_tokens)
            # Require meaningful overlap against key facts
            denom = max(1, min(len(ref_tokens), 4))
            score = min(1.0, len(matched) / denom)
        if score >= 0.75:
            strong_count += 1
        per_q.append(
            QuestionGrade(
                question_id=item.question_id, score=round(score, 3), matched_facts=matched
            )
        )

    overall = sum(q.score for q in per_q) / max(1, len(per_q))
    passed = strong_count >= 2 and overall >= 0.75
    return VerificationGradeOutput(
        passed=passed,
        overall_score=round(overall, 3),
        per_question_scores=per_q,
        rationale="Evaluated claimant answers against private ownership facts.",
    )


class VerificationAgent:
    """Handles dynamic challenge generation and strict ownership grading."""

    def __init__(self, genai: GenAIClientWrapper) -> None:
        self.genai = genai

    async def generate_quiz(self, found_item: ItemInternalRecord) -> VerificationQuizOutput:
        """Generate 3 human-memorable questions, prioritizing finder custom_questions first."""
        custom = found_item.custom_questions[:3]
        questions: list[VerificationQuestionPublic] = []
        rubric: list[VerificationRubricItem] = []

        for idx, cq in enumerate(custom):
            qid = f"q{idx + 1}"
            questions.append(VerificationQuestionPublic(id=qid, prompt=cq.prompt))
            rubric.append(
                VerificationRubricItem(
                    question_id=qid,
                    reference_answer=cq.expected_answer,
                    key_facts=sorted(_tokenize(cq.expected_answer))[:6],
                )
            )

        if len(questions) == 3:
            return VerificationQuizOutput(questions=questions, expected_rubric=rubric)

        payload = {
            "category": found_item.category,
            "public_traits": found_item.public_traits.model_dump(),
            "private_clues": [c.model_dump() for c in found_item.private_clues],
        }
        prompt = (
            "You are VerificationAgent. Generate exactly 3 non-leading, human-memorable "
            "ownership challenge questions (q1, q2, q3) from private_clues. Focus on stickers, "
            "dents, color accents, contents, or accessories. STRICTLY BAN unmemorable trivia "
            "(manufacturing serial numbers, barcodes, tiny bottom engravings, batch codes) "
            "unless serialized electronics with user-provided details. Never give away hints.\n"
            f"Input:\n{json.dumps(payload)}"
        )
        out = await self.genai.generate_structured(
            model=self.genai.settings.gemini_reasoning_model,
            prompt=prompt,
            response_schema=VerificationQuizOutput,
        )
        ai_quiz = out if out is not None else _heuristic_quiz(found_item)

        # Fill remaining slots (up to 3 total) from AI-generated questions
        ai_idx = 0
        while len(questions) < 3 and ai_idx < len(ai_quiz.questions):
            slot_num = len(questions) + 1
            qid = f"q{slot_num}"
            ai_q = ai_quiz.questions[ai_idx]
            ai_r = ai_quiz.expected_rubric[ai_idx]
            questions.append(VerificationQuestionPublic(id=qid, prompt=ai_q.prompt))
            rubric.append(
                VerificationRubricItem(
                    question_id=qid,
                    reference_answer=ai_r.reference_answer,
                    key_facts=ai_r.key_facts,
                )
            )
            ai_idx += 1

        return VerificationQuizOutput(questions=questions, expected_rubric=rubric)

    async def grade_answers(
        self,
        *,
        questions: list[VerificationQuestionPublic],
        rubric: list[VerificationRubricItem],
        answers: list[VerificationAnswerInput],
    ) -> VerificationGradeOutput:
        """Grade claimant answers strictly (>= 2/3 questions >= 0.75 and overall >= 0.75)."""
        payload = {
            "questions": [q.model_dump() for q in questions],
            "expected_rubric": [r.model_dump() for r in rubric],
            "claimant_answers": [a.model_dump() for a in answers],
        }
        prompt = (
            "You are VerificationAgent grading an ownership claim. Score each answer 0.0 to 1.0 "
            "against expected_rubric. Set passed=true ONLY if >= 2 of 3 questions score >= 0.75 "
            "AND overall_score >= 0.75. Never reveal reference answers in rationale.\n"
            f"Input:\n{json.dumps(payload)}"
        )
        out = await self.genai.generate_structured(
            model=self.genai.settings.gemini_reasoning_model,
            prompt=prompt,
            response_schema=VerificationGradeOutput,
        )
        if out is None:
            return _heuristic_grade(rubric, answers)

        # Enforce strict threshold even if LLM output is lenient
        strong = sum(1 for q in out.per_question_scores if q.score >= 0.75)
        out.passed = out.passed and strong >= 2 and out.overall_score >= 0.75
        return out
