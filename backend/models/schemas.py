"""Strict Pydantic v2 schemas for APIs, Firestore persistence, and ADK agents."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

ItemType = Literal["lost", "found"]
ItemStatus = Literal["open", "matched", "verified", "recovered"]
ItemCategory = Literal[
    "electronics",
    "wallet",
    "keys",
    "bag",
    "document",
    "jewelry",
    "accessory",
    "other",
]
MatchStatus = Literal["candidate", "verifying", "verified", "rejected", "recovered"]
HandoffMode = Literal["pickup", "delivery"]
VerificationStatus = Literal["pending", "passed", "failed", "manual_review", "rejected"]
NotificationEventType = Literal[
    "match_found",
    "verification_passed",
    "verification_failed",
    "appeal_submitted",
    "appeal_rejected",
    "handoff_ready",
    "handoff_updated",
    "item_recovered",
]


class LocationSchema(BaseModel):
    """Geographic location with human-readable campus/city label."""

    label: str = Field(min_length=2, max_length=120)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)


class PublicTraits(BaseModel):
    """Non-sensitive visual and descriptive attributes safe for public display."""

    color: str = Field(default="unknown", max_length=60)
    brand: str | None = Field(default=None, max_length=80)
    material: str | None = Field(default=None, max_length=80)
    distinctive_public_marks: list[str] = Field(default_factory=list, max_length=10)


class PrivateClue(BaseModel):
    """Sensitive attribute used strictly for ownership challenge verification."""

    clue_type: str = Field(min_length=2, max_length=60)
    detail: str = Field(min_length=2, max_length=300)


class CustomQuestionInput(BaseModel):
    """Optional finder-supplied verification question and private expected answer."""

    prompt: str = Field(min_length=5, max_length=200)
    expected_answer: str = Field(min_length=1, max_length=200)


class ItemCreateRequest(BaseModel):
    """Payload to report a lost or found item."""

    type: ItemType
    title: str | None = Field(default=None, max_length=120)
    user_description: str = Field(min_length=10, max_length=2000)
    location: LocationSchema
    event_timestamp: datetime
    image_b64: str | None = Field(default=None, max_length=3_000_000)
    image_mime_type: Literal["image/jpeg", "image/png", "image/webp"] | None = None
    contact_channel: str | None = Field(default=None, max_length=120)
    custom_questions: list[CustomQuestionInput] = Field(default_factory=list, max_length=3)


class ItemPublicDTO(BaseModel):
    """Publicly safe item representation with all private fields redacted."""

    id: str
    type: ItemType
    status: ItemStatus
    title: str
    category: ItemCategory
    public_description: str
    public_traits: PublicTraits = Field(default_factory=PublicTraits)
    location: LocationSchema
    event_timestamp: datetime
    image_thumbnail_b64: str | None = None
    is_demo: bool = False
    relevance_score: float | None = None
    created_at: datetime


class ItemInternalRecord(ItemPublicDTO):
    """Full Firestore document including private verification and embedding fields."""

    image_private_b64: str | None = None
    private_clues: list[PrivateClue] = Field(default_factory=list)
    custom_questions: list[CustomQuestionInput] = Field(default_factory=list)
    embedding: list[float] = Field(default_factory=list)
    embedding_hash: str = ""
    reporter_token_hash: str = ""
    contact_channel: str | None = None


class ScoreBreakdown(BaseModel):
    """Explainable sub-scores for a candidate lost/found match."""

    vector: float = Field(ge=0.0, le=1.0)
    geo: float = Field(ge=0.0, le=1.0)
    time: float = Field(ge=0.0, le=1.0)
    category: float = Field(ge=0.0, le=1.0)
    hybrid_score: float = Field(ge=0.0, le=1.0)


class SafeZone(BaseModel):
    """Curated campus safe handoff zone with Google Maps link."""

    name: str
    address: str
    lat: float
    lng: float
    maps_url: str
    suggested_window: str


class MatchPublicDTO(BaseModel):
    """Publicly safe match record."""

    id: str
    lost_item_id: str
    found_item_id: str
    hybrid_score: float = Field(ge=0.0, le=1.0)
    score_breakdown: ScoreBreakdown
    reasoning_trace: str
    status: MatchStatus
    handoff_mode: HandoffMode | None = None
    handoff_details: str | None = None
    safe_zone: SafeZone | None = None
    created_at: datetime


class MatchInternalRecord(MatchPublicDTO):
    """Internal match document (extends public DTO)."""


class ItemCreateResponse(BaseModel):
    """Response after synchronous intake + detective matching pipeline."""

    item: ItemPublicDTO
    reporter_token: str
    matches_found: int
    matches: list[MatchPublicDTO] = Field(default_factory=list)


class VerificationQuestionPublic(BaseModel):
    """Single non-leading ownership challenge question."""

    id: str
    prompt: str


class VerificationRubricItem(BaseModel):
    """Private grading rubric for a challenge question."""

    question_id: str
    reference_answer: str
    key_facts: list[str] = Field(default_factory=list)


class VerificationAnswerInput(BaseModel):
    """Claimant's answer to a challenge question."""

    question_id: str
    answer: str = Field(min_length=1, max_length=500)


class VerificationStartResponse(BaseModel):
    """Challenge quiz returned to the claimant (no rubric or private clues)."""

    verification_id: str
    match_id: str
    status: VerificationStatus
    attempts_used: int
    max_attempts: int = 2
    questions: list[VerificationQuestionPublic]


