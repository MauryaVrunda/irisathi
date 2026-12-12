import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ApiExplainability } from './api';
import {
  createImageRevision,
  isGenuineGradCam,
  mapApiExplainability,
  resolveExplainabilityImage
} from './explainability';

const modelIdentifier = 'IRISaathi-EfficientNet-B0-APTOS-v1';

function apiResult(overrides: Partial<ApiExplainability> = {}): ApiExplainability {
  return {
    status: 'available',
    requested: true,
    available: true,
    method: 'Grad-CAM',
    target_class: 2,
    target_class_name: 'Moderate NPDR',
    target_layer: 'features.8.0',
    model_identifier: modelIdentifier,
    heatmap_image: 'data:image/png;base64,aGVhdG1hcA==',
    overlay_image: 'data:image/png;base64,b3ZlcmxheQ==',
    message: null,
    ...overrides
  };
}

describe('explainability response and image selection', () => {
  it('maps actual backend Grad-CAM method, target, layer and model identifier', () => {
    const metadata = mapApiExplainability(apiResult(), modelIdentifier);
    assert.equal(metadata.status, 'available');
    assert.equal(metadata.method, 'Grad-CAM');
    assert.equal(metadata.targetClass, 2);
    assert.equal(metadata.targetLayer, 'features.8.0');
    assert.equal(metadata.modelIdentifier, modelIdentifier);
    assert.equal(isGenuineGradCam(metadata, modelIdentifier), true);
  });

  it('does not use a demonstration image as a real inference heatmap', () => {
    const sampleImage = '/demo/heatmap.jpg';
    const unavailable = mapApiExplainability(
      apiResult({ status: 'failed', available: false, heatmap_image: null }),
      modelIdentifier
    );
    assert.equal(resolveExplainabilityImage(false, unavailable, modelIdentifier, sampleImage, sampleImage), null);
    assert.equal(resolveExplainabilityImage(true, undefined, modelIdentifier, sampleImage, undefined), sampleImage);
  });

  it('rejects an explanation from another model or method', () => {
    const wrongModel = mapApiExplainability(apiResult({ model_identifier: 'IRISaathi-Ordinal-DR-v3.2' }), modelIdentifier);
    const wrongMethod = mapApiExplainability(apiResult({ method: 'Grad-CAM++' }), modelIdentifier);
    assert.equal(resolveExplainabilityImage(false, wrongModel, modelIdentifier, undefined, 'data:image/png;base64,wrong'), null);
    assert.equal(resolveExplainabilityImage(false, wrongMethod, modelIdentifier, undefined, 'data:image/png;base64,wrong'), null);
  });

  it('marks an available response without a heatmap as failed', () => {
    const metadata = mapApiExplainability(apiResult({ heatmap_image: null }), modelIdentifier);
    assert.equal(metadata.status, 'failed');
    assert.equal(metadata.available, false);
    assert.equal(isGenuineGradCam(metadata, modelIdentifier), false);
  });

  it('creates a distinct image revision token for each acquisition', () => {
    assert.notEqual(createImageRevision(), createImageRevision());
  });
});
