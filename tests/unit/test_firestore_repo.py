"""Unit tests for repository contracts, redaction, and prelaunch cleanup guard."""

from __future__ import annotations

from datetime import UTC, datetime

from backend.agents.recovery_coordinator import CAMPUS_SAFE_ZONES
from backend.models.schemas import (
    ItemInternalRecord,
    LocationSchema,
    MatchInternalRecord,
    SafeZone,
    ScoreBreakdown,
    SightingCommentDTO,
)
from backend.services.firestore_repo import FirestoreRepository, InMemoryRepository, redact_match


async def test_in_memory_repo_item_match_and_comment_roundtrip() -> None:
    repo = InMemoryRepository()
    now = datetime.now(UTC)
    item = ItemInternalRecord(
        id="item-1",
        type="lost",
        status="open",
        title="Silver Watch",
        category="accessory",
        public_description="Silver digital watch.",
        location=LocationSchema(label="Student Union Hub", lat=37.4241, lng=-122.1704),
        event_timestamp=now,
        created_at=now,
        reporter_token_hash="tok-hash-1",
    )
    await repo.save_item(item)
    fetched = await repo.get_item("item-1")
    assert fetched is not None
    assert fetched.title == "Silver Watch"
    assert len(await repo.list_items(item_type="lost")) == 1
    assert await repo.list_items(item_type="found") == []

    comment = SightingCommentDTO(
        id="c-1",
        item_id="item-1",
        author_alias="Sam",
        message="Saw near bench",
        created_at=now,
    )
    await repo.save_comment(comment)
    assert [c.id for c in await repo.list_comments("item-1")] == ["c-1"]


def test_redact_match_preserves_handoff_and_safe_zone() -> None:
    sz = SafeZone(
        **CAMPUS_SAFE_ZONES[0],
        maps_url="https://www.google.com/maps/search/?api=1&query=37.4275,-122.1697",
    )
    match = MatchInternalRecord(
        id="m-1",
        lost_item_id="l-1",
        found_item_id="f-1",
        hybrid_score=0.92,
        score_breakdown=ScoreBreakdown(
            vector=0.9, geo=0.95, time=0.9, category=1.0, hybrid_score=0.92
        ),
        reasoning_trace="Strong match.",
        status="verified",
        handoff_mode="pickup",
        handoff_details="Meet at desk",
        safe_zone=sz,
        created_at=datetime.now(UTC),
    )
    dto = redact_match(match)
    assert dto.handoff_mode == "pickup"
    assert dto.safe_zone == sz


class _FakeSnap:
    def __init__(self, exists: bool) -> None:
        self.exists = exists


class _FakeRef:
    def __init__(self, store: dict, col: str, doc_id: str) -> None:
        self._store = store
        self._col = col
        self._id = doc_id

    async def get(self) -> _FakeSnap:
        return _FakeSnap(self._id in self._store[self._col])

    async def set(self, data: dict) -> None:
        self._store[self._col][self._id] = data

    async def delete(self) -> None:
        self._store[self._col].pop(self._id, None)


class _FakeDoc:
    def __init__(self, store: dict, col: str, doc_id: str, data: dict) -> None:
        self.id = doc_id
        self._data = data
        self.reference = _FakeRef(store, col, doc_id)

    def to_dict(self) -> dict:
        return self._data


class _FakeCol:
    def __init__(self, store: dict, col: str) -> None:
        self._store = store
        self._col = col

    def document(self, doc_id: str) -> _FakeRef:
        return _FakeRef(self._store, self._col, doc_id)

    async def stream(self):
        for k, v in list(self._store[self._col].items()):
            yield _FakeDoc(self._store, self._col, k, v)


class _FakeFirestoreClient:
    def __init__(self, store: dict) -> None:
        self._store = store

    def collection(self, name: str) -> _FakeCol:
        return _FakeCol(self._store, name)


async def test_cleanup_prelaunch_test_data_runs_once_and_respects_marker() -> None:
    store: dict[str, dict[str, dict]] = {
        "_meta": {},
        "items": {
            "demo-lost-macbook-001": {"is_demo": True, "title": "Space Gray MacBook Pro 14"},
            "real-new-item": {
                "is_demo": False,
                "title": "Real Wallet",
                "created_at": "2026-12-08T12:00:00+00:00",
            },
        },
        "matches": {
            "demo-match-macbook-001": {
                "lost_item_id": "demo-lost-macbook-001",
                "found_item_id": "demo-found",
            }
        },
        "verifications": {"v-1": {"match_id": "demo-match-macbook-001"}},
        "notifications": {"demo-notif-owner-001": {"match_id": "demo-match-macbook-001"}},
        "comments": {},
    }

    repo = FirestoreRepository.__new__(FirestoreRepository)
    repo._client = _FakeFirestoreClient(store)

    await repo.cleanup_prelaunch_test_data()
    assert "demo-lost-macbook-001" not in store["items"]
    assert "real-new-item" in store["items"]
    assert "demo-match-macbook-001" not in store["matches"]
    assert "v-1" not in store["verifications"]
    assert "demo-notif-owner-001" not in store["notifications"]
    assert "cleanup_demo_and_test_v3" in store["_meta"]

    # Re-add a demo key and ensure marker prevents a second pass
    store["items"]["post-deploy"] = {"is_demo": True, "title": "Kept"}
    await repo.cleanup_prelaunch_test_data()
    assert "post-deploy" in store["items"]
