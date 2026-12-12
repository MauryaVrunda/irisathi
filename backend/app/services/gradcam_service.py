"""Gradient-based class activation maps for the loaded EfficientNet model."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image


METHOD_NAME = "Grad-CAM"
MAX_OUTPUT_PIXELS = 12_000_000


class GradCamUnavailableError(RuntimeError):
    """Raised when a trustworthy Grad-CAM cannot be produced for this input."""


@dataclass(frozen=True)
class GradCamResult:
    heatmap: Image.Image
    overlay: Image.Image
    target_class: int
    target_layer: str
    method: str = METHOD_NAME


def find_final_convolutional_layer(model: object) -> tuple[str, object]:
    """Return the last Conv2d under EfficientNet's convolutional feature stack."""
    import torch.nn as nn

    features = getattr(model, "features", None)
    if features is None:
        raise GradCamUnavailableError("The loaded model has no convolutional feature stack.")

    candidates = [
        (name, module)
        for name, module in model.named_modules()
        if name.startswith("features.") and isinstance(module, nn.Conv2d)
    ]
    if not candidates:
        raise GradCamUnavailableError("No convolutional feature layer is available for Grad-CAM.")

    return candidates[-1]


def generate_gradcam(
    model: object,
    input_tensor: object,
    original_image: Image.Image,
    target_class: int,
) -> GradCamResult:
    """Generate standard Grad-CAM from the supplied model and preprocessed input tensor.

    The caller must serialize access to a shared model instance. The function uses a
    per-call forward hook and ``autograd.grad`` so model parameter ``.grad`` buffers
    are not accumulated.
    """
    import torch

    if target_class < 0 or target_class > 4:
        raise ValueError("Target class must be between 0 and 4.")
    if input_tensor.ndim != 4 or input_tensor.shape[0] != 1:
        raise GradCamUnavailableError("Grad-CAM expects one preprocessed image tensor.")
    if original_image.width * original_image.height > MAX_OUTPUT_PIXELS:
        raise GradCamUnavailableError("The image is too large for safe full-resolution Grad-CAM output.")

    layer_name, layer = find_final_convolutional_layer(model)
    captured: list[torch.Tensor] = []

    def capture_activation(_module: object, _inputs: tuple[object, ...], output: object) -> None:
        if not torch.is_tensor(output) or output.ndim != 4:
            raise GradCamUnavailableError("The selected feature layer returned an unsupported activation.")
        captured.append(output)

    hook = layer.register_forward_hook(capture_activation)
    try:
        model.eval()
        with torch.enable_grad():
            logits = model(input_tensor)
            if not torch.is_tensor(logits) or logits.ndim != 2 or logits.shape != (1, 5):
                raise GradCamUnavailableError("The loaded model did not return five class scores.")
            if not captured:
                raise GradCamUnavailableError("The selected feature layer did not produce activations.")

            activation = captured[-1]
            if not activation.requires_grad:
                raise GradCamUnavailableError("Gradients are unavailable for the selected feature layer.")
            score = logits[0, target_class]
            gradients = torch.autograd.grad(
                outputs=score,
                inputs=activation,
                retain_graph=False,
                create_graph=False,
                allow_unused=False,
            )[0]

            channel_weights = gradients.mean(dim=(2, 3), keepdim=True)
            cam = torch.relu((channel_weights * activation).sum(dim=1))[0]

        cam_array = cam.detach().to(dtype=torch.float32, device="cpu").numpy()
        if not np.isfinite(cam_array).all():
            raise GradCamUnavailableError("Grad-CAM produced non-finite values.")
        minimum = float(cam_array.min())
        maximum = float(cam_array.max())
        if maximum - minimum <= 1e-12:
            raise GradCamUnavailableError("The target activation did not produce a usable heatmap.")

        normalized = np.clip((cam_array - minimum) / (maximum - minimum), 0.0, 1.0)
        small_heatmap = Image.fromarray(np.round(normalized * 255).astype(np.uint8), mode="L")
        full_size_map = small_heatmap.resize(
            original_image.size,
            resample=Image.Resampling.BILINEAR,
        )
        heatmap = _apply_jet_colormap(full_size_map)
        overlay = Image.blend(original_image.convert("RGB"), heatmap, alpha=0.42)

        if heatmap.size != original_image.size or overlay.size != original_image.size:
            raise GradCamUnavailableError("Grad-CAM output did not align with the original image.")

        return GradCamResult(
            heatmap=heatmap,
            overlay=overlay,
            target_class=target_class,
            target_layer=layer_name,
        )
    finally:
        hook.remove()
        captured.clear()


def _apply_jet_colormap(normalized_map: Image.Image) -> Image.Image:
    values = np.asarray(normalized_map, dtype=np.float32) / 255.0
    red = np.clip(1.5 - np.abs(4.0 * values - 3.0), 0.0, 1.0)
    green = np.clip(1.5 - np.abs(4.0 * values - 2.0), 0.0, 1.0)
    blue = np.clip(1.5 - np.abs(4.0 * values - 1.0), 0.0, 1.0)
    rgb = np.stack((red, green, blue), axis=-1)
    return Image.fromarray(np.round(rgb * 255).astype(np.uint8), mode="RGB")
