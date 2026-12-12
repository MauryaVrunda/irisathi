"""Orchestrates upload validation, eligibility assessment, and model inference."""

from fastapi import UploadFile
from starlette.concurrency import run_in_threadpool

from app.schemas.screening import (
    ImageAssessmentResponse,
    ImageExplainabilityResponse,
    QualityGateFailure,
    ScreeningResponse,
    TechnicalImageAssessment,
)
from app.services.image_service import LoadedImage, load_uploaded_image
from app.services.model_service import model_service
from app.services.quality_service import assess_technical_image


async def assess_screening_image(
    upload: UploadFile,
) -> tuple[LoadedImage, TechnicalImageAssessment, ImageAssessmentResponse]:
    """Load an image and return the authoritative backend eligibility result."""
    loaded = await load_uploaded_image(upload)
    quality = assess_technical_image(loaded.image, loaded.image_format)
    failed_checks = [check for check in quality.checks if not check.passed]
    assessment = ImageAssessmentResponse(
        eligible=bool(quality.checks) and not failed_checks,
        quality=quality,
        reason="; ".join(check.detail for check in failed_checks) if failed_checks else None,
    )
    return loaded, quality, assessment


async def analyze_screening(
    upload: UploadFile,
    *,
    generate_explainability: bool = True,
) -> ScreeningResponse:
    loaded, quality, assessment = await assess_screening_image(upload)

    # The model is never invoked unless the backend confirms every mandatory check.
    if not assessment.eligible:
        raise QualityGateFailure(
            "Image did not pass technical quality checks: "
            f"{assessment.reason or 'No eligibility checks were available.'}",
            quality=quality,
        )

    prediction = await run_in_threadpool(
        model_service.predict_with_explainability,
        loaded.image,
        generate_explainability=generate_explainability,
    )
    explainability = prediction.get("explainability")

    return ScreeningResponse(
        model_identifier=prediction["model_identifier"],
        prediction={
            "grade": prediction["grade"],
            "grade_name": prediction["grade_name"],
            "confidence_percent": prediction["confidence_percent"],
            "probabilities_percent": prediction["probabilities_percent"],
        },
        processing_time_ms=prediction["processing_time_ms"],
        quality=quality,
        explainability=explainability,
        gradcam_image=(
            explainability.get("heatmap_image")
            if isinstance(explainability, dict)
            else None
        ),
    )


async def explain_screening_image(
    upload: UploadFile,
    target_class: int,
) -> ImageExplainabilityResponse:
    """Generate a selected-class explanation after rechecking image eligibility."""
    loaded, _, assessment = await assess_screening_image(upload)
    if not assessment.eligible:
        raise QualityGateFailure(
            "Image did not pass technical quality checks: "
            f"{assessment.reason or 'No eligibility checks were available.'}",
            quality=assessment.quality,
        )

    explainability = await run_in_threadpool(
        model_service.generate_explanation,
        loaded.image,
        target_class,
    )
    return ImageExplainabilityResponse(
        model_identifier=model_service.identifier or "",
        explainability=explainability,
    )
