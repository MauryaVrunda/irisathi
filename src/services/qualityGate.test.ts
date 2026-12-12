import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ImageAssessmentApiResponse } from './api';
import {
  canRunInference,
  createUnavailableAssessment,
  mapBackendAssessment
} from './qualityGate';

const labels = {
  fundus: 'Fundus detected',
  focus: 'Focus and sharpness',
  illumination: 'Illumination',
  fieldOfView: 'Field of view',
  resolution: 'Resolution',
  content: 'Image content',
  notAssessed: 'Not assessed'
};

function assessment(
  eligible: boolean,
  overrides: Record<string, boolean> = {}
): ImageAssessmentApiResponse {
  const checks = {
    fundus_field_appearance: true,
    minimum_resolution: true,
    not_extremely_dark_or_bright: true,
    not_nearly_blank: true,
    ...overrides
  };
  return {
    eligible,
    reason: eligible ? null : 'One or more mandatory checks failed.',
    quality: {
      width: 800,
      height: 800,
      format: 'JPEG',
      note: 'Backend eligibility checks only.',
      checks: Object.entries(checks).map(([name, passed]) => ({
        name,
        passed,
        detail: `${name}: ${passed ? 'passed' : 'failed'}`
      }))
    }
  };
}

describe('authoritative image quality gate', () => {
  it('allows inference only after every backend eligibility check passes', () => {
    const result = mapBackendAssessment(assessment(true), 12, labels);

    assert.equal(result.status, 'passed');
    assert.equal(result.eligibility, true);
    assert.equal(result.overallScore, null);
    assert.ok(result.checks?.every((check) => check.score === null));
    assert.equal(canRunInference(result, 12), true);
  });

  it('keeps the overall gate failed when a mandatory check fails', () => {
    const result = mapBackendAssessment(
      assessment(false, { fundus_field_appearance: false }),
      13,
      labels
    );

    assert.equal(result.status, 'failed');
    assert.equal(result.eligibility, false);
    assert.equal(canRunInference(result, 13), false);
    assert.equal(result.checks?.find((check) => check.id === 'fundus_field_appearance')?.passed, false);
  });

  it('does not let an assessment for an older image pass after image replacement', () => {
    const oldImageResult = mapBackendAssessment(assessment(true), 20, labels);

    assert.equal(canRunInference(oldImageResult, 21), false);
  });

  it('blocks inference when image assessment is invalid or unavailable', () => {
    const invalid = createUnavailableAssessment('Image could not be read.', 'failed', 22);

    assert.equal(invalid.status, 'failed');
    assert.equal(invalid.overallScore, null);
    assert.equal(canRunInference(invalid, 22), false);
  });

  it('does not trust an eligible flag if a mandatory check contradicts it', () => {
    const inconsistent = mapBackendAssessment(
      assessment(true, { minimum_resolution: false }),
      23,
      labels
    );

    assert.equal(inconsistent.status, 'failed');
    assert.equal(inconsistent.eligibility, false);
    assert.equal(canRunInference(inconsistent, 23), false);
  });

  it('shows a failed eligibility confirmation when the backend rejects otherwise passing checks', () => {
    const inconsistent = mapBackendAssessment(assessment(false), 24, labels);

    assert.equal(inconsistent.status, 'failed');
    assert.equal(inconsistent.eligibility, false);
    assert.equal(
      inconsistent.checks?.find((check) => check.id === 'eligibility_consistency')?.passed,
      false
    );
    assert.equal(canRunInference(inconsistent, 24), false);
  });
});
