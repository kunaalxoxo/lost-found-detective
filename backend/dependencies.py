"""FastAPI dependency providers for settings, repository, rate limiter, and orchestrator."""

from __future__ import annotations

from fastapi import HTTPException, Request, status

from backend.agents.orchestrator import DetectiveOrchestrator
from backend.config import Settings, get_settings
from backend.services.firestore_repo import (
    FirestoreRepository,
    InMemoryRepository,
    RepositoryProtocol,
)
from backend.services.security import InMemoryRateLimiter


def build_repository(settings: Settings) -> RepositoryProtocol:
    """Create FirestoreRepository in production or InMemoryRepository locally."""
    if settings.is_firestore:
        return FirestoreRepository(
            project_id=settings.google_cloud_project,
            service_account_json=settings.firebase_service_account_json or None,
        )
    return InMemoryRepository()


def get_repo(request: Request) -> RepositoryProtocol:
    """Return app-scoped repository instance."""
    return request.app.state.repo


def get_orchestrator(request: Request) -> DetectiveOrchestrator:
    """Return app-scoped multi-agent orchestrator."""
    return request.app.state.orchestrator


def get_app_settings(request: Request) -> Settings:
    """Return app-scoped settings."""
    return getattr(request.app.state, "settings", get_settings())


def enforce_rate_limit(request: Request) -> None:
    """Enforce per-client sliding-window rate limit."""
    limiter: InMemoryRateLimiter = request.app.state.rate_limiter
    client_host = request.client.host if request.client else "unknown"
    if not limiter.allow(client_host):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded. Please wait before retrying.",
        )


def enforce_otp_rate_limit(match_id: str, request: Request) -> None:
    """Enforce strict per-match 6-digit OTP attempt budget to prevent brute force."""
    limiter: InMemoryRateLimiter | None = getattr(request.app.state, "otp_rate_limiter", None)
    if limiter is None:
        return
    client_host = request.client.host if request.client else "unknown"
    if not limiter.allow(f"{client_host}:otp:{match_id}"):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many OTP attempts for this match. Please wait 60 seconds before retrying.",
        )
