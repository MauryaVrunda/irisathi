"""Tests for GET /api/health endpoint."""

from unittest.mock import patch, MagicMock

import pytest
from fastapi.testclient import TestClient


def test_health_model_not_loaded(client_no_model: TestClient) -> None:
    resp = client_no_model.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["model_ready"] is False
    assert data["model"]["loaded"] is False
    assert data["model"]["error"] is not None


def test_health_model_loaded(client_with_model: TestClient) -> None:
    resp = client_with_model.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["model_ready"] is True
    assert data["model"]["loaded"] is True
    assert data["model"]["model_identifier"] == "IRISaathi-EfficientNet-B0-APTOS-v1"
    assert data["model"]["error"] is None


def test_root_endpoint(client_no_model: TestClient) -> None:
    resp = client_no_model.get("/")
    assert resp.status_code == 200
    data = resp.json()
    assert "service" in data
    assert "health" in data
