/**
 * Centralized API client for IRISaathi backend.
 *
 * All backend calls go through this module. The base URL is configured via
 * the VITE_API_URL environment variable (defaults to http://127.0.0.1:8000).
 *
 * IMPORTANT: This module never substitutes sample predictions when the API
 * fails. All errors are propagated so the UI can show appropriate states.
 */

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || 'http://127.0.0.1:8000';
const DEFAULT_TIMEOUT_MS = 60_000; // 60s — model inference on CPU may be slow

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export interface ApiTechnicalCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ApiQuality {
  width: number;
  height: number;
  format: string;
  checks: ApiTechnicalCheck[];
  note: string;
}

export interface ImageAssessmentApiResponse {
  eligible: boolean;
  quality: ApiQuality;
  reason: string | null;
}

export interface ApiProbabilities {
  grade0: number;
  grade1: number;
  grade2: number;
  grade3: number;
  grade4: number;
}

export interface ApiPrediction {
  grade: 0 | 1 | 2 | 3 | 4;
  grade_name: string;
  confidence_percent: number;
  probabilities_percent: ApiProbabilities;
}

export type ExplainabilityStatus = 'available' | 'unavailable' | 'failed' | 'not_requested';

export interface ApiExplainability {
  status: ExplainabilityStatus;
  requested: boolean;
  available: boolean;
  method: string | null;
  target_class: 0 | 1 | 2 | 3 | 4 | null;
  target_class_name: string | null;
  target_layer: string | null;
  model_identifier: string | null;
  heatmap_image: string | null;
  overlay_image: string | null;
  message: string | null;
}

export interface ImageExplainabilityApiResponse {
  model_identifier: string;
  explainability: ApiExplainability;
}

export interface ScreeningApiResponse {
  status: 'ok';
  model_identifier: string;
  prediction: ApiPrediction;
  processing_time_ms: number;
  quality: ApiQuality;
  explainability?: ApiExplainability;
  /** Legacy alias retained by the backend for existing clients. */
  gradcam_image: string | null;
}

export interface QualityFailureDetail {
  status: 'quality_failure';
  reason: string;
  quality?: ApiQuality | null;
}

// ---------------------------------------------------------------------------
// Typed error classes
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly detail: string,
    public readonly raw?: unknown
  ) {
    super(detail);
    this.name = 'ApiError';
  }
}

export class QualityGateError extends Error {
  constructor(
    public readonly reason: string,
    public readonly quality?: ApiQuality | null
  ) {
    super(`Image failed quality gate: ${reason}`);
    this.name = 'QualityGateError';
  }
}

export class ModelUnavailableError extends Error {
  constructor() {
    super('The screening model is not ready. Please try again later or contact support.');
    this.name = 'ModelUnavailableError';
  }
}

export class NetworkError extends Error {
  constructor() {
    super('Could not reach the IRISaathi backend. Ensure it is running and try again.');
    this.name = 'NetworkError';
  }
}

export class TimeoutError extends Error {
  constructor() {
    super('The analysis request timed out. The model may be loading — please try again.');
    this.name = 'TimeoutError';
  }
}

// ---------------------------------------------------------------------------
// Low-level fetch wrapper
// ---------------------------------------------------------------------------

async function apiFetch(
  path: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new TimeoutError();
    }
    throw new NetworkError();
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------

export interface HealthResponse {
  status: string;
  service: string;
  model_ready: boolean;
  model: {
    loaded: boolean;
    model_identifier: string | null;
    device: string | null;
    error: string | null;
  };
}

export async function checkHealth(): Promise<HealthResponse> {
  const resp = await apiFetch('/api/health', { method: 'GET' }, 5_000);
  if (!resp.ok) throw new ApiError(resp.status, `Health check failed (${resp.status})`);
  return resp.json() as Promise<HealthResponse>;
}

/** Ask the backend to assess eligibility without running the DR model. */
export async function assessImage(imageFile: File): Promise<ImageAssessmentApiResponse> {
  const form = new FormData();
  form.append('file', imageFile);
  const resp = await apiFetch('/api/screenings/assess', { method: 'POST', body: form });

  if (resp.ok) {
    const data = (await resp.json()) as ImageAssessmentApiResponse;
    if (
      typeof data.eligible !== 'boolean' ||
      !data.quality ||
      !Array.isArray(data.quality.checks) ||
      data.quality.checks.length === 0
    ) {
      throw new ApiError(200, 'The backend returned an incomplete image assessment.');
    }
    return data;
  }

  const errorBody = await resp.json().catch(() => ({ detail: resp.statusText }));
  const detail = typeof errorBody?.detail === 'string' ? errorBody.detail : undefined;
  if (resp.status === 413) throw new ApiError(413, 'Image file is too large. Maximum size is 10 MB.');
  if (resp.status === 415) throw new ApiError(415, 'Unsupported image format. Please upload a JPEG, PNG, or WebP image.');
  if (resp.status === 400) {
    throw new ApiError(400, detail || 'The image could not be read. It may be corrupt or unsupported.');
  }
  throw new ApiError(resp.status, detail || `Image assessment failed (${resp.status}).`, errorBody);
}

// ---------------------------------------------------------------------------
// Screening — the core endpoint
// ---------------------------------------------------------------------------

