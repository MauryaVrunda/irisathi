"""Tests for model service loading logic (without actual checkpoint)."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock, patch
from typing import Any

import pytest


def test_model_service_missing_checkpoint() -> None:
    """ModelService.load() must set error and not mark as loaded when checkpoint is absent."""
    from app.services.model_service import ModelService

    svc = ModelService.__new__(ModelService)
    svc._model_path = Path("/nonexistent/checkpoint.pth")
    svc._device_setting = "cpu"
    svc._torch = None
    svc._model = None
    svc._device = None
    svc._model_identifier = None
    svc._checkpoint_meta = {}
    svc._error = None

    from threading import RLock
    svc._lock = RLock()

    svc.load()

    assert not svc.is_loaded
    assert svc._error is not None
    assert "not found" in svc._error.lower() or "checkpoint" in svc._error.lower()


def test_model_service_raises_unavailable_when_not_loaded() -> None:
    """predict() must raise ModelUnavailableError when model is not loaded."""
    from app.services.model_service import ModelService, ModelUnavailableError
    from PIL import Image

    svc = ModelService.__new__(ModelService)
    svc._model = None
    svc._torch = None
    svc._device = None
    svc._model_identifier = None
    svc._checkpoint_meta = {}
    svc._error = "Model not installed."

    from threading import RLock
    svc._lock = RLock()

    img = Image.new("RGB", (224, 224), color=(100, 80, 60))
    with pytest.raises(ModelUnavailableError):
        svc.predict(img)


def test_grade_names_are_five() -> None:
    from app.services.model_service import GRADE_NAMES, NUM_CLASSES
    assert len(GRADE_NAMES) == NUM_CLASSES == 5


def test_grade_names_correct_order() -> None:
    from app.services.model_service import GRADE_NAMES
    assert GRADE_NAMES[0] == "No DR"
    assert GRADE_NAMES[1] == "Mild NPDR"
    assert GRADE_NAMES[2] == "Moderate NPDR"
    assert GRADE_NAMES[3] == "Severe NPDR"
    assert GRADE_NAMES[4] == "Proliferative DR"


def test_model_service_status_not_loaded() -> None:
    from app.services.model_service import ModelService
    from threading import RLock

    svc = ModelService.__new__(ModelService)
    svc._model = None
    svc._torch = None
    svc._device = None
    svc._model_identifier = None
    svc._checkpoint_meta = {}
    svc._error = "Missing checkpoint."
    svc._lock = RLock()

    s = svc.status()
    assert s["loaded"] is False
    assert s["model_identifier"] is None
    assert s["error"] == "Missing checkpoint."
