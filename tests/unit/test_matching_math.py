"""Unit tests for hybrid matching math: cosine similarity, Haversine geo, causal time."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from backend.services.matching_math import (
    compute_geo_score,
    compute_hybrid_score,
    compute_time_score,
    cosine_similarity,
    haversine_km,
    passes_causal_time_filter,
    qualifies_as_candidate,
)


def test_cosine_similarity_handles_identical_orthogonal_and_zero_vectors() -> None:
    assert cosine_similarity([1.0, 0.0], [1.0, 0.0]) == pytest.approx(1.0)
    assert cosine_similarity([1.0, 0.0], [0.0, 1.0]) == pytest.approx(0.0)
    assert cosine_similarity([0.0, 0.0], [1.0, 2.0]) == 0.0
    assert cosine_similarity([1.0], [1.0, 2.0]) == 0.0


def test_haversine_and_geo_decay() -> None:
    assert haversine_km(37.4275, -122.1697, 37.4275, -122.1697) == pytest.approx(0.0)
    assert compute_geo_score(37.4275, -122.1697, 37.4275, -122.1697) == pytest.approx(1.0)
    # ~50 km away -> beyond 25 km max radius
    assert compute_geo_score(37.4275, -122.1697, 37.87, -122.27) == 0.0


def test_causal_time_filter_blocks_found_much_earlier_than_lost() -> None:
    lost_ts = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    found_after = lost_ts + timedelta(hours=1)
    found_within_tol = lost_ts - timedelta(hours=1)
    found_too_early = lost_ts - timedelta(hours=5)

    assert passes_causal_time_filter(lost_ts, found_after) is True
    assert passes_causal_time_filter(lost_ts, found_within_tol) is True
    assert passes_causal_time_filter(lost_ts, found_too_early) is False


def test_compute_time_score_and_hybrid_weights() -> None:
    t0 = datetime(2026, 12, 8, 10, 0, tzinfo=UTC)
    assert compute_time_score(t0, t0) == pytest.approx(1.0)
    assert compute_time_score(t0, t0 + timedelta(hours=72)) == pytest.approx(0.5, abs=0.01)

    breakdown = compute_hybrid_score(1.0, 1.0, 1.0, True)
    assert breakdown.hybrid_score == pytest.approx(1.0)
    partial = compute_hybrid_score(0.8, 0.6, 0.5, False)
    expected = 0.55 * 0.8 + 0.25 * 0.6 + 0.15 * 0.5
    assert partial.hybrid_score == pytest.approx(expected, abs=1e-4)


def test_qualifies_as_candidate_rejects_low_vector_even_at_same_location() -> None:
    # 8% vector, 100% geo, 100% time -> hybrid ~0.44 -> must be rejected by vector gate
    low_vec = compute_hybrid_score(0.08, 1.0, 1.0, False)
    assert qualifies_as_candidate(0.08, low_vec.hybrid_score, False) is False
    # Even if hybrid were artificially >= 0.60, vector < 0.35 is still rejected
    assert qualifies_as_candidate(0.34, 0.85, True) is False
    # Valid vector with category match >= 0.55 passes; mismatch requires >= 0.60
    assert qualifies_as_candidate(0.40, 0.56, True) is True
    assert qualifies_as_candidate(0.40, 0.56, False) is False
    assert qualifies_as_candidate(0.40, 0.62, False) is True
