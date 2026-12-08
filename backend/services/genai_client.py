"""Google GenAI SDK wrapper with configurable models, caching, and deterministic fallbacks."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import math
from typing import TypeVar

from pydantic import BaseModel

from backend.config import Settings

logger = logging.getLogger(__name__)
TModel = TypeVar("TModel", bound=BaseModel)


def compute_embedding_hash(text: str, image_b64: str | None = None) -> str:
    """Create a stable SHA-256 cache key for embedding inputs."""
    h = hashlib.sha256()
    h.update(text.encode("utf-8"))
    if image_b64:
        h.update(image_b64[:2048].encode("utf-8"))
    return h.hexdigest()


def deterministic_fallback_embedding(text: str, dims: int = 128) -> list[float]:
    """Produce a normalized deterministic bag-of-trigrams vector when API is unavailable."""
    vec = [0.0] * dims
    cleaned = text.lower().strip()
    if not cleaned:
        return vec
    tokens = cleaned.split()
    grams: list[str] = list(tokens)
    for token in tokens:
        if len(token) >= 3:
            grams.extend(token[i : i + 3] for i in range(len(token) - 2))
    for gram in grams:
        digest = hashlib.sha256(gram.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:2], "big") % dims
        sign = 1.0 if (digest[2] % 2 == 0) else -1.0
        vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0.0:
        return vec
    return [round(v / norm, 6) for v in vec]


class GenAIClientWrapper:
    """Thin async wrapper around google-genai with timeout and quota-safe fallbacks."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._client = None
        if settings.gemini_api_key:
            try:
                from google import genai

                self._client = genai.Client(api_key=settings.gemini_api_key)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to initialize google-genai Client: %s", exc)

    @property
    def is_live(self) -> bool:
        """Return True if a live Gemini client is configured."""
        return self._client is not None

    async def generate_structured(
        self,
        *,
        model: str,
        prompt: str,
        response_schema: type[TModel],
        image_bytes: bytes | None = None,
        image_mime_type: str | None = None,
    ) -> TModel | None:
        """Call Gemini structured JSON output with timeout; returns None on error/quota."""
        if not self._client:
            return None

        from google.genai import types

        contents: list[object] = [prompt]
        if image_bytes and image_mime_type:
            contents.append(types.Part.from_bytes(data=image_bytes, mime_type=image_mime_type))

        def _call() -> str:
            resp = self._client.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=response_schema,
                    temperature=0.2,
                ),
            )
            return resp.text or ""

        try:
            raw_text = await asyncio.wait_for(
                asyncio.to_thread(_call),
                timeout=self.settings.agent_timeout_seconds,
            )
            data = json.loads(raw_text)
            return response_schema.model_validate(data)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Gemini structured call (%s) fell back: %s", model, exc)
            return None

    async def embed_item(
        self,
        *,
        text: str,
        image_bytes: bytes | None = None,
        image_mime_type: str | None = None,
    ) -> list[float]:
        """Generate multimodal embedding with automatic text-only and local fallbacks."""
        if not self._client:
            return deterministic_fallback_embedding(text)

        from google.genai import types

        def _embed(contents: object) -> list[float]:
            resp = self._client.models.embed_content(
                model=self.settings.gemini_embedding_model,
                contents=contents,
            )
            if resp.embeddings and resp.embeddings[0].values:
                return list(resp.embeddings[0].values)
            return []

        # Attempt multimodal embedding first if image is present
        if image_bytes and image_mime_type:
            try:
                part = types.Part.from_bytes(data=image_bytes, mime_type=image_mime_type)
                values = await asyncio.wait_for(
                    asyncio.to_thread(_embed, [text, part]),
                    timeout=self.settings.agent_timeout_seconds,
                )
                if values:
                    return values
            except Exception as exc:  # noqa: BLE001
                logger.info("Multimodal embedding unavailable, falling back to text: %s", exc)

        # Text-only embedding fallback via configured embedding model
        try:
            values = await asyncio.wait_for(
                asyncio.to_thread(_embed, text),
                timeout=self.settings.agent_timeout_seconds,
            )
            if values:
                return values
        except Exception as exc:  # noqa: BLE001
            logger.warning("Text embedding failed, using deterministic fallback: %s", exc)

        return deterministic_fallback_embedding(text)
