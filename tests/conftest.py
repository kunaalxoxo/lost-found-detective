"""Shared pytest fixtures for unit and integration tests."""

from __future__ import annotations

import base64
import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.config import Settings
from backend.main import create_app


def make_test_png_b64(color: tuple[int, int, int] = (30, 64, 175)) -> str:
    """Create a tiny valid PNG image encoded as a data URI."""
    img = Image.new("RGB", (120, 90), color=(240, 244, 248))
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, 100, 70], fill=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


@pytest.fixture()
def test_settings() -> Settings:
    """Isolated settings using in-memory repository and deterministic local fallbacks."""
    return Settings(
        app_env="test",
        gemini_api_key="",
        use_firestore=False,
        use_secret_manager=False,
        hmac_secret="test-secret-key-at-least-32-bytes-long",
        rate_limit_requests=30,
        rate_limit_window_seconds=60,
        seed_demo=True,
    )


@pytest.fixture()
def client(test_settings: Settings) -> TestClient:
    """FastAPI TestClient with lifespan initialized."""
    app = create_app(custom_settings=test_settings)
    with TestClient(app) as tc:
        yield tc
