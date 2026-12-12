import type { ApiExplainability } from './api';
import type { ExplainabilityMetadata, ICDRGrade } from '../types';

export function createImageRevision(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `image-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function mapApiExplainability(
  source: ApiExplainability | undefined,
  fallbackModelIdentifier: string
): ExplainabilityMetadata {
  if (!source) {
    return {
      status: 'unavailable',
      requested: true,
      available: false,
      method: 'Grad-CAM',
      targetClass: null,
      targetClassName: null,
      targetLayer: null,
      modelIdentifier: fallbackModelIdentifier,
      message: 'The backend did not return a Grad-CAM result for this inference.'
    };
  }

  const invalidAvailableResult = source.status === 'available' && (
    source.available !== true || source.method !== 'Grad-CAM' || !source.heatmap_image
  );
  return {
    status: invalidAvailableResult ? 'failed' : source.status,
    requested: source.requested,
    available: source.status === 'available' && !invalidAvailableResult,
    method: source.method,
    targetClass: isGrade(source.target_class) ? source.target_class : null,
    targetClassName: source.target_class_name,
    targetLayer: source.target_layer,
    modelIdentifier: source.model_identifier || fallbackModelIdentifier,
    message: source.message || (invalidAvailableResult ? 'The backend returned an incomplete Grad-CAM result.' : null)
  };
}

export function isGenuineGradCam(
  metadata?: ExplainabilityMetadata,
  inferenceModelIdentifier?: string
): boolean {
  return Boolean(
    metadata?.status === 'available' &&
    metadata.available &&
    metadata.method === 'Grad-CAM' &&
    metadata.modelIdentifier &&
    (!inferenceModelIdentifier || metadata.modelIdentifier === inferenceModelIdentifier) &&
    isGrade(metadata.targetClass)
  );
}

export function resolveExplainabilityImage(
  isDemo: boolean,
  metadata: ExplainabilityMetadata | undefined,
  inferenceModelIdentifier: string,
  demoImage: string | undefined,
  generatedImage: string | undefined
): string | null {
  if (isDemo) return demoImage || null;
  if (!isGenuineGradCam(metadata, inferenceModelIdentifier)) return null;
  return generatedImage || null;
}

function isGrade(value: number | null | undefined): value is ICDRGrade {
  return value === 0 || value === 1 || value === 2 || value === 3 || value === 4;
}
