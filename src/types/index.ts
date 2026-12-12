export type UserRole = 'operator' | 'clinician';

export interface User {
  id: string;
  name: string;
  email: string;
  mobile: string;
  role: UserRole;
  organization: string;
  district: string;
  state: string;
}

export type EyeSelection = 'right' | 'left' | 'both';

export interface Patient {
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
  eye: EyeSelection;
  isAnonymous?: boolean;
}

export interface QualityMetric {
  id: string;
  name: string;
  passed: boolean | 'review';
  score: number | null;
  description: string;
  required?: boolean;
}

export type QualityMetricKey =
  | 'fundusDetected'
  | 'focusSharpness'
  | 'illumination'
  | 'fieldOfView'
  | 'resolution';

export interface QualityAssessment {
  overallScore: number | null;
  status: 'passed' | 'review' | 'failed';
  /** True/false only when the backend has assessed this specific image. */
  eligibility?: boolean | null;
  /** Backend checks are authoritative; legacy metrics are retained for demo history only. */
  checks?: QualityMetric[];
  metrics: Partial<Record<QualityMetricKey, QualityMetric>>;
  resolutionDetail: string;
  timestamp: string;
  source?: 'backend' | 'demo' | 'unassessed';
  sourceToken?: number;
  note?: string;
}

export type PathologyType = 'microaneurysm' | 'hemorrhage' | 'hard_exudate' | 'neovascularization';

export interface Lesion {
  id: number;
  pathology: PathologyType;
  locationQuadrant: 'Superior Temporal' | 'Superior Nasal' | 'Inferior Temporal' | 'Inferior Nasal';
  x: number;
  y: number;
  confidence: number;
  sizePx?: number;
}

export interface ProbabilityDistribution {
  grade0: number; // No DR
  grade1: number; // Mild NPDR
  grade2: number; // Moderate NPDR
  grade3: number; // Severe NPDR
  grade4: number; // Proliferative DR
}

export type ICDRGrade = 0 | 1 | 2 | 3 | 4;

export type ExplainabilityStatus = 'available' | 'unavailable' | 'failed' | 'not_requested';

export interface ExplainabilityMetadata {
  status: ExplainabilityStatus;
  requested: boolean;
  available: boolean;
  method: string | null;
  targetClass: ICDRGrade | null;
  targetClassName: string | null;
  targetLayer: string | null;
  modelIdentifier: string | null;
  /** Random client-side image revision used to keep cached heatmaps image-specific. */
  imageToken?: string;
  message: string | null;
}

export interface QuadrantCounts {
  superiorTemporal: number;
  superiorNasal: number;
  inferiorTemporal: number;
  inferiorNasal: number;
}

/**
 * AI analysis result — fields that cannot be produced by the EfficientNet-B0
 * classifier (lesions, quadrant counts, clinical rationale, etc.) are marked
 * optional. When absent, UI components must display "Not assessed" rather than
 * fabricating values.
 *
 * Fields produced by the actual model (always present for real screenings):
 *   predictedGrade, predictedGradeName, confidence, probabilities,
 *   modelIdentifier, processingTimeMs
 *
 * Fields derived by frontend policy logic (always present):
 *   referralStatus, referralRecommendation
 *
 * Fields NOT supported by the classifier (optional, never fabricated):
 *   lesions, lesionCounts, quadrantCounts, clinicalRationale,
 *   anatomicalDistribution, macularRiskAssessment, visualThreatAssessment,
 *   clinicalProtocol, recommendedFollowupWeeks
 */
export interface AIAnalysisResult {
  /** true only for demo/sample data; false for real model inference */
  isDemo: boolean;
  sampleId?: string;

  // --- Actual model outputs (always present) ---
  predictedGrade: ICDRGrade;
  predictedGradeName: string;
  confidence: number; // 0–100 (model softmax, not calibrated clinical probability)
  probabilities: ProbabilityDistribution;
  modelIdentifier: string;
  processingTimeMs: number;

  // --- Frontend policy-derived fields (always present) ---
  referralStatus: 'NON_REFERABLE' | 'REFERABLE_DR' | 'URGENT_REFERRAL';
  referralRecommendation: string;

  // --- Explainability (null when Grad-CAM not available) ---
  gradcamAvailable: boolean;
  explainability?: ExplainabilityMetadata;

  // --- Fields not supported by the 5-class classifier (optional) ---
  lesions?: Lesion[];
  lesionCounts?: {
    microaneurysms: number;
    hemorrhages: number;
    hardExudates: number;
    neovascularizations: number;
    total: number;
  };
  quadrantCounts?: QuadrantCounts;
  clinicalRationale?: string;
  anatomicalDistribution?: string;
  macularRiskAssessment?: 'low' | 'moderate' | 'elevated' | 'high';
  visualThreatAssessment?: string;
  clinicalProtocol?: string;
  recommendedFollowupWeeks?: number;
}

export interface ClinicianReview {
  clinicianId: string;
  clinicianName: string;
  timestamp: string;
  confirmedGrade: ICDRGrade;
  actionPathway: 'routine_rescreen' | 'primary_care' | 'ophthalmologist_referral' | 'urgent_retina_referral';
  clinicalRemarks: string;
  isSigned: boolean;
}

export interface FollowUpItem {
  id: string;
  title: string;
  dueDate: string;
  interval: string;
  status: 'pending' | 'sent' | 'completed';
  smsTemplateKey: string;
  lastSentAt?: string;
}

export interface ScreeningCase {
  id: string;
  patient: Patient;
  studyDate: string;
  healthCentre: string;
  imageUri: string;
  gradcamUri?: string;
  imageFileName: string;
  imageResolution: string;
  imageFileSize: string;
  eye: 'OD' | 'OS';
  quality: QualityAssessment;
  aiResult: AIAnalysisResult;
  clinicianReview?: ClinicianReview;
  followUps: FollowUpItem[];
  smsSentHistory: {
    id: string;
    timestamp: string;
    mobile: string;
    messageText: string;
    language: string;
    status: 'delivered' | 'simulated';
  }[];
}

export type SupportedLanguage = 'en' | 'gu' | 'hi';
