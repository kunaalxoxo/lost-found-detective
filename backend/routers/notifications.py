"""Notifications router: token-scoped alerts with zero PIN leakage."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, status

from backend.dependencies import get_repo
from backend.models.schemas import NotificationDTO, NotificationInternalRecord
from backend.services.firestore_repo import RepositoryProtocol, to_notification_dto
from backend.services.security import hash_token, verify_firebase_bearer_token

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


async def _resolve_token_hashes(
    repo: RepositoryProtocol,
    x_reporter_token: str | None,
    authorization: str | None,
) -> list[str]:
    hashes: list[str] = []
    if x_reporter_token:
        hashes.append(hash_token(x_reporter_token))
    verified_email = verify_firebase_bearer_token(authorization)
    if verified_email:
        items = await repo.list_items()
        for item in items:
            if (
                (item.contact_channel or "").strip().lower() == verified_email
                and item.reporter_token_hash
                and item.reporter_token_hash not in hashes
            ):
                hashes.append(item.reporter_token_hash)
    return hashes


@router.get("", response_model=list[NotificationDTO])
async def list_notifications(
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
) -> list[NotificationDTO]:
    """Return notifications scoped to caller's reporter token or verified Google account."""
    token_hashes = await _resolve_token_hashes(repo, x_reporter_token, authorization)
    if not token_hashes:
        return []
    seen: dict[str, NotificationInternalRecord] = {}
    for th in token_hashes:
        for rec in await repo.list_notifications_for_token_hash(th):
            seen[rec.id] = rec
    ordered = sorted(seen.values(), key=lambda x: x.created_at, reverse=True)
    return [to_notification_dto(r) for r in ordered]


@router.patch("/{notification_id}/read", response_model=NotificationDTO)
async def mark_read(
    notification_id: str,
    x_reporter_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
) -> NotificationDTO:
    """Mark a token- or Google-account-scoped notification as read."""
    token_hashes = await _resolve_token_hashes(repo, x_reporter_token, authorization)
    if not token_hashes:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="X-Reporter-Token or Authorization header required.",
        )
    for th in token_hashes:
        updated = await repo.mark_notification_read(notification_id, th)
        if updated:
            return to_notification_dto(updated)
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
