"""Unit tests for security helpers: magic bytes, blurring, HMAC tokens, PINs, rate limiter."""

from __future__ import annotations

import base64

import pytest

from backend.services.security import (
    MAX_UPLOAD_BYTES,
    InMemoryRateLimiter,
    UploadValidationError,
    create_reporter_token,
    generate_blurred_webp_thumbnail,
    generate_handoff_pin,
    hash_pin,
    validate_and_decode_image,
    verify_firebase_bearer_token,
    verify_pin,
    verify_reporter_token,
)
from tests.conftest import make_test_png_b64


def test_validate_and_decode_image_accepts_valid_png() -> None:
    data_uri = make_test_png_b64()
    raw, mime = validate_and_decode_image(data_uri, "image/png")
    assert mime == "image/png"
    assert raw.startswith(b"\x89PNG\r\n\x1a\n")


def test_validate_and_decode_image_rejects_spoofed_magic_bytes() -> None:
    fake_exe = base64.b64encode(b"MZ\x90\x00not-really-a-jpeg").decode("ascii")
    with pytest.raises(UploadValidationError, match="magic bytes"):
        validate_and_decode_image(fake_exe, "image/jpeg")


def test_validate_and_decode_image_rejects_oversized_payload() -> None:
    oversized = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * (MAX_UPLOAD_BYTES + 10)).decode(
        "ascii"
    )
    with pytest.raises(UploadValidationError, match="2 MB"):
        validate_and_decode_image(oversized, "image/png")


def test_generate_blurred_webp_thumbnail_produces_webp_data_uri() -> None:
    raw, _ = validate_and_decode_image(make_test_png_b64(), "image/png")
    blurred = generate_blurred_webp_thumbnail(raw)
    assert blurred.startswith("data:image/webp;base64,")


def test_hmac_reporter_token_roundtrip_and_tamper_rejection() -> None:
    secret = "super-secret-test-key"
    token = create_reporter_token("item-123", secret)
    assert verify_reporter_token(token, "item-123", secret) is True
    assert verify_reporter_token(token, "item-999", secret) is False
    assert verify_reporter_token(token + "x", "item-123", secret) is False


def test_handoff_pin_generation_and_constant_time_hash() -> None:
    secret = "pin-secret"
    pin = generate_handoff_pin()
    assert len(pin) == 6
    assert pin.isdigit()
    pin_hash = hash_pin(pin, secret)
    assert pin != pin_hash
    assert verify_pin(pin, pin_hash, secret) is True
    assert verify_pin("000000" if pin != "000000" else "111111", pin_hash, secret) is False


def test_rate_limiter_enforces_budget() -> None:
    limiter = InMemoryRateLimiter(max_requests=2, window_seconds=60)
    assert limiter.allow("client-1") is True
    assert limiter.allow("client-1") is True
    assert limiter.allow("client-1") is False
    assert limiter.allow("client-2") is True


def test_verify_firebase_bearer_token_handles_edge_cases(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert verify_firebase_bearer_token(None) is None
    assert verify_firebase_bearer_token("Basic abc123") is None
    assert verify_firebase_bearer_token("Bearer ") is None

    # No project ID configured -> None without calling Google verifier
    monkeypatch.delenv("VITE_FIREBASE_PROJECT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.delenv("GCP_PROJECT", raising=False)
    monkeypatch.delenv("FIREBASE_SERVICE_ACCOUNT_JSON", raising=False)
    assert verify_firebase_bearer_token("Bearer some-jwt") is None

    monkeypatch.setenv("FIREBASE_SERVICE_ACCOUNT_JSON", '{"project_id": "proj-from-sa"}')

    target = "backend.services.security.google_id_token.verify_firebase_token"

    def _fake_unverified(token, req, audience=None):
        assert audience == "proj-from-sa"
        return {"email": "User@Campus.edu", "email_verified": False}

    monkeypatch.setattr(target, _fake_unverified)
    assert verify_firebase_bearer_token("Bearer jwt-unverified") is None

    def _fake_verified(token, req, audience=None):
        return {"email": "  Finder.User@Campus.edu ", "email_verified": True}

    monkeypatch.setattr(target, _fake_verified)
    assert verify_firebase_bearer_token("Bearer jwt-valid") == "finder.user@campus.edu"

    def _fake_error(token, req, audience=None):
        raise ValueError("expired")

    monkeypatch.setattr(target, _fake_error)
    assert verify_firebase_bearer_token("Bearer jwt-expired") is None
