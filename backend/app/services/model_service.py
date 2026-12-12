"""EfficientNet-B0 state-dict inference adapter for the five-grade DR classifier.

Replaces the original TorchScript loader with a proper state-dict loader that
reconstructs the EfficientNet-B0 architecture from torchvision, adapts the
classifier head, and loads the APTOS training checkpoint.
"""

from __future__ import annotations

import json
import logging
import base64
from io import BytesIO
from threading import RLock
from time import perf_counter
from typing import Any

import numpy as np
from PIL import Image

from app.core.config import get_settings


logger = logging.getLogger(__name__)

GRADE_NAMES = ["No DR", "Mild NPDR", "Moderate NPDR", "Severe NPDR", "Proliferative DR"]
NUM_CLASSES = 5
INPUT_SIZE = 224
NORM_MEAN = [0.485, 0.456, 0.406]
NORM_STD = [0.229, 0.224, 0.225]
# Verified from master prompt: classifier weight shape (5, 1280), bias shape (5,)
EXPECTED_CLASSIFIER_IN_FEATURES = 1280


class ModelUnavailableError(RuntimeError):
    """Raised when the trained model is not installed or cannot be loaded."""


def _encode_image(image: Image.Image) -> str:
    buffer = BytesIO()
    image.save(buffer, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


class ModelService:
    """Thread-safe singleton that loads the EfficientNet-B0 checkpoint once
    at application startup and exposes a predict() method for inference.
    """

    def __init__(self) -> None:
        settings = get_settings()
        self._model_path = settings.backend_path(settings.model_path)
        self._metadata_path = self._model_path.with_name("metadata.json")
        self._device_setting = settings.model_device
        self._lock = RLock()
        self._torch: Any | None = None
        self._model: Any | None = None
        self._device: Any | None = None
        self._model_identifier: str | None = None
        self._normalization_mean = NORM_MEAN
        self._normalization_std = NORM_STD
        self._checkpoint_meta: dict[str, Any] = {}
        self._error: str | None = None

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def identifier(self) -> str | None:
        return self._model_identifier

    def status(self) -> dict[str, Any]:
        return {
            "loaded": self.is_loaded,
            "model_identifier": self.identifier,
            "device": str(self._device) if self._device is not None else None,
            "error": self._error,
            "checkpoint_meta": {
                k: v
                for k, v in self._checkpoint_meta.items()
                if k
                in {
                    "architecture",
                    "num_classes",
                    "image_size",
                    "best_val_macro_f1",
                    "epoch",
                }
            },
        }

    def load(self) -> None:
        """Load once during application startup; a missing artifact is non-fatal."""
        with self._lock:
            if self.is_loaded:
                return
            if not self._model_path.is_file():
                self._error = (
                    f"Model checkpoint not found at '{self._model_path}'. "
                    "Copy aptos_efficientnet_b0_best.pth to "
                    "backend/models/dr_classifier/ and restart."
                )
                logger.info("DR model unavailable: %s", self._error)
                return
            if not self._metadata_path.is_file():
                self._error = (
                    f"Model metadata not found at '{self._metadata_path}'. "
                    "Keep metadata.json beside the checkpoint."
                )
                logger.info("DR model unavailable: %s", self._error)
                return

            try:
                model_metadata = json.loads(self._metadata_path.read_text(encoding="utf-8"))
                if not isinstance(model_metadata, dict):
                    raise RuntimeError("Model metadata must be a JSON object.")

                expected_classes = {name: index for index, name in enumerate(GRADE_NAMES)}
                if model_metadata.get("architecture") != "efficientnet_b0":
                    raise RuntimeError("metadata.json must declare architecture efficientnet_b0.")
                if model_metadata.get("checkpoint_format") != "state_dict":
                    raise RuntimeError("metadata.json must declare checkpoint_format state_dict.")
                if int(model_metadata.get("num_classes", -1)) != NUM_CLASSES:
                    raise RuntimeError(f"metadata.json must declare exactly {NUM_CLASSES} classes.")
                if model_metadata.get("class_to_index") != expected_classes:
                    raise RuntimeError("metadata.json class_to_index does not match the required grade order.")
                if model_metadata.get("color_order", "RGB") != "RGB":
                    raise RuntimeError("Only RGB model inputs are supported.")
                if model_metadata.get("interpolation", "bilinear") != "bilinear":
                    raise RuntimeError("Only bilinear model input resizing is supported.")

                image_size = model_metadata.get("image_size", INPUT_SIZE)
                if isinstance(image_size, (list, tuple)):
                    if len(image_size) != 2 or image_size[0] != image_size[1]:
                        raise RuntimeError("Only square model input sizes are supported.")
                    image_size = image_size[0]
                if int(image_size) != INPUT_SIZE:
                    raise RuntimeError(f"This model adapter requires image_size={INPUT_SIZE}.")

                mean = model_metadata.get("normalization_mean", NORM_MEAN)
                std = model_metadata.get("normalization_std", NORM_STD)
                if (not isinstance(mean, list) or len(mean) != 3 or
                        not isinstance(std, list) or len(std) != 3 or
                        any(not isinstance(value, (int, float)) for value in mean + std) or
                        not np.isfinite(mean + std).all() or any(value <= 0 for value in std)):
                    raise RuntimeError("Metadata normalization_mean/std must be three numeric values; std must be positive.")
                self._normalization_mean = [float(value) for value in mean]
                self._normalization_std = [float(value) for value in std]

                import torch
                import torch.nn as nn
                from torchvision.models import efficientnet_b0

                # --- Device selection ---
                if self._device_setting == "cuda":
                    if not torch.cuda.is_available():
                        raise RuntimeError("MODEL_DEVICE=cuda set but CUDA is unavailable.")
                    device = torch.device("cuda")
                elif self._device_setting == "auto" and torch.cuda.is_available():
                    device = torch.device("cuda")
                else:
                    device = torch.device("cpu")

                # --- Load checkpoint safely (weights_only guards against arbitrary pickle) ---
                try:
                    checkpoint = torch.load(
                        str(self._model_path),
                        map_location=device,
                        weights_only=True,
                    )
                except TypeError:
                    # weights_only not supported in older PyTorch versions
                    checkpoint = torch.load(str(self._model_path), map_location=device)

                # --- Verify checkpoint structure ---
                if not isinstance(checkpoint, dict):
                    raise RuntimeError(
                        "Unexpected checkpoint format: expected a dict, "
                        f"got {type(checkpoint).__name__}."
                    )

                if "model_state_dict" not in checkpoint:
                    # Some checkpoints save the state dict at top level
                    if any(k.startswith("features.") for k in checkpoint):
                        state_dict = checkpoint
                    else:
                        raise RuntimeError(
                            "Checkpoint does not contain 'model_state_dict'. "
                            "Available keys: " + ", ".join(list(checkpoint.keys())[:10])
                        )
                else:
                    state_dict = checkpoint["model_state_dict"]

                # Collect metadata from checkpoint for status reporting
                meta: dict[str, Any] = {}
                for field in ("architecture", "num_classes", "image_size",
                               "best_val_macro_f1", "epoch", "mean", "std"):
                    if field in checkpoint:
                        meta[field] = checkpoint[field]
                self._checkpoint_meta = meta

                # --- Architecture verification ---
                arch = meta.get("architecture", "efficientnet_b0")
                if arch not in ("efficientnet_b0", "EfficientNet-B0", "efficientnet_b0_best"):
                    raise RuntimeError(
                        f"Checkpoint architecture '{arch}' does not match EfficientNet-B0."
                    )

                num_classes = int(meta.get("num_classes", NUM_CLASSES))
                if num_classes != NUM_CLASSES:
                    raise RuntimeError(
                        f"Checkpoint reports {num_classes} classes; "
                        f"IRISaathi requires exactly {NUM_CLASSES}."
                    )

                checkpoint_image_size = meta.get("image_size", INPUT_SIZE)
                if isinstance(checkpoint_image_size, (list, tuple)):
                    checkpoint_image_size = checkpoint_image_size[0]
                if int(checkpoint_image_size) != int(image_size):
                    raise RuntimeError("Checkpoint image_size does not match metadata.json.")
                for checkpoint_field, metadata_field in (
                    ("mean", "normalization_mean"),
                    ("std", "normalization_std"),
                ):
                    checkpoint_values = meta.get(checkpoint_field)
                    metadata_values = model_metadata.get(metadata_field)
                    if checkpoint_values is not None and metadata_values is not None:
                        if not np.allclose(checkpoint_values, metadata_values, rtol=0, atol=1e-6):
                            raise RuntimeError(
                                f"Checkpoint {checkpoint_field} does not match metadata.json {metadata_field}."
                            )

                img_size = meta.get("image_size", INPUT_SIZE)
                if isinstance(img_size, (list, tuple)):
                    img_size = img_size[0]
                if int(img_size) != INPUT_SIZE:
                    logger.warning(
                        "Checkpoint image_size=%s; using %d for inference.", img_size, INPUT_SIZE
                    )

                # --- Reconstruct EfficientNet-B0 with 5-class head ---
                model = efficientnet_b0(weights=None)
                # EfficientNet-B0 default classifier: Linear(1280 -> 1000)
                in_features = model.classifier[1].in_features
                if in_features != EXPECTED_CLASSIFIER_IN_FEATURES:
                    raise RuntimeError(
                        f"EfficientNet-B0 in_features={in_features}, "
                        f"expected {EXPECTED_CLASSIFIER_IN_FEATURES}."
                    )
                model.classifier[1] = nn.Linear(in_features, NUM_CLASSES)

                # --- Load state dict with strict matching ---
                missing, unexpected = model.load_state_dict(state_dict, strict=True)
                if missing:
                    raise RuntimeError(f"Missing keys in state dict: {missing[:5]}")
                if unexpected:
                    raise RuntimeError(f"Unexpected keys in state dict: {unexpected[:5]}")

                # --- Verify classifier weight shape ---
                clf_weight = dict(model.named_parameters()).get("classifier.1.weight")
                if clf_weight is not None:
                    if clf_weight.shape != (NUM_CLASSES, EXPECTED_CLASSIFIER_IN_FEATURES):
                        raise RuntimeError(
                            f"Classifier weight shape {tuple(clf_weight.shape)} "
                            f"does not match expected ({NUM_CLASSES}, "
                            f"{EXPECTED_CLASSIFIER_IN_FEATURES})."
                        )

                model = model.to(device)
                model.eval()

                self._torch = torch
                self._model = model
                self._device = device
                self._model_identifier = model_metadata.get(
                    "model_identifier", "IRISaathi-EfficientNet-B0"
                )
                self._error = None

                f1 = meta.get("best_val_macro_f1", "unknown")
                epoch = meta.get("epoch", "unknown")
                logger.info(
                    "Loaded EfficientNet-B0 checkpoint on %s "
                    "(epoch=%s, best_val_macro_f1=%s)",
                    device,
                    epoch,
                    f1,
                )

            except (OSError, RuntimeError, KeyError, ValueError, TypeError, ImportError) as exc:
                self._error = f"Model could not be loaded: {exc}"
                logger.exception("Failed to load DR model: %s", exc)

    # ------------------------------------------------------------------
    # Inference
    # ------------------------------------------------------------------

    def predict(self, image: Image.Image) -> dict[str, Any]:
        """Run classification without requesting explainability."""
        return self._predict(image, generate_explainability=False)

    def predict_with_explainability(
        self,
        image: Image.Image,
        *,
        generate_explainability: bool = True,
    ) -> dict[str, Any]:
        """Classify and, when requested, explain that result with the same model and tensor."""
        return self._predict(image, generate_explainability=generate_explainability)

    def generate_explanation(self, image: Image.Image, target_class: int) -> dict[str, Any]:
        """Generate a selected-class map from this checkpoint without changing a prediction."""
        with self._lock:
            self._ensure_loaded()
            input_tensor = self._preprocess(image)
            return self._generate_explainability(
                input_tensor,
                image,
                target_class,
            )

    def _predict(
        self,
        image: Image.Image,
        *,
        generate_explainability: bool,
    ) -> dict[str, Any]:
        """Run prediction and optional Grad-CAM while serializing shared model access."""
        with self._lock:
            self._ensure_loaded()
            assert self._torch is not None
            assert self._model is not None
            torch = self._torch
            started = perf_counter()

            # This single preprocessed tensor is passed to both the original
            # classification forward and the gradient-enabled Grad-CAM forward.
            input_tensor = self._preprocess(image)
            with torch.inference_mode():
                logits = self._model(input_tensor)  # shape [1, 5]

            if not torch.is_tensor(logits):
                raise ModelUnavailableError("Model did not return a tensor.")
            if logits.ndim != 2 or logits.shape[0] != 1 or logits.shape[1] != NUM_CLASSES:
                raise ModelUnavailableError(
                    f"Expected output shape [1, {NUM_CLASSES}], got {list(logits.shape)}."
                )
            if not torch.isfinite(logits).all():
                raise ModelUnavailableError("Model returned non-finite logit values.")

            probs = torch.softmax(logits[0].float(), dim=0).cpu().numpy()
            if not np.isfinite(probs).all():
                raise ModelUnavailableError("Probability computation yielded non-finite values.")
            if not (0.0 <= probs.min() and probs.max() <= 1.0):
                raise ModelUnavailableError("Probabilities are out of [0, 1] range.")
            prob_sum = float(probs.sum())
            if not (0.99 <= prob_sum <= 1.01):
                raise ModelUnavailableError(
                    f"Probabilities do not sum to 1 (got {prob_sum:.4f})."
                )

            grade = int(np.argmax(probs))
            confidence_pct = round(float(probs[grade]) * 100.0, 2)
            probs_pct = {f"grade{i}": round(float(p) * 100.0, 2) for i, p in enumerate(probs)}
            processing_ms = round((perf_counter() - started) * 1000.0, 1)

            result = {
                "model_identifier": self._model_identifier,
                "grade": grade,
                "grade_name": GRADE_NAMES[grade],
                "confidence_percent": confidence_pct,
                "probabilities_percent": probs_pct,
                "processing_time_ms": processing_ms,
            }
            result["explainability"] = (
                self._generate_explainability(input_tensor, image, grade)
                if generate_explainability
                else self._explainability_status("not_requested", None, None)
            )
            return result

    def _ensure_loaded(self) -> None:
        if not self.is_loaded:
            raise ModelUnavailableError(self._error or "Model is unavailable.")

    def _generate_explainability(
        self,
        input_tensor: Any,
        image: Image.Image,
        target_class: int,
    ) -> dict[str, Any]:
        from app.services.gradcam_service import (
            GradCamUnavailableError,
            generate_gradcam,
        )

        try:
            assert self._model is not None
            generated = generate_gradcam(
                self._model,
                input_tensor,
                image,
                target_class,
            )
            return {
                "status": "available",
                "requested": True,
                "available": True,
                "method": generated.method,
                "target_class": generated.target_class,
                "target_class_name": GRADE_NAMES[generated.target_class],
                "target_layer": generated.target_layer,
                "model_identifier": self._model_identifier,
                "heatmap_image": _encode_image(generated.heatmap),
                "overlay_image": _encode_image(generated.overlay),
                "message": None,
            }
        except GradCamUnavailableError as exc:
            logger.info("Grad-CAM unavailable for this image: %s", exc)
            return self._explainability_status(
                "unavailable",
                target_class,
                "Grad-CAM could not produce an aligned heatmap for this image.",
            )
        except Exception:
            logger.exception("Grad-CAM generation failed; keeping model prediction available.")
            return self._explainability_status(
                "failed",
                target_class,
                "Grad-CAM generation failed for this inference. The model prediction is still available.",
            )

    def _explainability_status(
        self,
        status: str,
        target_class: int | None,
        message: str | None,
    ) -> dict[str, Any]:
        return {
            "status": status,
            "requested": status != "not_requested",
            "available": False,
            "method": "Grad-CAM" if status != "not_requested" else None,
            "target_class": target_class,
            "target_class_name": GRADE_NAMES[target_class] if target_class is not None else None,
            "target_layer": None,
            "model_identifier": self._model_identifier,
            "heatmap_image": None,
            "overlay_image": None,
            "message": message,
        }

    # ------------------------------------------------------------------
    # Preprocessing
    # ------------------------------------------------------------------

    def _preprocess(self, image: Image.Image) -> Any:
        """Preprocess to match the APTOS training pipeline exactly."""
        torch = self._torch
        assert torch is not None

        # 1. Convert to RGB
        image = image.convert("RGB")

        # 2. Resize to 224×224 using bilinear interpolation (matches training)
        image = image.resize((INPUT_SIZE, INPUT_SIZE), Image.Resampling.BILINEAR)

        # 3. Convert to float32 numpy array [0, 1]
        arr = np.array(image, dtype=np.float32) / 255.0  # (224, 224, 3)

        # 4. Normalize with ImageNet statistics
        mean = np.array(self._normalization_mean, dtype=np.float32)
        std = np.array(self._normalization_std, dtype=np.float32)
        arr = (arr - mean) / std  # (224, 224, 3)

        # 5. Convert to tensor: (H, W, C) → (C, H, W) → (1, C, H, W)
        tensor = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0)
        tensor = tensor.to(dtype=torch.float32, device=self._device)

        return tensor


model_service = ModelService()
