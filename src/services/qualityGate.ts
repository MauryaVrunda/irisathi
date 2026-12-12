import { ApiTechnicalCheck, ImageAssessmentApiResponse } from './api';
import { QualityAssessment, QualityMetric, QualityMetricKey } from '../types';

export interface QualityMetricLabels {
  fundus: string;
  focus: string;
  illumination: string;
  fieldOfView: string;
  resolution: string;
  content: string;
  notAssessed: string;
}

const BACKEND_CHECKS: Record<string, { key?: QualityMetricKey; name: keyof QualityMetricLabels }> = {
  fundus_field_appearance: { key: 'fundusDetected', name: 'fundus' },
  minimum_resolution: { key: 'resolution', name: 'resolution' },
  not_extremely_dark_or_bright: { key: 'illumination', name: 'illumination' },
  not_nearly_blank: { name: 'content' }
};

export function mapBackendAssessment(
  result: ImageAssessmentApiResponse,
  sourceToken: number,
  labels: QualityMetricLabels
): QualityAssessment {
  const backendChecks = result.quality.checks.map((check) =>
    mapBackendCheck(check, labels)
  );
  const allMandatoryChecksPassed =
    backendChecks.length > 0 &&
    backendChecks.every((check) => !check.required || check.passed === true);
  const eligible = result.eligible && allMandatoryChecksPassed;
  const checks = [
    ...backendChecks,
    notAssessedMetric('focus_sharpness', labels.focus, labels.notAssessed),
    notAssessedMetric('field_of_view', labels.fieldOfView, labels.notAssessed)
  ];

  if (result.eligible !== allMandatoryChecksPassed) {
    checks.push({
      id: 'eligibility_consistency',
      name: 'Eligibility confirmation',
      passed: false,
      score: null,
      description: 'The backend eligibility result did not match the required check results.',
      required: true
    });
  }

  const metrics: QualityAssessment['metrics'] = {};
  for (const check of checks) {
    const mapped = BACKEND_CHECKS[check.id];
    if (mapped?.key) metrics[mapped.key] = check;
  }
  metrics.focusSharpness = checks.find((check) => check.id === 'focus_sharpness');
  metrics.fieldOfView = checks.find((check) => check.id === 'field_of_view');

  return {
    overallScore: null,
    status: eligible ? 'passed' : 'failed',
    eligibility: eligible,
    checks,
    metrics,
    resolutionDetail: `${result.quality.width} × ${result.quality.height} px`,
    timestamp: new Date().toISOString(),
    source: 'backend',
    sourceToken,
    note: result.reason || result.quality.note
  };
}

export function createUnavailableAssessment(
  reason: string,
  status: 'failed' | 'review',
  sourceToken: number
): QualityAssessment {
  return {
    overallScore: null,
    status,
    eligibility: false,
    checks: [],
    metrics: {},
    resolutionDetail: 'Not assessed',
    timestamp: new Date().toISOString(),
    source: 'backend',
    sourceToken,
    note: reason
  };
}

export function createUnassessedAssessment(): QualityAssessment {
  return {
    overallScore: null,
    status: 'review',
    eligibility: null,
    checks: [],
    metrics: {},
    resolutionDetail: 'Not assessed',
    timestamp: new Date().toISOString(),
    source: 'unassessed',
    note: 'Upload an image and run the backend eligibility checks.'
  };
}

export function canRunInference(
  assessment: QualityAssessment | null,
  currentSourceToken: number
): boolean {
  if (
    !assessment ||
    assessment.source !== 'backend' ||
    assessment.sourceToken !== currentSourceToken ||
    assessment.status !== 'passed' ||
    assessment.eligibility !== true ||
    !assessment.checks?.length
  ) {
    return false;
  }

  return assessment.checks.every(
    (check) => !check.required || check.passed === true
  );
}

export function removeAssessmentSourceToken(
  assessment: QualityAssessment
): QualityAssessment {
  const { sourceToken: _sourceToken, ...persistedAssessment } = assessment;
  return persistedAssessment;
}

function mapBackendCheck(
  check: ApiTechnicalCheck,
  labels: QualityMetricLabels
): QualityMetric {
  const mapping = BACKEND_CHECKS[check.name];
  const name = mapping ? labels[mapping.name] : check.name.replaceAll('_', ' ');
  return {
    id: check.name,
    name,
    passed: check.passed,
    score: null,
    description: check.detail,
    required: true
  };
}

function notAssessedMetric(id: string, name: string, notAssessed: string): QualityMetric {
  return {
    id,
    name,
    passed: 'review',
    score: null,
    description: `${notAssessed} by the current backend quality checks.`,
    required: false
  };
}
