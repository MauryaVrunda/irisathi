"""Grad-CAM correctness and loaded-checkpoint integration tests."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from threading import RLock

import numpy as np
import pytest
import torch
from PIL import Image, ImageChops
from torch import nn

from app.services.gradcam_service import (
    GradCamUnavailableError,
    find_final_convolutional_layer,
    generate_gradcam,
)


class TinyClassifier(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(3, 4, kernel_size=3, padding=1),
            nn.ReLU(),
            nn.Conv2d(4, 6, kernel_size=3, padding=1),
            nn.ReLU(),
        )
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.classifier = nn.Linear(6, 5)

    def forward(self, inputs: torch.Tensor) -> torch.Tensor:
        features = self.features(inputs)
        return self.classifier(self.pool(features).flatten(1))


class SpatiallyFlatClassifier(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.features = nn.Sequential(nn.Conv2d(3, 3, kernel_size=1, bias=False))
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.classifier = nn.Linear(3, 5, bias=False)

    def forward(self, inputs: torch.Tensor) -> torch.Tensor:
        return self.classifier(self.pool(self.features(inputs)).flatten(1))


def _image() -> Image.Image:
    rng = np.random.default_rng(83)
    pixels = rng.integers(0, 255, size=(49, 73, 3), dtype=np.uint8)
    return Image.fromarray(pixels, mode="RGB")


def test_gradcam_uses_last_feature_convolution_and_requested_target() -> None:
    torch.manual_seed(17)
    model = TinyClassifier().eval()
    layer_name, layer = find_final_convolutional_layer(model)
    assert layer_name == "features.2"
    assert isinstance(layer, nn.Conv2d)

    original = _image()
    original_before = original.copy()
    input_tensor = torch.randn(1, 3, 64, 96)
    result = generate_gradcam(model, input_tensor, original, target_class=3)

    assert result.target_class == 3
    assert result.target_layer == "features.2"
    assert result.method == "Grad-CAM"
    assert result.heatmap.size == original.size
    assert result.overlay.size == original.size
    assert np.asarray(result.heatmap).std() > 0
    assert ImageChops.difference(result.overlay, original).getbbox() is not None
    expected_overlay = Image.blend(original.convert("RGB"), result.heatmap, alpha=0.42)
    assert ImageChops.difference(result.overlay, expected_overlay).getbbox() is None
    assert ImageChops.difference(original, original_before).getbbox() is None
    assert all(parameter.grad is None for parameter in model.parameters())
    assert sum(len(module._forward_hooks) for module in model.modules()) == 0


def test_gradcam_rejects_invalid_target_and_flat_heatmap() -> None:
    model = TinyClassifier().eval()
    original = _image()
    with pytest.raises(ValueError, match="between 0 and 4"):
        generate_gradcam(model, torch.randn(1, 3, 64, 96), original, target_class=5)

    flat_model = SpatiallyFlatClassifier().eval()
    uniform_input = torch.ones(1, 3, 32, 32)
    with pytest.raises(GradCamUnavailableError, match="usable heatmap"):
        generate_gradcam(flat_model, uniform_input, original, target_class=0)


def test_concurrent_inference_and_gradcam_do_not_leave_shared_hooks() -> None:
    from app.services.model_service import ModelService

    torch.manual_seed(21)
    service = ModelService.__new__(ModelService)
    service._lock = RLock()
    service._torch = torch
    service._model = TinyClassifier().eval()
    service._device = torch.device("cpu")
    service._model_identifier = "unit-test-model"
    service._normalization_mean = [0.485, 0.456, 0.406]
    service._normalization_std = [0.229, 0.224, 0.225]
    image = _image()

    with ThreadPoolExecutor(max_workers=2) as executor:
        inference_future = executor.submit(service.predict_with_explainability, image)
        selected_class_future = executor.submit(service.generate_explanation, image, 4)
    inference = inference_future.result()
    selected_class = selected_class_future.result()

    assert inference["explainability"]["status"] == "available"
    assert inference["explainability"]["target_class"] == inference["grade"]
    assert selected_class["status"] == "available"
    assert selected_class["target_class"] == 4
    assert sum(len(module._forward_hooks) for module in service._model.modules()) == 0


def test_gradcam_unavailable_does_not_remove_prediction() -> None:
    from app.services.model_service import ModelService

    service = ModelService.__new__(ModelService)
    service._lock = RLock()
    service._torch = torch
    service._model = SpatiallyFlatClassifier().eval()
    service._device = torch.device("cpu")
    service._model_identifier = "unit-test-model"
    service._normalization_mean = [0.0, 0.0, 0.0]
    service._normalization_std = [1.0, 1.0, 1.0]
    image = Image.new("RGB", (48, 48), color=(80, 80, 80))

    result = service.predict_with_explainability(image)

    assert 0 <= result["grade"] <= 4
    assert len(result["probabilities_percent"]) == 5
    assert result["explainability"]["status"] == "unavailable"
    assert result["explainability"]["heatmap_image"] is None


def test_actual_checkpoint_gradcam_keeps_the_existing_prediction_unchanged() -> None:
    from app.services.model_service import ModelService

    backend_root = Path(__file__).resolve().parents[1]
    checkpoint = backend_root / "models/dr_classifier/aptos_efficientnet_b0_best.pth"
    metadata = checkpoint.with_name("metadata.json")
    if not checkpoint.is_file() or not metadata.is_file():
        pytest.skip("The trained EfficientNet-B0 checkpoint is not included in this checkout.")

    service = ModelService()
    service.load()
    assert service.is_loaded, service.status()["error"]
    assert service.identifier == "IRISaathi-EfficientNet-B0-APTOS-v1"

    image_path = backend_root.parent / "src/assets/images/retina_normal_1790485949561.jpg"
    image = Image.open(image_path).convert("RGB")
    baseline = service.predict(image)
    explained = service.predict_with_explainability(image)
    preserved_fields = (
        "model_identifier",
        "grade",
        "grade_name",
        "confidence_percent",
        "probabilities_percent",
    )
    assert all(baseline[field] == explained[field] for field in preserved_fields)

    explanation = explained["explainability"]
    assert explanation["status"] == "available", explanation["message"]
    assert explanation["method"] == "Grad-CAM"
    assert explanation["target_class"] == baseline["grade"]
    assert explanation["target_layer"] == "features.8.0"
    assert explanation["model_identifier"] == baseline["model_identifier"]

    decoded = base64.b64decode(explanation["heatmap_image"].split(",", 1)[1])
    decoded_overlay = base64.b64decode(explanation["overlay_image"].split(",", 1)[1])
    with Image.open(BytesIO(decoded)) as heatmap, Image.open(BytesIO(decoded_overlay)) as overlay:
        assert heatmap.size == image.size
        assert overlay.size == image.size

    selected_target = service.generate_explanation(image, target_class=4)
    assert selected_target["status"] == "available"
    assert selected_target["target_class"] == 4
    assert selected_target["target_class_name"] == "Proliferative DR"
