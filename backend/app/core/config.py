"""Environment-backed settings for the API."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    app_name: str = "IRISaathi API"
    app_environment: str = "development"
    app_host: str = "127.0.0.1"
    app_port: int = 8000
    # Include Vite default ports 3000 and 5173
    cors_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,"
        "http://localhost:5173,http://127.0.0.1:5173"
    )
    max_upload_bytes: int = 10 * 1024 * 1024  # 10 MB

    # Model: now points to the APTOS EfficientNet-B0 state-dict checkpoint
    model_path: str = "models/dr_classifier/aptos_efficientnet_b0_best.pth"
    model_device: Literal["auto", "cpu", "cuda"] = "auto"

    patient_database_path: str = "storage/irisathi.sqlite3"

    model_config = SettingsConfigDict(
        env_file=BACKEND_ROOT / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def allowed_origins(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.cors_origins.split(",")
            if origin.strip()
        ]

    def backend_path(self, configured_path: str) -> Path:
        path = Path(configured_path).expanduser()
        if not path.is_absolute():
            path = BACKEND_ROOT / path
        return path.resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
