"""Health, safe-zone registry, and demo persona endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Request

from backend.agents.recovery_coordinator import CAMPUS_SAFE_ZONES
from backend.config import get_settings

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health")
async def health_check(request: Request) -> dict[str, str]:
    """Return service health, AI mode, and storage backend without leaking secrets."""
    settings = getattr(request.app.state, "settings", get_settings())
    orchestrator = getattr(request.app.state, "orchestrator", None)
    ai_mode = "live" if (orchestrator and orchestrator.genai.is_live) else "fallback"
    return {
        "status": "ok",
        "service": "lost-found-detective",
        "ai_mode": ai_mode,
        "storage_backend": settings.effective_storage_backend,
    }


@router.get("/safe-zones")
async def list_safe_zones() -> list[dict[str, object]]:
    """Return curated campus safe zones for the accessible location picker."""
    return CAMPUS_SAFE_ZONES


@router.get("/demo/personas")
async def list_demo_personas(request: Request) -> dict[str, dict[str, str]]:
    """Return demo persona tokens strictly for pre-seeded demo records."""
    return getattr(request.app.state, "demo_tokens", {})
