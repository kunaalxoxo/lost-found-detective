"""Deterministic hybrid matching math: cosine similarity, geo decay, and causal time."""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from backend.models.schemas import ScoreBreakdown

EARTH_RADIUS_KM = 6371.0
MIN_VECTOR_SCORE = 0.35
MIN_HYBRID_SAME_CATEGORY = 0.55
MIN_HYBRID_DIFF_CATEGORY = 0.60


def qualifies_as_candidate(
    vector_score: float,
    hybrid_score: float,
    category_match: bool,
) -> bool:
    """Enforce hard semantic vector gate and category-aware hybrid threshold."""
    if vector_score < MIN_VECTOR_SCORE:
        return False
    threshold = MIN_HYBRID_SAME_CATEGORY if category_match else MIN_HYBRID_DIFF_CATEGORY
    return hybrid_score >= threshold


def cosine_similarity(vec_a: Sequence[float], vec_b: Sequence[float]) -> float:
    """Compute clamped cosine similarity in [0.0, 1.0] safely."""
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b, strict=True))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    raw = dot / (norm_a * norm_b)
    return max(0.0, min(1.0, raw))


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate great-circle distance in kilometers between two coordinates."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


def compute_geo_score(
    lat1: float,
    lng1: float,
    lat2: float,
    lng2: float,
    max_radius_km: float = 25.0,
) -> float:
    """Return exponential proximity score in [0.0, 1.0], 0.0 beyond max_radius_km."""
    dist_km = haversine_km(lat1, lng1, lat2, lng2)
    if dist_km > max_radius_km:
        return 0.0
    # Half-score around ~2.5 km for campus/city scale
    return max(0.0, min(1.0, math.exp(-dist_km / 3.5)))


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def passes_causal_time_filter(
    lost_ts: datetime,
    found_ts: datetime,
    tolerance_hours: float = 2.0,
) -> bool:
    """Ensure found timestamp is not significantly earlier than lost timestamp."""
    lost_utc = _ensure_utc(lost_ts)
    found_utc = _ensure_utc(found_ts)
    return found_utc >= (lost_utc - timedelta(hours=tolerance_hours))


def compute_time_score(
    lost_ts: datetime,
    found_ts: datetime,
    half_life_hours: float = 72.0,
) -> float:
    """Return temporal closeness score in [0.0, 1.0] using exponential decay."""
    lost_utc = _ensure_utc(lost_ts)
    found_utc = _ensure_utc(found_ts)
    diff_hours = abs((found_utc - lost_utc).total_seconds()) / 3600.0
    return max(0.0, min(1.0, math.exp(-math.log(2.0) * diff_hours / half_life_hours)))


def compute_hybrid_score(
    vector_score: float,
    geo_score: float,
    time_score: float,
    category_match: bool,
) -> ScoreBreakdown:
    """Combine multimodal vector, geo, time, and category signals into a weighted score."""
    cat_score = 1.0 if category_match else 0.0
    hybrid = 0.55 * vector_score + 0.25 * geo_score + 0.15 * time_score + 0.05 * cat_score
    return ScoreBreakdown(
        vector=round(vector_score, 4),
        geo=round(geo_score, 4),
        time=round(time_score, 4),
        category=cat_score,
        hybrid_score=round(max(0.0, min(1.0, hybrid)), 4),
    )