class VerificationSubmitRequest(BaseModel):
    """Claimant submission of challenge answers."""

    answers: list[VerificationAnswerInput] = Field(min_length=3, max_length=3)


class HandoffModeRequest(BaseModel):
    """Pickup or direct delivery preference for a verified match."""

    mode: HandoffMode
    note: str | None = Field(default=None, max_length=300)


class VerificationSubmitResponse(BaseModel):
    """Result of verification grading. PIN and clear image are only returned on pass."""

    verification_id: str
    match_id: str
    passed: bool
    status: VerificationStatus
    attempts_used: int
    max_attempts: int = 2
    feedback: str
    handoff_pin: str | None = None
    safe_zone: SafeZone | None = None
    revealed_image_b64: str | None = None


class VerificationInternalRecord(BaseModel):
    """Full Firestore verification document."""

    id: str
    match_id: str
    status: VerificationStatus
    attempts_used: int = 0
    questions: list[VerificationQuestionPublic] = Field(default_factory=list)
    claimant_token_hash: str = ""
    expected_rubric: list[VerificationRubricItem] = Field(default_factory=list)
    grading_result: dict | None = None
    appeal_note: str | None = None
    handoff_pin_hash: str | None = None
    safe_zone: SafeZone | None = None
    created_at: datetime


class AppealRequest(BaseModel):
    """Claimant short private note for finder manual review after 2 failed quiz attempts."""

    note: str = Field(min_length=5, max_length=400)


class AppealResponse(BaseModel):
    """Response after submitting a manual-review appeal."""

    verification_id: str
    match_id: str
    status: VerificationStatus
    message: str


class FinderDecisionRequest(BaseModel):
    """Finder approval or rejection of a claimant's manual-review appeal."""

    approved: bool
    note: str | None = Field(default=None, max_length=300)


class FinderDecisionResponse(BaseModel):
    """Response after finder reviews a manual-review appeal."""

    match_id: str
    status: VerificationStatus
    message: str
    safe_zone: SafeZone | None = None


class SightingCommentRequest(BaseModel):
    """Public sighting comment posted on a lost item."""

    author_alias: str = Field(default="Campus Member", min_length=2, max_length=40)
    message: str = Field(min_length=3, max_length=400)


class SightingCommentDTO(BaseModel):
    """Public sighting comment on a lost item."""

    id: str
    item_id: str
    author_alias: str
    message: str
    created_at: datetime


class ClaimFoundResponse(BaseModel):
    """Response when a user initiates a direct claim from the Found Feed."""

    match: MatchPublicDTO
    claimant_token: str
    lost_item_id: str


class ConfirmHandoffRequest(BaseModel):
    """Finder confirmation payload using the claimant's 6-digit PIN."""

    pin: str = Field(pattern=r"^\d{6}$")


class ConfirmHandoffResponse(BaseModel):
    """Confirmation after finder verifies the claimant's PIN in person."""

    match_id: str
    status: Literal["recovered"]
    message: str


class NotificationDTO(BaseModel):
    """User-scoped notification. Never stores or exposes handoff_pin."""

    id: str
    match_id: str
    event_type: NotificationEventType
    title: str
    message: str
    maps_url: str | None = None
    read: bool = False
    created_at: datetime


class NotificationInternalRecord(NotificationDTO):
    """Firestore notification document."""

    recipient_token_hash: str


# --- Agent Output Schemas ---


class IntakeVisionOutput(BaseModel):
    """Structured extraction returned by IntakeVisionAgent."""

    title: str = Field(min_length=2, max_length=120)
    category: ItemCategory = "other"
    public_description: str = Field(min_length=5, max_length=1500)
    public_traits: PublicTraits = Field(default_factory=PublicTraits)
    private_clues: list[PrivateClue] = Field(default_factory=list)


class DetectiveMatchCandidateResult(BaseModel):
    """Single candidate evaluation returned by DetectiveMatcherAgent."""

    candidate_id: str
    confirmed_match: bool
    adjusted_confidence: float = Field(ge=0.0, le=1.0)
    reasoning_trace: str = Field(min_length=5, max_length=600)


class DetectiveMatcherOutput(BaseModel):
    """Ranked match evaluations returned by DetectiveMatcherAgent."""

    ranked_matches: list[DetectiveMatchCandidateResult] = Field(default_factory=list)


class VerificationQuizOutput(BaseModel):
    """3-question quiz and private rubric generated by VerificationAgent."""

    questions: list[VerificationQuestionPublic] = Field(min_length=3, max_length=3)
    expected_rubric: list[VerificationRubricItem] = Field(min_length=3, max_length=3)


class QuestionGrade(BaseModel):
    """Per-question grading breakdown."""

    question_id: str
    score: float = Field(ge=0.0, le=1.0)
    matched_facts: list[str] = Field(default_factory=list)


class VerificationGradeOutput(BaseModel):
    """Grading decision returned by VerificationAgent."""

    passed: bool
    overall_score: float = Field(ge=0.0, le=1.0)
    per_question_scores: list[QuestionGrade] = Field(default_factory=list)
    rationale: str = Field(min_length=5, max_length=500)


class RecoveryCoordinatorOutput(BaseModel):
    """Safe zone and notification copy generated by RecoveryCoordinatorAgent."""

    safe_zone: SafeZone
    claimant_notification_title: str
    claimant_notification_message: str
    finder_notification_title: str
    finder_notification_message: str
