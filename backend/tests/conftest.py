"""Shared pytest fixtures for IRISaathi backend tests."""

from __future__ import annotations

import io
import os
from pathlib import Path
from typing import Generator
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw


# ---------------------------------------------------------------------------
# Minimal image helpers
# ---------------------------------------------------------------------------

def _make_valid_test_image(width: int = 512, height: int = 512) -> Image.Image:
    """A synthetic fundus-like image for testing the input gate."""
    img = Image.new("RGB", (width, height), color=(0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse((0, 0, width - 1, height - 1), fill=(175, 82, 34))
    draw.ellipse(
        (width * 0.19, height * 0.31, width * 0.39, height * 0.52),
        fill=(226, 160, 92),
    )
    draw.ellipse(
        (width * 0.56, height * 0.50, width * 0.70, height * 0.65),
        fill=(82, 35, 20),
    )
    vessel_color = (106, 32, 23)
    vessel_width = max(2, min(width, height) // 150)
    draw.line((width * 0.29, height * 0.42, width * 0.60, height * 0.19), fill=vessel_color, width=vessel_width)
    draw.line((width * 0.30, height * 0.43, width * 0.72, height * 0.35), fill=vessel_color, width=vessel_width)
    draw.line((width * 0.30, height * 0.43, width * 0.52, height * 0.78), fill=vessel_color, width=vessel_width)
    return img


def _make_jpeg_bytes(width: int = 512, height: int = 512) -> bytes:
    img = _make_valid_test_image(width, height)
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    buf.seek(0)
    return buf.read()


def _make_png_bytes(width: int = 512, height: int = 512) -> bytes:
    img = _make_valid_test_image(width, height)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf.read()


def _make_blank_jpeg_bytes(width: int = 512, height: int = 512) -> bytes:
    """Nearly blank (very low contrast) image to trigger the quality gate."""
    img = Image.new("RGB", (width, height), color=(10, 10, 10))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    buf.seek(0)
    return buf.read()


def _make_tiny_jpeg_bytes() -> bytes:
    """Below minimum resolution (100×100) to trigger the quality gate."""
    img = Image.new("RGB", (100, 100), color=(100, 80, 60))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    buf.seek(0)
    return buf.read()


# ---------------------------------------------------------------------------
# Fake model predict return
# ---------------------------------------------------------------------------

FAKE_PREDICTION = {
    "model_identifier": "IRISaathi-EfficientNet-B0-APTOS-v1",
    "grade": 2,
    "grade_name": "Moderate NPDR",
    "confidence_percent": 75.5,
    "probabilities_percent": {
        "grade0": 5.0,
        "grade1": 10.0,
        "grade2": 75.5,
        "grade3": 7.0,
        "grade4": 2.5,
    },
    "processing_time_ms": 42.0,
}


def _fake_explainability(status: str = "failed", target_class: int = 2) -> dict:
    return {
        "status": status,
        "requested": status != "not_requested",
        "available": status == "available",
        "method": "Grad-CAM" if status != "not_requested" else None,
        "target_class": target_class if status != "not_requested" else None,
        "target_class_name": "Moderate NPDR" if status != "not_requested" else None,
        "target_layer": "features.8.0" if status == "available" else None,
        "model_identifier": "IRISaathi-EfficientNet-B0-APTOS-v1",
        "heatmap_image": "data:image/png;base64,dGVzdA==" if status == "available" else None,
        "overlay_image": "data:image/png;base64,dGVzdA==" if status == "available" else None,
        "message": "Grad-CAM generation failed for this inference." if status == "failed" else None,
    }


# ---------------------------------------------------------------------------
# App client fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def client_no_model() -> Generator[TestClient, None, None]:
    """App client where the model is NOT loaded (simulates missing checkpoint)."""
    # Reset settings cache so env changes take effect
    from app.core.config import get_settings
    get_settings.cache_clear()

    from app.main import app
    from app.api import health as health_module
    from app.services import screening_service as screening_module
    from app import main as main_module
    from app.services import model_service as ms_module

    # Patch model_service so it reports not loaded
    mock_service = MagicMock()
    mock_service.is_loaded = False
    mock_service.identifier = None
    mock_service.status.return_value = {
        "loaded": False,
        "model_identifier": None,
        "device": None,
        "error": "Model checkpoint not found.",
        "checkpoint_meta": {},
    }
    from app.services.model_service import ModelUnavailableError
    mock_service.predict.side_effect = ModelUnavailableError("Model not loaded.")
    mock_service.predict_with_explainability.side_effect = ModelUnavailableError("Model not loaded.")
    mock_service.generate_explanation.side_effect = ModelUnavailableError("Model not loaded.")
    mock_service.load.return_value = None

    with (
        patch.object(ms_module, "model_service", mock_service),
        patch.object(main_module, "model_service", mock_service),
        patch.object(health_module, "model_service", mock_service),
        patch.object(screening_module, "model_service", mock_service),
    ):
        with TestClient(app, raise_server_exceptions=True) as c:
            yield c


@pytest.fixture
def client_with_model() -> Generator[TestClient, None, None]:
    """App client where the model IS loaded and returns a fake prediction."""
    from app.core.config import get_settings
    get_settings.cache_clear()

    from app.main import app
    from app.api import health as health_module
    from app.services import screening_service as screening_module
    from app import main as main_module
    from app.services import model_service as ms_module

    mock_service = MagicMock()
    mock_service.is_loaded = True
    mock_service.identifier = "IRISaathi-EfficientNet-B0-APTOS-v1"
    mock_service.status.return_value = {
        "loaded": True,
        "model_identifier": "IRISaathi-EfficientNet-B0-APTOS-v1",
        "device": "cpu",
        "error": None,
        "checkpoint_meta": {
            "architecture": "efficientnet_b0",
            "num_classes": 5,
            "image_size": 224,
            "best_val_macro_f1": 0.6831,
            "epoch": 17,
        },
    }
    def fake_predict_with_explainability(image, *, generate_explainability=True):
        status = "failed" if generate_explainability else "not_requested"
        return {
            **FAKE_PREDICTION,
            "explainability": _fake_explainability(status),
        }

    mock_service.predict.return_value = FAKE_PREDICTION
    mock_service.predict_with_explainability.side_effect = fake_predict_with_explainability
    mock_service.generate_explanation.return_value = _fake_explainability("available", 3)
    mock_service.load.return_value = None

    with (
        patch.object(ms_module, "model_service", mock_service),
        patch.object(main_module, "model_service", mock_service),
        patch.object(health_module, "model_service", mock_service),
        patch.object(screening_module, "model_service", mock_service),
    ):
        with TestClient(app, raise_server_exceptions=True) as c:
            yield c


# ---------------------------------------------------------------------------
# Convenience byte fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def valid_jpeg() -> bytes:
    return _make_jpeg_bytes()


@pytest.fixture
def valid_png() -> bytes:
    return _make_png_bytes()


@pytest.fixture
def blank_jpeg() -> bytes:
    return _make_blank_jpeg_bytes()


@pytest.fixture
def tiny_jpeg() -> bytes:
    return _make_tiny_jpeg_bytes()


@pytest.fixture
def corrupt_bytes() -> bytes:
    return b"THIS IS NOT AN IMAGE AT ALL \x00\x01\x02"
