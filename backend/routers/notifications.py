"""Notifications router: token-scoped alerts with zero PIN leakage."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, status

from backend.dependencies import get_repo
from backend.models.schemas import NotificationDTO
from backend.services.firestore_repo import RepositoryProtocol, to_notification_dto
from backend.services.security import hash_token

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


@router.get("", response_model=list[NotificationDTO])
async def list_notifications(
    x_reporter_token: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
) -> list[NotificationDTO]:
    """Return notifications scoped to the caller's X-Reporter-Token."""
    if not x_reporter_token:
        return []
    token_hash = hash_token(x_reporter_token)
    records = await repo.list_notifications_for_token_hash(token_hash)
    return [to_notification_dto(r) for r in records]


@router.patch("/{notification_id}/read", response_model=NotificationDTO)
async def mark_read(
    notification_id: str,
    x_reporter_token: str | None = Header(default=None),
    repo: RepositoryProtocol = Depends(get_repo),
) -> NotificationDTO:
    """Mark a token-scoped notification as read."""
    if not x_reporter_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="X-Reporter-Token header required.",
        )
    updated = await repo.mark_notification_read(notification_id, hash_token(x_reporter_token))
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    return to_notification_dto(updated)
