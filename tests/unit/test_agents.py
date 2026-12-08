"""Unit tests for the 4 agents and safe-zone grounding tool."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from backend.agents.intake_vision import IntakeVisionAgent
from backend.agents.recovery_coordinator import RecoveryCoordinatorAgent, select_campus_safe_zone
from backend.agents.verification import VerificationAgent
from backend.config import Settings
from backend.models.schemas import (
    CustomQuestionInput,
    ItemInternalRecord,
    LocationSchema,
    PrivateClue,
    PublicTraits,
    VerificationAnswerInput,
)
from backend.services.genai_client import GenAIClientWrapper


@pytest.mark.asyncio
async def test_intake_vision_caches_unchanged_embeddings() -> None:
    genai = GenAIClientWrapper(Settings(gemini_api_key=""))
    agent = IntakeVisionAgent(genai)

    out1, emb1, hash1 = await agent.analyze(
        item_type="lost",
        user_description="Black Sony headphones with red sticker inside case",
        explicit_title=None,
        location_label="Main Library",
    )
    assert out1.category in ("electronics", "other", "accessory")

    sentinel = [0.42] * len(emb1)
    _, emb2, hash2 = await agent.analyze(
        item_type="lost",
        user_description="Black Sony headphones with red sticker inside case",
        explicit_title=None,
        location_label="Main Library",
        cached_embedding=sentinel,
        cached_embedding_hash=hash1,
    )
    assert hash1 == hash2
    assert emb2 == sentinel


@pytest.mark.asyncio
async def test_verification_agent_quiz_and_strict_grading() -> None:
    genai = GenAIClientWrapper(Settings(gemini_api_key=""))
    agent = VerificationAgent(genai)
    found = ItemInternalRecord(
        id="f1",
        type="found",
        status="open",
        title="Found Laptop",
        category="electronics",
        public_description="Silver laptop",
        public_traits=PublicTraits(color="silver"),
        location=LocationSchema(label="Main Library", lat=37.4275, lng=-122.1697),
        event_timestamp=datetime.now(UTC),
        created_at=datetime.now(UTC),
        private_clues=[
            PrivateClue(clue_type="wallpaper_or_sticker", detail="Blue mountain triangle sticker"),
            PrivateClue(clue_type="hidden_damage", detail="Diagonal scratch near hinge"),
            PrivateClue(clue_type="serial_or_engraving", detail="Serial ending in 4829"),
        ],
    )
    quiz = await agent.generate_quiz(found)
    assert len(quiz.questions) == 3
    assert len(quiz.expected_rubric) == 3

    good_answers = [
        VerificationAnswerInput(question_id="q1", answer="Blue mountain triangle sticker"),
        VerificationAnswerInput(question_id="q2", answer="Diagonal scratch near hinge"),
        VerificationAnswerInput(question_id="q3", answer="Serial ending in 4829"),
    ]
    pass_grade = await agent.grade_answers(
        questions=quiz.questions,
        rubric=quiz.expected_rubric,
        answers=good_answers,
    )
    assert pass_grade.passed is True

    bad_answers = [
        VerificationAnswerInput(question_id="q1", answer="No idea"),
        VerificationAnswerInput(question_id="q2", answer="Maybe plain"),
        VerificationAnswerInput(question_id="q3", answer="Unknown"),
    ]
    fail_grade = await agent.grade_answers(
        questions=quiz.questions,
        rubric=quiz.expected_rubric,
        answers=bad_answers,
    )
    assert fail_grade.passed is False


@pytest.mark.asyncio
async def test_recovery_coordinator_grounds_safe_zone_and_omits_pin() -> None:
    zone = select_campus_safe_zone(37.4275, -122.1697)
    assert zone["name"] == "Main Library Security Desk"
    assert str(zone["maps_url"]).startswith("https://www.google.com/maps/search/")

    genai = GenAIClientWrapper(Settings(gemini_api_key=""))
    coord = RecoveryCoordinatorAgent(genai)
    out = await coord.coordinate(
        item_title="Silver Laptop",
        found_location=LocationSchema(label="Main Library", lat=37.4275, lng=-122.1697),
    )
    assert out.safe_zone.name == "Main Library Security Desk"
    assert "pin" in out.finder_notification_message.lower()
    # Must never contain a concrete 6-digit PIN
    assert not any(
        word.isdigit() and len(word) == 6 for word in out.finder_notification_message.split()
    )


@pytest.mark.asyncio
async def test_verification_agent_prioritizes_finder_custom_questions() -> None:
    genai = GenAIClientWrapper(Settings(gemini_api_key=""))
    agent = VerificationAgent(genai)
    found = ItemInternalRecord(
        id="f-custom",
        type="found",
        status="open",
        title="Found Bottle",
        category="accessory",
        public_description="Blue bottle",
        public_traits=PublicTraits(color="blue"),
        location=LocationSchema(label="Main Library", lat=37.4275, lng=-122.1697),
        event_timestamp=datetime.now(UTC),
        created_at=datetime.now(UTC),
        custom_questions=[
            CustomQuestionInput(
                prompt="What cartoon sticker is on the bottle lid?",
                expected_answer="Orange cat astronaut",
            )
        ],
        private_clues=[
            PrivateClue(clue_type="hidden_damage", detail="Small dent near bottom"),
            PrivateClue(clue_type="contents", detail="Metal tea infuser inside"),
        ],
    )
    quiz = await agent.generate_quiz(found)
    assert len(quiz.questions) == 3
    assert quiz.questions[0].prompt == "What cartoon sticker is on the bottle lid?"
    assert quiz.expected_rubric[0].reference_answer == "Orange cat astronaut"
