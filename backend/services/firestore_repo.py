"""Async repository layer supporting Cloud Firestore and in-memory storage."""

from __future__ import annotations

from typing import Protocol

from backend.models.schemas import (
    ItemInternalRecord,
    ItemPublicDTO,
    MatchInternalRecord,
    MatchPublicDTO,
    NotificationDTO,
    NotificationInternalRecord,
    SightingCommentDTO,
    VerificationInternalRecord,
)


def redact_item(
    item: ItemInternalRecord,
    relevance_score: float | None = None,
) -> ItemPublicDTO:
    """Convert an internal item record into a strictly redacted public DTO."""
    return ItemPublicDTO(
        id=item.id,
        type=item.type,
        status=item.status,
        title=item.title,
        category=item.category,
        public_description=item.public_description,
        public_traits=item.public_traits,
        location=item.location,
        event_timestamp=item.event_timestamp,
        image_thumbnail_b64=item.image_thumbnail_b64,
        is_demo=item.is_demo,
        relevance_score=relevance_score,
        created_at=item.created_at,
    )


def redact_match(match: MatchInternalRecord) -> MatchPublicDTO:
    """Convert an internal match record into a public DTO."""
    return MatchPublicDTO(
        id=match.id,
        lost_item_id=match.lost_item_id,
        found_item_id=match.found_item_id,
        hybrid_score=match.hybrid_score,
        score_breakdown=match.score_breakdown,
        reasoning_trace=match.reasoning_trace,
        status=match.status,
        handoff_mode=match.handoff_mode,
        handoff_details=match.handoff_details,
        safe_zone=match.safe_zone,
        created_at=match.created_at,
    )


def to_notification_dto(notif: NotificationInternalRecord) -> NotificationDTO:
    """Convert an internal notification into a user-scoped DTO (no PIN field)."""
    return NotificationDTO(
        id=notif.id,
        match_id=notif.match_id,
        event_type=notif.event_type,
        title=notif.title,
        message=notif.message,
        maps_url=notif.maps_url,
        read=notif.read,
        created_at=notif.created_at,
    )


class RepositoryProtocol(Protocol):
    """Abstract async persistence contract for items, matches, verifications, notifications."""

    async def save_item(self, item: ItemInternalRecord) -> None: ...
    async def get_item(self, item_id: str) -> ItemInternalRecord | None: ...
    async def list_items(self, item_type: str | None = None) -> list[ItemInternalRecord]: ...
    async def save_match(self, match: MatchInternalRecord) -> None: ...
    async def get_match(self, match_id: str) -> MatchInternalRecord | None: ...
    async def list_matches(self) -> list[MatchInternalRecord]: ...
    async def save_verification(self, verification: VerificationInternalRecord) -> None: ...
    async def get_verification_by_match(
        self, match_id: str
    ) -> VerificationInternalRecord | None: ...
    async def save_notification(self, notif: NotificationInternalRecord) -> None: ...
    async def list_notifications_for_token_hash(
        self, token_hash: str
    ) -> list[NotificationInternalRecord]: ...
    async def mark_notification_read(
        self, notif_id: str, token_hash: str
    ) -> NotificationInternalRecord | None: ...
    async def save_comment(self, comment: SightingCommentDTO) -> None: ...
    async def list_comments(self, item_id: str) -> list[SightingCommentDTO]: ...


