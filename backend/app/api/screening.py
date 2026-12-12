"""Retinal image screening route."""

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status

from app.schemas.screening import (
    ImageAssessmentResponse,
    ImageExplainabilityResponse,
    QualityFailureResponse,
    QualityGateFailure,
    ScreeningResponse,
)
from app.services.image_service import UploadTooLargeError, UnsupportedUploadError
from app.services.model_service import ModelUnavailableError
from app.services.screening_service import (
    analyze_screening,
    assess_screening_image,
    explain_screening_image,
)
from app.utils.image_utils import ImageDecodeError


router = APIRouter(prefix="/api/screenings", tags=["screenings"])


@router.post(
    "/assess",
    response_model=ImageAssessmentResponse,
    responses={
        413: {"description": "Upload too large"},
        415: {"description": "Unsupported image format"},
        400: {"description": "Corrupt or unreadable image"},
    },
)
async def assess_image(file: UploadFile = File(...)) -> ImageAssessmentResponse:
    """Return the backend's authoritative eligibility result without inference."""
    try:
        _, _, assessment = await assess_screening_image(file)
        return assessment
    except UploadTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except UnsupportedUploadError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc
    except ImageDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post(
    "/analyze",
    response_model=ScreeningResponse,
    responses={
        422: {"model": QualityFailureResponse, "description": "Image failed quality gate"},
        503: {"description": "Model not ready"},
        413: {"description": "Upload too large"},
        415: {"description": "Unsupported image format"},
        400: {"description": "Corrupt or unreadable image"},
    },
)
async def analyze_image(
    file: UploadFile = File(...),
    generate_explainability: bool = Form(True),
) -> ScreeningResponse:
    try:
        return await analyze_screening(
            file,
            generate_explainability=generate_explainability,
        )
    except QualityGateFailure as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "status": "quality_failure",
                "reason": str(exc),
                "quality": exc.quality.model_dump() if exc.quality is not None else None,
            },
        ) from exc
    except UploadTooLargeError as exc:
        raise HTTPException(
            status_code=413,
            detail=str(exc),
        ) from exc
    except UnsupportedUploadError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc
    except ImageDecodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except ModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "The trained screening model is not ready. "
                "Ensure the checkpoint is installed and the API was restarted."
            ),
        ) from exc


@router.post(
    "/explain",
    response_model=ImageExplainabilityResponse,
    responses={
        422: {"model": QualityFailureResponse, "description": "Image failed quality gate"},
        503: {"description": "Model not ready"},
        413: {"description": "Upload too large"},
        415: {"description": "Unsupported image format"},
        400: {"description": "Corrupt or unreadable image"},
    },
)
async def explain_image(
    file: UploadFile = File(...),
    target_class: int = Form(..., ge=0, le=4),
) -> ImageExplainabilityResponse:
    """Generate Grad-CAM for a requested class using the loaded checkpoint."""
    try:
        return await explain_screening_image(file, target_class)
    except QualityGateFailure as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "status": "quality_failure",
                "reason": str(exc),
                "quality": exc.quality.model_dump() if exc.quality is not None else None,
            },
        ) from exc
    except UploadTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except UnsupportedUploadError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc
    except ImageDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except ModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The trained screening model is not ready.",
        ) from exc
