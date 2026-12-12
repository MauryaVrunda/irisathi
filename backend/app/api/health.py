"""Health and readiness route."""

from fastapi import APIRouter

from app.services.model_service import model_service


router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
def health() -> dict[str, object]:
    model = model_service.status()
    return {
        "status": "ok",
        "service": "irisathi-api",
        "model_ready": model["loaded"],
        "model": model,
    }
