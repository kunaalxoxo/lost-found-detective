"""Health, public client config, safe-zone registry, and demo persona endpoints."""

from __future__ import annotations

import os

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


@router.get("/public-config")
async def get_public_config() -> dict[str, object]:
    """Return public Firebase Web SDK configuration loaded from runtime env vars."""
    api_key = os.environ.get("VITE_FIREBASE_API_KEY", "").strip()
    auth_domain = os.environ.get("VITE_FIREBASE_AUTH_DOMAIN", "").strip()
    project_id = os.environ.get("VITE_FIREBASE_PROJECT_ID", "").strip()
    app_id = os.environ.get("VITE_FIREBASE_APP_ID", "").strip()

    google_auth_enabled = all(bool(v) for v in (api_key, auth_domain, project_id, app_id))
    return {
        "firebase": {
            "apiKey": api_key,
            "authDomain": auth_domain,
            "projectId": project_id,
            "appId": app_id,
        },
        "googleAuthEnabled": google_auth_enabled,
    }


@router.get("/safe-zones")
async def list_safe_zones() -> list[dict[str, object]]:
    """Return curated campus safe zones for the accessible location picker."""
    return CAMPUS_SAFE_ZONES


@router.get("/demo/personas")
async def list_demo_personas(request: Request) -> dict[str, dict[str, str]]:
    """Return demo persona tokens strictly for pre-seeded demo records."""
    return getattr(request.app.state, "demo_tokens", {})
