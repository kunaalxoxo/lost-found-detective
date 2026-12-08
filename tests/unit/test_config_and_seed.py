"""Unit tests for production config validation, ADK env wiring, and idempotent seeding."""

from __future__ import annotations

import os

import pytest

from backend.agents.orchestrator import DetectiveOrchestrator
from backend.config import Settings
from backend.services.firestore_repo import InMemoryRepository
from backend.services.seed import DEMO_LOST_ID, seed_demo_data


def test_resolve_secrets_strips_and_exports_adk_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_GENAI_USE_VERTEXAI", raising=False)

    settings = Settings(
        gemini_api_key="  test-gemini-key-123  \n",
        hmac_secret="  prod-secret-value-at-least-32-chars  ",
        storage_backend="firestore",
    )
    settings.resolve_secrets()

    assert settings.gemini_api_key == "test-gemini-key-123"
    assert settings.hmac_secret == "prod-secret-value-at-least-32-chars"
    assert os.environ["GOOGLE_API_KEY"] == "test-gemini-key-123"
    assert os.environ["GOOGLE_GENAI_USE_VERTEXAI"] == "FALSE"


def test_firestore_requires_non_default_app_secret_key() -> None:
    settings = Settings(storage_backend="firestore")
    with pytest.raises(ValueError, match="APP_SECRET_KEY"):
        settings.resolve_secrets()


@pytest.mark.asyncio
async def test_seed_demo_data_is_idempotent_across_cold_starts() -> None:
    settings = Settings(gemini_api_key="", hmac_secret="deterministic-secret-32-bytes-long")
    repo = InMemoryRepository()
    orchestrator = DetectiveOrchestrator(settings=settings, repo=repo)

    tokens_run1 = await seed_demo_data(repo, orchestrator, settings)
    count_after_run1 = len(await repo.list_items())

    # Simulate second Cloud Run instance cold start against the same DB
    tokens_run2 = await seed_demo_data(repo, orchestrator, settings)
    count_after_run2 = len(await repo.list_items())

    assert count_after_run1 == count_after_run2
    assert await repo.get_item(DEMO_LOST_ID) is not None
    assert tokens_run1 == tokens_run2


def test_vercel_entrypoint_imports_and_initializes_without_lifespan() -> None:
    from fastapi.testclient import TestClient

    from api.index import app

    # Simulate serverless invocation without running ASGI lifespan context
    tc = TestClient(app)
    resp = tc.get("/api/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


def test_settings_accepts_inline_firebase_service_account_json(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT_JSON", '  {"project_id": "demo-proj"}  ')
    settings = Settings(_env_file=None, hmac_secret="prod-secret-value-at-least-32-chars")
    settings.resolve_secrets()
    assert settings.firebase_service_account_json == '{"project_id": "demo-proj"}'
    assert settings.effective_storage_backend == "firestore"