class InMemoryRepository:
    """Thread-safe in-memory repository for local development and pytest."""

    def __init__(self) -> None:
        self.items: dict[str, ItemInternalRecord] = {}
        self.matches: dict[str, MatchInternalRecord] = {}
        self.verifications: dict[str, VerificationInternalRecord] = {}
        self.notifications: dict[str, NotificationInternalRecord] = {}
        self.comments: dict[str, SightingCommentDTO] = {}

    async def save_item(self, item: ItemInternalRecord) -> None:
        self.items[item.id] = item

    async def get_item(self, item_id: str) -> ItemInternalRecord | None:
        return self.items.get(item_id)

    async def list_items(self, item_type: str | None = None) -> list[ItemInternalRecord]:
        values = list(self.items.values())
        if item_type:
            values = [v for v in values if v.type == item_type]
        return sorted(values, key=lambda x: x.created_at, reverse=True)

    async def save_match(self, match: MatchInternalRecord) -> None:
        self.matches[match.id] = match

    async def get_match(self, match_id: str) -> MatchInternalRecord | None:
        return self.matches.get(match_id)

    async def list_matches(self) -> list[MatchInternalRecord]:
        return sorted(self.matches.values(), key=lambda x: x.hybrid_score, reverse=True)

    async def save_verification(self, verification: VerificationInternalRecord) -> None:
        self.verifications[verification.id] = verification

    async def get_verification_by_match(self, match_id: str) -> VerificationInternalRecord | None:
        for v in self.verifications.values():
            if v.match_id == match_id:
                return v
        return None

    async def save_notification(self, notif: NotificationInternalRecord) -> None:
        self.notifications[notif.id] = notif

    async def list_notifications_for_token_hash(
        self, token_hash: str
    ) -> list[NotificationInternalRecord]:
        matched = [n for n in self.notifications.values() if n.recipient_token_hash == token_hash]
        return sorted(matched, key=lambda x: x.created_at, reverse=True)

    async def mark_notification_read(
        self, notif_id: str, token_hash: str
    ) -> NotificationInternalRecord | None:
        notif = self.notifications.get(notif_id)
        if not notif or notif.recipient_token_hash != token_hash:
            return None
        updated = notif.model_copy(update={"read": True})
        self.notifications[notif_id] = updated
        return updated

    async def save_comment(self, comment: SightingCommentDTO) -> None:
        self.comments[comment.id] = comment

    async def list_comments(self, item_id: str) -> list[SightingCommentDTO]:
        matched = [c for c in self.comments.values() if c.item_id == item_id]
        return sorted(matched, key=lambda x: x.created_at)


