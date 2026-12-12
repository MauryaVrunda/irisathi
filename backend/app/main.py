"""IRISaathi FastAPI application entry point."""

from contextlib import asynccontextmanager
import logging
from collections.abc import AsyncIterator

from fastapi import FastAPI

from app.api import health, patients, screening
from app.core.config import get_settings
from app.core.cors import configure_cors
from app.services.model_service import model_service


logging.basicConfig(level=logging.INFO)
settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    patients.initialize_patient_store()
    model_service.load()
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description=(
        "IRISaathi API — AI-assisted diabetic retinopathy screening prototype. "
        "Uses an EfficientNet-B0 model trained on the APTOS 2019 dataset for "
        "five-class DR grading. NOT for clinical use."
    ),
    lifespan=lifespan,
)
configure_cors(app)
app.include_router(health.router)
app.include_router(screening.router)
app.include_router(patients.router)


@app.get("/", tags=["health"])
def root() -> dict[str, str]:
    return {
        "service": "IRISaathi API",
        "health": "/api/health",
        "docs": "/docs",
        "screening": "POST /api/screenings/analyze",
    }
