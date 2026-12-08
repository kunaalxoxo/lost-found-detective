"""Integration tests for upload security validation, headers, and rate limiting."""

from __future__ import annotations

import base64
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app


def test_health_and_security_headers(client: TestClient) -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["ai_mode"] == "fallback"
    assert body["storage_backend"] == "memory"
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["X-Frame-Options"] == "DENY"
    assert resp.headers["Permissions-Policy"] == "geolocation=(self), camera=(), microphone=()"
    assert resp.headers["Cross-Origin-Opener-Policy"] == "same-origin-allow-popups"


def test_public_config_reads_runtime_firebase_env(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Default test env has no VITE_FIREBASE_* set -> googleAuthEnabled is False
    resp_off = client.get("/api/public-config")
    assert resp_off.status_code == 200
    assert resp_off.json()["googleAuthEnabled"] is False

    # Runtime env vars enable googleAuthEnabled immediately without rebuild
    monkeypatch.setenv("VITE_FIREBASE_API_KEY", "AIzaPublicWebKey123")
    monkeypatch.setenv("VITE_FIREBASE_AUTH_DOMAIN", "unlost.firebaseapp.com")
    monkeypatch.setenv("VITE_FIREBASE_PROJECT_ID", "unlost-proj")
    monkeypatch.setenv("VITE_FIREBASE_APP_ID", "1:123:web:abc")

    resp_on = client.get("/api/public-config")
    assert resp_on.status_code == 200
    data = resp_on.json()
    assert data["googleAuthEnabled"] is True
    assert data["firebase"]["projectId"] == "unlost-proj"


def test_spa_serving_and_api_404_isolation(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text(
        "<!doctype html><html><body>Lost & Found SPA</body></html>",
        encoding="utf-8",
    )
    settings = Settings(
        app_env="test",
        gemini_api_key="",
        static_dir=str(tmp_path),
        hmac_secret="test-secret-key-at-least-32-bytes-long",
    )
    app = create_app(custom_settings=settings)
    with TestClient(app) as tc:
        root = tc.get("/")
        assert root.status_code == 200
        assert "Lost & Found SPA" in root.text

        spa_fallback = tc.get("/some/client/route")
        assert spa_fallback.status_code == 200
        assert "Lost & Found SPA" in spa_fallback.text

        missing_api = tc.get("/api/does-not-exist")
        assert missing_api.status_code == 404
        assert missing_api.json()["detail"]

        traversal = tc.get("/../pyproject.toml")
        assert traversal.status_code == 200
        assert "Lost & Found SPA" in traversal.text


def test_spoofed_magic_bytes_upload_rejected(client: TestClient) -> None:
    spoofed = base64.b64encode(b"#!/bin/sh\nrm -rf /").decode("ascii")
    resp = client.post(
        "/api/items",
        json={
            "type": "found",
            "user_description": "Found a mysterious item near library desk",
            "location": {"label": "Main Library", "lat": 37.4275, "lng": -122.1697},
            "event_timestamp": datetime.now(UTC).isoformat(),
            "image_b64": spoofed,
            "image_mime_type": "image/png",
        },
    )
    assert resp.status_code == 400
    assert "magic bytes" in resp.json()["detail"].lower()


def test_rate_limiter_returns_429_when_exceeded() -> None:
    tight_settings = Settings(
        app_env="test",
        gemini_api_key="",
        use_firestore=False,
        hmac_secret="test-secret-key-at-least-32-bytes-long",
        rate_limit_requests=2,
        rate_limit_window_seconds=60,
    )
    app = create_app(custom_settings=tight_settings)
    with TestClient(app) as tc:
        payload = {
            "type": "lost",
            "user_description": "Lost black umbrella near student union building",
            "location": {"label": "Student Union", "lat": 37.4241, "lng": -122.1705},
            "event_timestamp": datetime.now(UTC).isoformat(),
        }
        assert tc.post("/api/items", json=payload).status_code == 201
        assert tc.post("/api/items", json=payload).status_code == 201
        r3 = tc.post("/api/items", json=payload)
        assert r3.status_code == 429


def test_match_404_and_otp_per_match_brute_force_rate_limit(client: TestClient) -> None:
    assert client.get("/api/matches/non-existent-id").status_code == 404

    now = datetime.now(UTC)
    found_res = client.post(
        "/api/items",
        json={
            "type": "found",
            "title": "Green Hydro Flask",
            "user_description": "Found dark green Hydro Flask bottle at Engineering Quad.",
            "location": {"label": "Engineering Quad Front Desk", "lat": 37.4292, "lng": -122.1731},
            "event_timestamp": now.isoformat(),
            "finder_question": "What sticker is on the side?",
            "finder_answer": "Blue wave decal",
        },
    ).json()
    claim = client.post(f"/api/items/{found_res['item']['id']}/claim").json()
    match_id = claim["match"]["id"]
    token = claim["claimant_token"]
    questions = client.post(
        f"/api/verifications/{match_id}/start",
        headers={"X-Reporter-Token": token},
    ).json()["questions"]
    pass_resp = client.post(
        f"/api/verifications/{match_id}/submit",
        headers={"X-Reporter-Token": token},
        json={
            "answers": [
                {"question_id": q["id"], "answer": "Blue wave decal on dark green bottle"}
                for q in questions
            ]
        },
    ).json()
    wrong_pin = "000000" if pass_resp["handoff_pin"] != "000000" else "111111"

    for _ in range(5):
        attempt = client.post(
            f"/api/verifications/{match_id}/confirm-handoff",
            json={"pin": wrong_pin},
        )
        assert attempt.status_code == 403

    locked = client.post(
        f"/api/verifications/{match_id}/confirm-handoff",
        json={"pin": wrong_pin},
    )
    assert locked.status_code == 429