class FirestoreRepository:
    """Cloud Firestore async repository for Cloud Run and Vercel serverless deployment."""

    def __init__(
        self,
        project_id: str | None = None,
        service_account_json: str | None = None,
    ) -> None:
        import json

        from google.cloud import firestore

        credentials = None
        resolved_project = project_id or None
        if service_account_json:
            from google.oauth2 import service_account

            info = json.loads(service_account_json)
            credentials = service_account.Credentials.from_service_account_info(info)
            if not resolved_project:
                resolved_project = info.get("project_id") or None

        self._client = firestore.AsyncClient(
            project=resolved_project,
            credentials=credentials,
        )

    async def save_item(self, item: ItemInternalRecord) -> None:
        await self._client.collection("items").document(item.id).set(item.model_dump(mode="json"))

    async def get_item(self, item_id: str) -> ItemInternalRecord | None:
        snap = await self._client.collection("items").document(item_id).get()
        if not snap.exists:
            return None
        return ItemInternalRecord.model_validate(snap.to_dict())

    async def list_items(self, item_type: str | None = None) -> list[ItemInternalRecord]:
        query = self._client.collection("items")
        if item_type:
            query = query.where("type", "==", item_type)
        docs = [ItemInternalRecord.model_validate(doc.to_dict()) async for doc in query.stream()]
        return sorted(docs, key=lambda x: x.created_at, reverse=True)

    async def save_match(self, match: MatchInternalRecord) -> None:
        await (
            self._client.collection("matches").document(match.id).set(match.model_dump(mode="json"))
        )

    async def get_match(self, match_id: str) -> MatchInternalRecord | None:
        snap = await self._client.collection("matches").document(match_id).get()
        if not snap.exists:
            return None
        return MatchInternalRecord.model_validate(snap.to_dict())

    async def list_matches(self) -> list[MatchInternalRecord]:
        docs = [
            MatchInternalRecord.model_validate(doc.to_dict())
            async for doc in self._client.collection("matches").stream()
        ]
        return sorted(docs, key=lambda x: x.hybrid_score, reverse=True)

    async def save_verification(self, verification: VerificationInternalRecord) -> None:
        await (
            self._client.collection("verifications")
            .document(verification.id)
            .set(verification.model_dump(mode="json"))
        )

    async def get_verification_by_match(self, match_id: str) -> VerificationInternalRecord | None:
        query = self._client.collection("verifications").where("match_id", "==", match_id).limit(1)
        async for doc in query.stream():
            return VerificationInternalRecord.model_validate(doc.to_dict())
        return None

    async def save_notification(self, notif: NotificationInternalRecord) -> None:
        await (
            self._client.collection("notifications")
            .document(notif.id)
            .set(notif.model_dump(mode="json"))
        )

    async def list_notifications_for_token_hash(
        self, token_hash: str
    ) -> list[NotificationInternalRecord]:
        query = self._client.collection("notifications").where(
            "recipient_token_hash", "==", token_hash
        )
        docs = [
            NotificationInternalRecord.model_validate(doc.to_dict()) async for doc in query.stream()
        ]
        return sorted(docs, key=lambda x: x.created_at, reverse=True)

    async def mark_notification_read(
        self, notif_id: str, token_hash: str
    ) -> NotificationInternalRecord | None:
        ref = self._client.collection("notifications").document(notif_id)
        snap = await ref.get()
        if not snap.exists:
            return None
        notif = NotificationInternalRecord.model_validate(snap.to_dict())
        if notif.recipient_token_hash != token_hash:
            return None
        await ref.update({"read": True})
        return notif.model_copy(update={"read": True})

    async def save_comment(self, comment: SightingCommentDTO) -> None:
        await (
            self._client.collection("comments")
            .document(comment.id)
            .set(comment.model_dump(mode="json"))
        )

    async def list_comments(self, item_id: str) -> list[SightingCommentDTO]:
        query = self._client.collection("comments").where("item_id", "==", item_id)
        docs = [SightingCommentDTO.model_validate(doc.to_dict()) async for doc in query.stream()]
        return sorted(docs, key=lambda x: x.created_at)

    async def cleanup_prelaunch_test_data(self) -> None:
        """One-time Firestore cleanup removing seeded demo items and prelaunch QA items."""
        marker_ref = self._client.collection("_meta").document("cleanup_demo_and_test_v3")
        marker_snap = await marker_ref.get()
        if marker_snap.exists:
            return

        from datetime import UTC, datetime

        cutoff = datetime(2026, 12, 8, 10, 45, 0, tzinfo=UTC)
        removed_item_ids: set[str] = set()

        async for doc in self._client.collection("items").stream():
            data = doc.to_dict() or {}
            is_demo = bool(data.get("is_demo", False)) or doc.id.startswith("demo-")
            title = str(data.get("title", ""))
            created_raw = data.get("created_at")
            try:
                created_at = (
                    datetime.fromisoformat(created_raw)
                    if isinstance(created_raw, str)
                    else cutoff
                )
                if created_at.tzinfo is None:
                    created_at = created_at.replace(tzinfo=UTC)
            except Exception:
                created_at = cutoff

            is_test_upload = is_demo or (
                created_at < cutoff
                or title.startswith("Direct Claim: Found 14-inch")
                or "john jacobs" in title.lower()
            )
            if is_test_upload:
                removed_item_ids.add(doc.id)
                await doc.reference.delete()

        removed_match_ids: set[str] = set()
        async for doc in self._client.collection("matches").stream():
            data = doc.to_dict() or {}
            if (
                doc.id.startswith("demo-")
                or data.get("lost_item_id") in removed_item_ids
                or data.get("found_item_id") in removed_item_ids
            ):
                removed_match_ids.add(doc.id)
                await doc.reference.delete()

        async for doc in self._client.collection("verifications").stream():
            data = doc.to_dict() or {}
            if data.get("match_id") in removed_match_ids:
                await doc.reference.delete()

        async for doc in self._client.collection("notifications").stream():
            data = doc.to_dict() or {}
            if doc.id.startswith("demo-") or data.get("match_id") in removed_match_ids:
                await doc.reference.delete()

        if removed_item_ids:
            async for doc in self._client.collection("comments").stream():
                data = doc.to_dict() or {}
                if data.get("item_id") in removed_item_ids:
                    await doc.reference.delete()

        await marker_ref.set({"cleaned_at": datetime.now(UTC).isoformat()})
