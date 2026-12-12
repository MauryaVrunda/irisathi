"""Basic technical checks and a conservative fundus-field appearance gate.

The appearance gate rejects obvious non-fundus photos by checking for the dark
corners around the circular field of view common in the model's APTOS images.
It is a heuristic, not a validated retinal-image detector.
"""

import numpy as np
from PIL import Image

from app.schemas.screening import TechnicalCheck, TechnicalImageAssessment


MIN_IMAGE_SIDE = 256
FUNDUS_PROBE_SIZE = 256
FUNDUS_CORNER_FRACTION = 0.10
FUNDUS_DARK_PIXEL_THRESHOLD = 35
MIN_DARK_CORNER_RATIO = 0.60
MIN_DARK_CORNERS = 3


def assess_technical_image(image: Image.Image, image_format: str) -> TechnicalImageAssessment:
    width, height = image.size
    grayscale = np.asarray(image.convert("L"), dtype=np.float32)
    brightness = float(grayscale.mean())
    contrast = float(grayscale.std())

    fundus_like, fundus_detail = _assess_fundus_field(image)

    return TechnicalImageAssessment(
        width=width,
        height=height,
        format=image_format,
        checks=[
            TechnicalCheck(
                name="minimum_resolution",
                passed=width >= MIN_IMAGE_SIDE and height >= MIN_IMAGE_SIDE,
                detail=f"Image is {width} x {height}px; the basic minimum is {MIN_IMAGE_SIDE}px per side.",
            ),
            TechnicalCheck(
                name="not_nearly_blank",
                passed=contrast >= 3.0,
                detail=(
                    "The image has visible intensity variation."
                    if contrast >= 3.0
                    else "The image has very little intensity variation; check that it is not blank."
                ),
            ),
            TechnicalCheck(
                name="not_extremely_dark_or_bright",
                passed=5.0 <= brightness <= 250.0,
                detail=(
                    f"Average image brightness is {brightness:.1f}/255."
                    if 5.0 <= brightness <= 250.0
                    else f"Average image brightness ({brightness:.1f}/255) is at an extreme."
                ),
            ),
            TechnicalCheck(
                name="fundus_field_appearance",
                passed=fundus_like,
                detail=fundus_detail,
            ),
        ],
        note=(
            "Includes a conservative fundus-field appearance heuristic; this is not a "
            "validated retinal-image detector or clinical image-quality assessment."
        ),
    )


def _assess_fundus_field(image: Image.Image) -> tuple[bool, str]:
    """Reject photos without the dark-corner, circular-field pattern of fundus images.

    This intentionally errs toward rejection. It can reject valid fundus images
    with tight crops, and it cannot prove that an accepted image is retinal.
    """
    probe = image.convert("RGB").resize(
        (FUNDUS_PROBE_SIZE, FUNDUS_PROBE_SIZE), Image.Resampling.BILINEAR
    )
    gray = np.asarray(probe.convert("L"), dtype=np.uint8)
    patch = max(1, int(FUNDUS_PROBE_SIZE * FUNDUS_CORNER_FRACTION))
    corners = (
        gray[:patch, :patch],
        gray[:patch, -patch:],
        gray[-patch:, :patch],
        gray[-patch:, -patch:],
    )
    dark_ratios = [
        float(np.mean(corner < FUNDUS_DARK_PIXEL_THRESHOLD)) for corner in corners
    ]
    dark_corner_count = sum(ratio >= MIN_DARK_CORNER_RATIO for ratio in dark_ratios)
    is_fundus_like = (
        float(np.mean(dark_ratios)) >= MIN_DARK_CORNER_RATIO
        and dark_corner_count >= MIN_DARK_CORNERS
    )

    if is_fundus_like:
        return True, "The image has a dark-corner pattern consistent with a circular fundus field."
    return (
        False,
        "This image does not look like a retinal fundus photo. Upload the original image captured with a fundus camera.",
    )
