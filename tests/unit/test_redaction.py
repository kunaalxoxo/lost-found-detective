"""Unit tests verifying strict PII and private-attribute redaction."""

from __future__ import annotations

from datetime import UTC, datetime

from backend.models.schemas import (
    CustomQuestionInput,
    ItemInternalRecord,
    LocationSchema,
    NotificationInternalRecord,
    PrivateClue,
    PublicTraits,
)
from backend.services.firestore_repo import redact_item, to_notification_dto


def test_redact_item_strips_private_fields() -> None:
    internal = ItemInternalRecord(
        id="item-1",
        type="found",
        status="open",
        title="Found Wallet",
        category="wallet",
        public_description="Brown leather wallet found near cafe.",
        public_traits=PublicTraits(color="brown"),
        location=LocationSchema(label="Student Union", lat=37.4241, lng=-122.1705),
        event_timestamp=datetime.now(UTC),
        image_thumbnail_b64="data:image/webp;base64,blurred",
        created_at=datetime.now(UTC),
        image_private_b64="data:image/webp;base64,clear-secret",
        private_clues=[PrivateClue(clue_type="contents", detail="20 dollars and transit pass")],
        custom_questions=[
            CustomQuestionInput(prompt="What photo is inside?", expected_answer="Golden retriever")
        ],
        embedding=[0.1, 0.2, 0.3],
        embedding_hash="abc123",
        reporter_token_hash="secret-hash",
        contact_channel="finder@campus.edu",
    )

    public_dto = redact_item(internal)
    dumped = public_dto.model_dump()
    for forbidden in (
        "image_private_b64",
        "private_clues",
        "custom_questions",
        "embedding",
        "embedding_hash",
        "reporter_token_hash",
        "contact_channel",
    ):
        assert forbidden not in dumped


def test_notification_dto_never_contains_pin_field() -> None:
    notif = NotificationInternalRecord(
        id="n1",
        recipient_token_hash="hash",
        match_id="m1",
        event_type="handoff_ready",
        title="Ready",
        message="Meet at Main Library.",
        maps_url="https://www.google.com/maps/search/?api=1&query=37.4275,-122.1697",
        created_at=datetime.now(UTC),
    )
    dto = to_notification_dto(notif)
    assert "handoff_pin" not in dto.model_dump()
