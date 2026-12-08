"""Matches router: inspect ranked detective matches."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from backend.dependencies import get_repo
from backend.models.schemas import MatchPublicDTO
from backend.services.firestore_repo import RepositoryProtocol, redact_match

router = APIRouter(prefix="/api/matches", tags=["matches"])


@router.get("", response_model=list[MatchPublicDTO])
async def list_matches(repo: RepositoryProtocol = Depends(get_repo)) -> list[MatchPublicDTO]:
    """List ranked candidate and verified matches without exposing private clues."""
    records = await repo.list_matches()
    return [redact_match(m) for m in records]


@router.get("/{match_id}", response_model=MatchPublicDTO)
async def get_match(match_id: str, repo: RepositoryProtocol = Depends(get_repo)) -> MatchPublicDTO:
    """Retrieve a single match by ID."""
    match = await repo.get_match(match_id)
    if not match:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Match not found.")
    return redact_match(match)
