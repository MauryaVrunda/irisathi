"""Local prototype patient-record endpoints backed by SQLite."""

import json
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from app.core.config import get_settings


router = APIRouter(prefix="/api/patients", tags=["patients"])


class PatientInput(BaseModel):
    """Matches the patient fields currently used by the TypeScript frontend."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=3, max_length=80, pattern=r"^[A-Za-z0-9._-]+$")
    name: str = Field(min_length=1, max_length=120)
    age: int = Field(ge=1, le=120)
    gender: Literal["male", "female", "other"]
    mobile: str = Field(default="", max_length=32)
    village: str = Field(default="", max_length=120)
    district: str = Field(default="", max_length=120)
    state: str = Field(default="", max_length=120)
    diabetesStatus: Literal["diagnosed", "suspected", "gestational", "type1"]
    diabetesDurationYears: float = Field(ge=0, le=120)
    hba1c: float | None = Field(default=None, ge=0, le=40)
    bloodGlucose: float | None = Field(default=None, ge=0, le=3000)
    previousDrHistory: Literal["none", "mild", "moderate", "laser_treatment", "unknown"]
    previousOphthVisit: Literal["never", "within_6m", "1_to_2y", "more_than_2y"]
    symptoms: list[str] = Field(default_factory=list, max_length=30)
    eye: Literal["right", "left", "both"]
    isAnonymous: bool = True


class PatientRecord(PatientInput):
    createdAt: datetime


def _database_path() -> Path:
    return get_settings().backend_path(get_settings().patient_database_path)


def _connect() -> sqlite3.Connection:
    connection = sqlite3.connect(_database_path(), timeout=5)
    connection.row_factory = sqlite3.Row
    return connection


def initialize_patient_store() -> None:
    path = _database_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(path, timeout=5) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS patients (
                patient_id TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )


@router.post("/", response_model=PatientRecord, status_code=status.HTTP_201_CREATED)
def create_patient(patient: PatientInput) -> PatientRecord:
    created_at = datetime.now(UTC)
    payload = patient.model_dump_json()
    try:
        with _connect() as connection:
            connection.execute(
                "INSERT INTO patients (patient_id, payload, created_at) VALUES (?, ?, ?)",
                (patient.id, payload, created_at.isoformat()),
            )
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="A patient with this ID already exists.") from exc
    except sqlite3.OperationalError as exc:
        raise HTTPException(status_code=503, detail="Patient storage is unavailable.") from exc

    return PatientRecord(**patient.model_dump(), createdAt=created_at)


@router.get("/{patient_id}", response_model=PatientRecord)
def get_patient(patient_id: str) -> PatientRecord:
    try:
        with _connect() as connection:
            row = connection.execute(
                "SELECT payload, created_at FROM patients WHERE patient_id = ?",
                (patient_id,),
            ).fetchone()
    except sqlite3.OperationalError as exc:
        raise HTTPException(status_code=503, detail="Patient storage is unavailable.") from exc

    if row is None:
        raise HTTPException(status_code=404, detail="Patient record not found.")

    patient = PatientInput.model_validate(json.loads(row["payload"]))
    return PatientRecord(**patient.model_dump(), createdAt=datetime.fromisoformat(row["created_at"]))
