"""Tests for POST /api/screenings/analyze endpoint."""

from __future__ import annotations

import io
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw


ANALYZE_URL = "/api/screenings/analyze"
ASSESS_URL = "/api/screenings/assess"


def _portrait_jpeg_bytes() -> bytes:
    image = Image.new("RGB", (512, 512), color=(105, 145, 185))
    draw = ImageDraw.Draw(image)
    draw.ellipse((120, 70, 392, 430), fill=(198, 145, 118))
    draw.ellipse((175, 190, 205, 215), fill=(40, 35, 30))
    draw.ellipse((300, 190, 330, 215), fill=(40, 35, 30))
    draw.arc((190, 240, 325, 355), start=10, end=170, fill=(95, 35, 35), width=8)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG")
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# Model unavailable
# ---------------------------------------------------------------------------

def test_analyze_model_unavailable_returns_503(
    client_no_model: TestClient, valid_jpeg: bytes
) -> None:
    resp = client_no_model.post(
        ANALYZE_URL,
        files={"file": ("retina.jpg", valid_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 503
    data = resp.json()
    assert "detail" in data


# ---------------------------------------------------------------------------
# Input validation
# ---------------------------------------------------------------------------

def test_analyze_corrupt_image_returns_400(
    client_with_model: TestClient, corrupt_bytes: bytes
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("bad.jpg", corrupt_bytes, "image/jpeg")},
    )
    assert resp.status_code == 400


def test_analyze_unsupported_format_returns_415(
    client_with_model: TestClient
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("doc.pdf", b"%PDF-1.4 fake", "application/pdf")},
    )
    assert resp.status_code == 415


def test_analyze_oversized_upload_returns_413(
    client_with_model: TestClient
) -> None:
    # 11 MB of fake data, declared as JPEG
    big_data = b"\xff\xd8\xff\xe0" + b"\x00" * (11 * 1024 * 1024)
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("big.jpg", big_data, "image/jpeg")},
    )
    assert resp.status_code == 413


# ---------------------------------------------------------------------------
# Quality gate
# ---------------------------------------------------------------------------

def test_analyze_blank_image_fails_quality_gate(
    client_with_model: TestClient, blank_jpeg: bytes
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("blank.jpg", blank_jpeg, "image/jpeg")},
    )
    # Quality gate returns 422 with structured detail
    assert resp.status_code == 422
    data = resp.json()
    assert "detail" in data
    detail = data["detail"]
    assert detail["status"] == "quality_failure"
    assert "reason" in detail


def test_analyze_non_fundus_photo_is_rejected_before_inference(
    client_with_model: TestClient,
) -> None:
    """A regular portrait-like photo must not receive a DR grade."""
    response = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("portrait.jpg", _portrait_jpeg_bytes(), "image/jpeg")},
    )

    assert response.status_code == 422
    assert "does not look like a retinal fundus photo" in response.json()["detail"]["reason"]
    from app.services import screening_service

    screening_service.model_service.predict.assert_not_called()