/**
 * Submit a retinal fundus image for DR classification.
 *
 * @param imageFile - The File object from the file input.
 * @returns ScreeningApiResponse with actual model prediction.
 * @throws QualityGateError when the image fails technical quality checks.
 * @throws ModelUnavailableError when the backend model is not loaded.
 * @throws ApiError for other HTTP errors.
 * @throws NetworkError when the backend is unreachable.
 * @throws TimeoutError when the request exceeds the timeout.
 */
export async function analyzeImage(
  imageFile: File,
  generateExplainability = true
): Promise<ScreeningApiResponse> {
  const form = new FormData();
  // Backend expects field named 'file' (defined in screening.py)
  form.append('file', imageFile);
  form.append('generate_explainability', String(generateExplainability));

  // Do NOT set Content-Type manually — let the browser set multipart boundary
  const resp = await apiFetch('/api/screenings/analyze', {
    method: 'POST',
    body: form,
  });

  if (resp.ok) {
    const data = (await resp.json()) as ScreeningApiResponse;
    // Validate response structure
    if (!data.prediction || typeof data.prediction.grade !== 'number') {
      throw new ApiError(200, 'Server returned an unexpected response structure.');
    }
    return data;
  }

  // Handle error responses
  const errorBody = await resp.json().catch(() => ({ detail: resp.statusText }));

  if (resp.status === 422) {
    // Quality gate failure
    const detail = errorBody?.detail as QualityFailureDetail | undefined;
    const reason = detail?.reason ?? JSON.stringify(errorBody);
    throw new QualityGateError(reason, detail?.quality);
  }

  if (resp.status === 503) {
    throw new ModelUnavailableError();
  }

  if (resp.status === 413) {
    throw new ApiError(413, 'Image file is too large. Maximum size is 10 MB.');
  }

  if (resp.status === 415) {
    throw new ApiError(415, 'Unsupported image format. Please upload a JPEG, PNG, or WebP image.');
  }

  if (resp.status === 400) {
    const detail =
      typeof errorBody?.detail === 'string'
        ? errorBody.detail
        : 'The image could not be read. It may be corrupt or in an unsupported format.';
    throw new ApiError(400, detail);
  }

  throw new ApiError(resp.status, `Server error (${resp.status}): ${JSON.stringify(errorBody)}`);
}

/** Request a new target-class map for the same original uploaded image. */
export async function explainImage(
  imageFile: File,
  targetClass: 0 | 1 | 2 | 3 | 4
): Promise<ImageExplainabilityApiResponse> {
  const form = new FormData();
  form.append('file', imageFile);
  form.append('target_class', String(targetClass));

  const response = await apiFetch('/api/screenings/explain', {
    method: 'POST',
    body: form
  });
  const body = await response.json().catch(() => ({ detail: response.statusText }));

  if (response.ok) {
    const data = body as ImageExplainabilityApiResponse;
    if (!data.explainability || !['available', 'unavailable', 'failed'].includes(data.explainability.status)) {
      throw new ApiError(200, 'The backend returned an incomplete explainability response.');
    }
    return data;
  }

  const detail = typeof body?.detail === 'string' ? body.detail : undefined;
  if (response.status === 422) {
    const structured = body?.detail as QualityFailureDetail | undefined;
    throw new QualityGateError(structured?.reason || detail || 'The image failed eligibility checks.', structured?.quality);
  }
  if (response.status === 503) throw new ModelUnavailableError();
  if (response.status === 413) throw new ApiError(413, 'Image file is too large. Maximum size is 10 MB.');
  if (response.status === 415) throw new ApiError(415, 'Unsupported image format. Please upload a JPEG, PNG, or WebP image.');
  if (response.status === 400) throw new ApiError(400, detail || 'The image could not be read.');
  throw new ApiError(response.status, detail || `Explainability request failed (${response.status}).`, body);
}

// ---------------------------------------------------------------------------
// Patient operations
// ---------------------------------------------------------------------------

export interface PatientPayload {
  id: string;
  name: string;
  age: number;
  gender: 'male' | 'female' | 'other';
  mobile: string;
  village: string;
  district: string;
  state: string;
  diabetesStatus: 'diagnosed' | 'suspected' | 'gestational' | 'type1';
  diabetesDurationYears: number;
  hba1c?: number;
  bloodGlucose?: number;
  previousDrHistory: 'none' | 'mild' | 'moderate' | 'laser_treatment' | 'unknown';
  previousOphthVisit: 'never' | 'within_6m' | '1_to_2y' | 'more_than_2y';
  symptoms: string[];
  eye: 'right' | 'left' | 'both';
  isAnonymous: boolean;
}

export async function createPatient(patient: PatientPayload): Promise<PatientPayload & { createdAt: string }> {
  const resp = await apiFetch('/api/patients/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patient),
  });

  if (resp.status === 201) return resp.json();
  if (resp.status === 409) {
    throw new ApiError(409, `Patient ID '${patient.id}' already exists.`);
  }
  const err = await resp.json().catch(() => ({}));
  throw new ApiError(resp.status, `Failed to create patient: ${JSON.stringify(err)}`);
}

export async function getPatient(patientId: string): Promise<PatientPayload & { createdAt: string }> {
  const resp = await apiFetch(`/api/patients/${encodeURIComponent(patientId)}`, { method: 'GET' });
  if (resp.ok) return resp.json();
  if (resp.status === 404) throw new ApiError(404, `Patient '${patientId}' not found.`);
  throw new ApiError(resp.status, `Failed to fetch patient.`);
}