def test_assess_endpoint_returns_authoritative_pass_without_inference(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    response = client_with_model.post(
        ASSESS_URL,
        files={"file": ("retina.jpg", valid_jpeg, "image/jpeg")},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["eligible"] is True
    assert all(check["passed"] for check in data["quality"]["checks"])
    from app.services import screening_service

    screening_service.model_service.predict.assert_not_called()


def test_assess_endpoint_returns_failed_checks_without_inference(
    client_with_model: TestClient,
) -> None:
    response = client_with_model.post(
        ASSESS_URL,
        files={"file": ("portrait.jpg", _portrait_jpeg_bytes(), "image/jpeg")},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["eligible"] is False
    assert data["reason"]
    fundus_check = next(
        check for check in data["quality"]["checks"]
        if check["name"] == "fundus_field_appearance"
    )
    assert fundus_check["passed"] is False
    from app.services import screening_service

    screening_service.model_service.predict.assert_not_called()


def test_assess_endpoint_rejects_corrupt_image_without_assessment(
    client_with_model: TestClient, corrupt_bytes: bytes
) -> None:
    response = client_with_model.post(
        ASSESS_URL,
        files={"file": ("bad.jpg", corrupt_bytes, "image/jpeg")},
    )
    assert response.status_code == 400


def test_analyze_tiny_image_fails_quality_gate(
    client_with_model: TestClient, tiny_jpeg: bytes
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("tiny.jpg", tiny_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 422
    data = resp.json()
    assert data["detail"]["status"] == "quality_failure"
    resolution_check = next(
        check for check in data["detail"]["quality"]["checks"]
        if check["name"] == "minimum_resolution"
    )
    assert resolution_check["passed"] is False
    from app.services import screening_service

    screening_service.model_service.predict.assert_not_called()


# ---------------------------------------------------------------------------
# Successful inference
# ---------------------------------------------------------------------------

def test_analyze_valid_image_returns_200(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 200
    data = resp.json()
    _assert_valid_screening_response(data)


def test_gradcam_failure_does_not_discard_prediction(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    response = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["prediction"]["grade"] == 2
    assert data["prediction"]["confidence_percent"] == 75.5
    assert data["explainability"]["status"] == "failed"
    assert data["explainability"]["available"] is False
    assert data["gradcam_image"] is None


def test_explainability_can_be_not_requested(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    response = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
        data={"generate_explainability": "false"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["prediction"]["grade"] == 2
    assert data["explainability"]["status"] == "not_requested"
    assert data["gradcam_image"] is None


def test_selected_class_explanation_uses_requested_target(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    response = client_with_model.post(
        "/api/screenings/explain",
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
        data={"target_class": "3"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["model_identifier"] == "IRISaathi-EfficientNet-B0-APTOS-v1"
    assert data["explainability"]["status"] == "available"
    assert data["explainability"]["target_class"] == 3
    assert data["explainability"]["method"] == "Grad-CAM"
    assert data["explainability"]["heatmap_image"].startswith("data:image/png;base64,")


def test_selected_class_explanation_rejects_out_of_range_target(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    response = client_with_model.post(
        "/api/screenings/explain",
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
        data={"target_class": "5"},
    )
    assert response.status_code == 422


def test_analyze_png_image_accepted(
    client_with_model: TestClient, valid_png: bytes
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.png", valid_png, "image/png")},
    )
    assert resp.status_code == 200


def _assert_valid_screening_response(data: dict[str, Any]) -> None:
    assert data["status"] == "ok"
    assert "model_identifier" in data
    assert data["model_identifier"] == "IRISaathi-EfficientNet-B0-APTOS-v1"

    pred = data["prediction"]
    assert "grade" in pred
    assert pred["grade"] in {0, 1, 2, 3, 4}
    assert "grade_name" in pred
    assert pred["grade_name"] in [
        "No DR", "Mild NPDR", "Moderate NPDR", "Severe NPDR", "Proliferative DR"
    ]
    assert 0.0 <= pred["confidence_percent"] <= 100.0

    probs = pred["probabilities_percent"]
    assert set(probs.keys()) == {"grade0", "grade1", "grade2", "grade3", "grade4"}
    total = sum(probs.values())
    assert abs(total - 100.0) < 1.0, f"Probabilities sum to {total}, expected ~100"
    for v in probs.values():
        assert 0.0 <= v <= 100.0

    assert data["processing_time_ms"] >= 0

    quality = data["quality"]
    assert "checks" in quality
    assert isinstance(quality["checks"], list)
    assert len(quality["checks"]) >= 1
    for check in quality["checks"]:
        assert "name" in check
        assert "passed" in check
        assert isinstance(check["passed"], bool)


# ---------------------------------------------------------------------------
# Response structure specifics
# ---------------------------------------------------------------------------

def test_response_has_no_fabricated_lesions(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    """The EfficientNet-B0 classifier does not produce lesion detections."""
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "lesions" not in data
    assert "lesionCounts" not in data
    assert "quadrantCounts" not in data


def test_explainability_failure_keeps_legacy_response_field_null(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    """A failed explanation is explicit and does not substitute a fake heatmap."""
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["explainability"]["status"] == "failed"
    assert data["gradcam_image"] is None


def test_five_class_probabilities(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 200
    probs = resp.json()["prediction"]["probabilities_percent"]
    assert len(probs) == 5


def test_grade_name_matches_grade_index(
    client_with_model: TestClient, valid_jpeg: bytes
) -> None:
    grade_names = {
        0: "No DR",
        1: "Mild NPDR",
        2: "Moderate NPDR",
        3: "Severe NPDR",
        4: "Proliferative DR",
    }
    resp = client_with_model.post(
        ANALYZE_URL,
        files={"file": ("fundus.jpg", valid_jpeg, "image/jpeg")},
    )
    assert resp.status_code == 200
    pred = resp.json()["prediction"]
    assert pred["grade_name"] == grade_names[pred["grade"]]
