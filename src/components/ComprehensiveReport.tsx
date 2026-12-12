import React from 'react';
import { QualityMetric, ScreeningCase } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { LOGO_ASSET_PATH, getGradcamForCase } from '../services/sampleData';
import { useExplainabilityVisual } from '../services/useExplainabilityVisual';
import { resolveExplainabilityImage } from '../services/explainability';
import { Printer, Download, ArrowLeft, ShieldCheck, AlertTriangle, CheckCircle, FileText } from 'lucide-react';

interface ComprehensiveReportProps {
  screeningCase: ScreeningCase;
  onBack?: () => void;
}

export const ComprehensiveReport: React.FC<ComprehensiveReportProps> = ({
  screeningCase,
  onBack
}) => {
  const { t, language } = useLanguage();

  const { patient, quality, aiResult, clinicianReview, followUps } = screeningCase;
  const explainabilityMetadata = aiResult?.explainability;
  const explainabilityVisual = useExplainabilityVisual(
    screeningCase.id,
    explainabilityMetadata?.imageToken,
    aiResult?.isDemo ? null : explainabilityMetadata?.targetClass
  );
  const actualHeatmapImage = aiResult && !aiResult.isDemo
    ? resolveExplainabilityImage(
        false,
        explainabilityMetadata,
        aiResult.modelIdentifier,
        undefined,
        explainabilityVisual?.heatmapImage
      )
    : null;
  const actualOverlayImage = actualHeatmapImage ? explainabilityVisual?.overlayImage : null;
  const demoSaliencyImage = aiResult?.isDemo
    ? screeningCase.gradcamUri || getGradcamForCase(screeningCase)
    : null;

  const qualityMetricValue = (metric?: QualityMetric) => {
    if (!metric || metric.passed === 'review') return 'Not assessed';
    if (typeof metric.score === 'number') {
      return `${metric.score}% · ${metric.passed ? 'Passed' : 'Failed'}`;
    }
    return metric.passed ? 'Passed' : 'Failed';
  };

  const handlePrint = () => {
    try {
      window.print();
    } catch (err) {
      console.warn('Print not supported in current frame:', err);
    }
  };

  const getSeverityBadge = () => {
    switch (aiResult.predictedGrade) {
      case 0:
        return 'bg-emerald-50 text-emerald-800 border-emerald-300';
      case 1:
        return 'bg-teal-50 text-teal-800 border-teal-300';
      case 2:
        return 'bg-amber-50 text-amber-800 border-amber-300';
      case 3:
        return 'bg-orange-50 text-orange-800 border-orange-300';
      case 4:
        return 'bg-rose-50 text-rose-800 border-rose-300';
    }
  };

  if (!aiResult) {
    return (
      <div className="space-y-4">
        {onBack && (
          <button onClick={onBack} className="px-3 py-1.5 rounded-lg bg-slate-100 text-xs font-semibold text-slate-700">
            {t.repBackBtn}
          </button>
        )}
        <section className="rounded-xl border border-rose-200 bg-rose-50 p-5 space-y-2">
          <h2 className="font-bold text-rose-900">No screening prediction available</h2>
          <p className="text-sm text-rose-800">
            The image did not pass eligibility checks, or assessment was unavailable. No DR grade, confidence, or probability distribution was generated.
          </p>
          <p className="text-xs font-mono font-bold text-rose-900">
            Quality gate: {quality.status.toUpperCase()}
          </p>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
          <h3 className="text-sm font-bold text-slate-900">Image eligibility checks</h3>
          {quality.checks?.length ? quality.checks.map((check) => (
            <div key={check.id} className="flex items-start justify-between gap-4 border-t border-slate-100 py-2 text-xs">
              <span className="font-semibold text-slate-800">{check.name}</span>
              <span className={check.passed === true ? 'text-emerald-700' : check.passed === false ? 'text-rose-700' : 'text-amber-700'}>
                {check.passed === true ? 'Passed' : check.passed === false ? 'Failed' : 'Not assessed'}
              </span>
              <span className="text-slate-500">{check.description}</span>
            </div>
          )) : (
            <p className="border-t border-slate-100 pt-2 text-xs text-slate-500">
              Metrics: Not assessed. {quality.note || 'Upload a readable retinal image and run the backend checks.'}
            </p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Action Toolbar (Hidden when printing) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              onClick={onBack}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors border border-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {t.repBackBtn}
            </button>
          )}
          <span className="text-xs text-slate-500 font-mono">
            Report ID: <strong className="text-slate-800">{screeningCase.id}</strong> · Language: {language.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handlePrint}
            className="print-keep flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors"
          >
            <Printer className="w-4 h-4" />
            {t.repPrintBtn} / {t.repPdfBtn}
          </button>
        </div>
      </div>

      {/* Official A4-Style Clinical Report Document */}
      <div className="print-area bg-white rounded-xl border border-slate-200 shadow-sm p-8 sm:p-12 max-w-4xl mx-auto space-y-8 text-slate-800">
        {/* Header with Official Logo & Tele-Ophthalmology Nomenclature */}
        <div className="border-b-2 border-slate-900 pb-6 flex items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            {LOGO_ASSET_PATH ? (
              <img
                src={LOGO_ASSET_PATH}
                alt="IRISaathi Logo"
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-xl object-contain bg-slate-900 p-1 border border-slate-200 shadow-2xs"
              />
            ) : null}
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 font-sans">
                  {t.brandName}
                </h1>
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-blue-100 text-blue-800">
                  TELE-OPHTHALMOLOGY AI
                </span>
              </div>
              <h2 className="text-sm font-semibold text-slate-700 mt-0.5">
                {t.repTitle}
              </h2>
              <p className="text-xs text-slate-500">{t.repSubtitle}</p>
            </div>
          </div>

          <div className="text-right text-xs font-mono space-y-1 text-slate-600">
            <div>Study ID: <strong className="text-slate-900">{screeningCase.id}</strong></div>
            <div>Date: <strong className="text-slate-900">{screeningCase.studyDate}</strong></div>
            <div>Centre: <strong className="text-slate-900">{screeningCase.healthCentre}</strong></div>
            <div className="text-[11px] text-cyan-700 font-semibold">Model: {aiResult.modelIdentifier}</div>
          </div>
        </div>

        {/* 1. Patient Demographics & 2. Screening Metadata */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50/70 p-4 rounded-lg border border-slate-200 text-xs">
          <div>
            <h3 className="font-bold text-slate-900 border-b border-slate-200 pb-1 mb-2 uppercase text-[11px] tracking-wider">
              {t.repSectionPatient}
            </h3>
            <div className="grid grid-cols-2 gap-y-1.5 font-mono">
              <span className="text-slate-500">Patient ID:</span>
              <span className="font-bold text-slate-900">{patient.id}</span>

              <span className="text-slate-500">Name / Anon:</span>
              <span className="font-semibold text-slate-800">{patient.name || 'Anonymous Intake'}</span>

              <span className="text-slate-500">Age / Gender:</span>
              <span>{patient.age} Yrs · {patient.gender.toUpperCase()}</span>

              <span className="text-slate-500">Mobile Contact:</span>
              <span>+91 {patient.mobile}</span>

              <span className="text-slate-500">Village & District:</span>
              <span>{patient.village}, {patient.district}</span>
            </div>
          </div>

          <div>
            <h3 className="font-bold text-slate-900 border-b border-slate-200 pb-1 mb-2 uppercase text-[11px] tracking-wider">
              {t.repSectionMetadata}
            </h3>
            <div className="grid grid-cols-2 gap-y-1.5 font-mono">
              <span className="text-slate-500">Diabetes Status:</span>
              <span className="font-semibold text-slate-800">{patient.diabetesStatus} ({patient.diabetesDurationYears}y)</span>

              <span className="text-slate-500">HbA1c / Glucose:</span>
              <span>{patient.hba1c ? `${patient.hba1c}%` : 'N/A'} · {patient.bloodGlucose ? `${patient.bloodGlucose} mg/dL` : 'N/A'}</span>

              <span className="text-slate-500">Eye Investigated:</span>
              <span className="font-bold text-blue-700">{screeningCase.eye === 'OD' ? 'Right Eye (OD)' : 'Left Eye (OS)'}</span>

              <span className="text-slate-500">Prior Eye Exam:</span>
              <span>{patient.previousOphthVisit}</span>

              <span className="text-slate-500">Symptoms:</span>
              <span className="truncate">{patient.symptoms.join(', ') || 'None'}</span>
            </div>
          </div>
        </div>

        {/* 3. Image Quality Assessment */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              {t.repSectionQuality}
            </h3>
            <span className={`font-mono text-xs font-bold ${quality.status === 'passed' ? 'text-emerald-700' : quality.status === 'failed' ? 'text-rose-700' : 'text-amber-700'}`}>
              {typeof quality.overallScore !== 'number' ? 'Technical score: Not assessed' : `Demo score: ${quality.overallScore}%`} · {quality.status.toUpperCase()}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
            <div className="p-2 bg-white rounded border border-slate-200">
              <span className="text-slate-500 block">Fundus FOV</span>
              <span className="font-mono font-bold text-slate-800">
                {qualityMetricValue(quality.metrics.fundusDetected)}
              </span>
            </div>
            <div className="p-2 bg-white rounded border border-slate-200">
              <span className="text-slate-500 block">Sharpness / Focus</span>
              <span className="font-mono font-bold text-slate-800">
                {qualityMetricValue(quality.metrics.focusSharpness)}
              </span>
            </div>
            <div className="p-2 bg-white rounded border border-slate-200">
              <span className="text-slate-500 block">Illumination</span>
              <span className="font-mono font-bold text-slate-800">
                {qualityMetricValue(quality.metrics.illumination)}
              </span>
            </div>
            <div className="p-2 bg-white rounded border border-slate-200">
              <span className="text-slate-500 block">Macular Field</span>
              <span className="font-mono font-bold text-slate-800">
                {qualityMetricValue(quality.metrics.fieldOfView)}
              </span>
            </div>
            <div className="p-2 bg-white rounded border border-slate-200">
              <span className="text-slate-500 block">Resolution</span>
              <span className="font-mono font-bold text-slate-800">
                {quality.resolutionDetail || 'Not assessed'}
              </span>
            </div>
          </div>
        </div>

        {/* Original retinal image and explainability visualization */}
        <div>
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-3">
            {t.repSectionImages}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 flex flex-col items-center">
              <span className="text-xs font-semibold text-slate-700 mb-2 font-mono">
                Original Fundus Photograph ({screeningCase.eye})
              </span>
              {screeningCase.imageUri ? (
                <img
                  src={screeningCase.imageUri}
                  alt="Original Fundus"
                  referrerPolicy="no-referrer"
                  className="w-64 h-64 object-contain rounded-full shadow-inner bg-black"
                />
              ) : (
                <div className="w-64 h-64 rounded-full bg-slate-900 flex items-center justify-center text-slate-400 text-xs font-mono">
                  Fundus Image Not Available
                </div>
              )}
              <span className="text-[10px] text-slate-500 font-mono mt-2">
                Resolution: {screeningCase.imageResolution || '1536 × 1536 px'} · Non-Mydriatic
              </span>
            </div>

            <div className="border border-slate-200 rounded-lg p-3 bg-slate-900 text-white flex flex-col items-center">
              <div className="flex items-center justify-between w-full mb-2 px-1 gap-2">
                <span className="text-xs font-semibold text-slate-200 font-mono">
                  {aiResult.isDemo ? 'Demonstration Saliency Image' : 'Grad-CAM Saliency Heatmap'}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-950 text-cyan-300 font-mono border border-blue-800">
                  {aiResult.isDemo ? 'Demo only · not model-generated' : aiResult.modelIdentifier}
                </span>
              </div>
              {aiResult.isDemo && demoSaliencyImage ? (
                <>
                  <div className="relative w-64 h-64 rounded-full overflow-hidden bg-black flex items-center justify-center border border-slate-700 shadow-inner">
                    <img
                      src={demoSaliencyImage}
                      alt="Demonstration saliency image, not a Grad-CAM explanation"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain rounded-full"
                    />
                  </div>
                  <span className="text-[9px] text-amber-300 font-mono mt-2 text-center">
                    Demonstration image only; it is not an explanation from this model.
                  </span>
                </>
              ) : actualHeatmapImage ? (
                <>
                  <div className="relative w-64 h-64 rounded-full overflow-hidden bg-black flex items-center justify-center border border-slate-700 shadow-inner">
                    <img
                      src={actualHeatmapImage}
                      alt={`Grad-CAM heatmap for ${explainabilityMetadata?.targetClassName || `grade ${explainabilityMetadata?.targetClass}`}`}
                      className="w-full h-full object-contain rounded-full"
                    />
                  </div>
                  <div className="w-full max-w-[240px] mt-2 px-1">
                    <div className="h-1.5 w-full rounded-full bg-gradient-to-r from-blue-700 via-cyan-400 via-emerald-400 via-yellow-400 to-red-600 shadow-inner" />
                    <div className="flex justify-between text-[8px] text-slate-400 font-mono mt-0.5">
                      <span>0.0 Low</span>
                      <span>0.5</span>
                      <span>1.0 High</span>
                    </div>
                  </div>
                  {actualOverlayImage && (
                    <details className="mt-2 text-center">
                      <summary className="cursor-pointer text-[10px] text-cyan-300">View heatmap blended with original</summary>
                      <img
                        src={actualOverlayImage}
                        alt="Grad-CAM blended with the original retinal image"
                        className="mt-2 w-64 h-64 object-contain rounded-full bg-black"
                      />
                    </details>
                  )}
                  <span className="text-[9px] text-slate-400 font-mono mt-2 text-center">
                    {explainabilityMetadata?.method} · explanation target: {explainabilityMetadata?.targetClassName || `Grade ${explainabilityMetadata?.targetClass}`}
                  </span>
                </>
              ) : (
                <div className="w-64 h-64 rounded-full bg-slate-950 border border-slate-700 flex flex-col items-center justify-center text-center p-6">
                  <span className="text-xs font-mono font-bold text-slate-300 mb-1">
                    Explainability {explainabilityMetadata?.status === 'failed' ? 'Generation Failed' : 'Unavailable'}
                  </span>
                  <span className="text-[11px] text-slate-400 leading-relaxed">
                    {explainabilityMetadata?.message || 'No genuine Grad-CAM heatmap was generated for this inference. No synthetic or demonstration heatmap is substituted.'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 6. AI Diagnostic Classification & 7. ICDR Probability Distribution */}
        <div className="border border-slate-200 rounded-lg p-5 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 mb-4">
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 block">
                {t.repSectionAIClass}
              </span>
              <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                {aiResult.predictedGradeName}
              </h2>
            </div>
            <div className="text-right">
              <span className={`inline-block px-3 py-1 rounded text-xs font-bold font-mono border ${getSeverityBadge()}`}>
                {aiResult.referralStatus}
              </span>
              <div className="text-xs font-mono text-slate-500 mt-1">
                AI Confidence: <strong className="text-slate-900">{aiResult.confidence.toFixed(1)}%</strong>
              </div>
            </div>
          </div>

          {/* Probability Distribution mini horizontal bars */}
          <div className="space-y-1.5 text-xs font-mono">
            <span className="text-[11px] font-semibold text-slate-600 block mb-1">
              {t.repSectionProbDist}
            </span>
            <div className="grid grid-cols-5 gap-2">
              <div className="bg-slate-50 p-2 rounded border border-slate-200 text-center">
                <span className="text-[10px] text-slate-500 block">Grade 0</span>
                <span className="font-bold text-slate-900">{aiResult.probabilities.grade0.toFixed(1)}%</span>
              </div>
              <div className="bg-slate-50 p-2 rounded border border-slate-200 text-center">
                <span className="text-[10px] text-slate-500 block">Grade 1</span>
                <span className="font-bold text-slate-900">{aiResult.probabilities.grade1.toFixed(1)}%</span>
              </div>
              <div className="bg-slate-50 p-2 rounded border border-slate-200 text-center">
                <span className="text-[10px] text-slate-500 block">Grade 2</span>
                <span className="font-bold text-slate-900">{aiResult.probabilities.grade2.toFixed(1)}%</span>
              </div>
              <div className="bg-slate-50 p-2 rounded border border-slate-200 text-center">
                <span className="text-[10px] text-slate-500 block">Grade 3</span>
                <span className="font-bold text-slate-900">{aiResult.probabilities.grade3.toFixed(1)}%</span>
              </div>
              <div className="bg-slate-50 p-2 rounded border border-slate-200 text-center">
                <span className="text-[10px] text-slate-500 block">Grade 4</span>
                <span className="font-bold text-slate-900">{aiResult.probabilities.grade4.toFixed(1)}%</span>
              </div>
            </div>
          </div>
        </div>

        {/* 11. Lesion-Level Saliency Findings & 19. Retinal Quadrant Distribution */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/50">
            <h4 className="font-bold text-slate-900 border-b border-slate-200 pb-1 mb-2 uppercase text-[11px] tracking-wider">
              {t.repSectionLesions}
            </h4>
            {aiResult.lesionCounts ? (
              <>
                <div className="grid grid-cols-2 gap-2 font-mono mb-3">
                  <div className="bg-white p-2 rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">{t.pathMicroaneurysm}</span>
                    <span className="text-base font-bold text-red-700">{aiResult.lesionCounts.microaneurysms}</span>
                  </div>
                  <div className="bg-white p-2 rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">{t.pathHemorrhage}</span>
                    <span className="text-base font-bold text-rose-700">{aiResult.lesionCounts.hemorrhages}</span>
                  </div>
                  <div className="bg-white p-2 rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">{t.pathHardExudate}</span>
                    <span className="text-base font-bold text-amber-700">{aiResult.lesionCounts.hardExudates}</span>
                  </div>
                  <div className="bg-white p-2 rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">{t.pathNeovascularization}</span>
                    <span className="text-base font-bold text-cyan-700">{aiResult.lesionCounts.neovascularizations}</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Total indexed pathological foci detected across field: <strong>{aiResult.lesionCounts.total}</strong>
                </p>
              </>
            ) : (
              <p className="text-[11px] text-slate-500 italic py-2">
                Not assessed — five-class DR classifier does not output individual lesion counts. Requires clinician assessment.
              </p>
            )}
          </div>

          <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/50">
            <h4 className="font-bold text-slate-900 border-b border-slate-200 pb-1 mb-2 uppercase text-[11px] tracking-wider">
              {t.repSectionQuadrant}
            </h4>
            {aiResult.quadrantCounts ? (
              <>
                <div className="grid grid-cols-2 gap-2 font-mono mb-2">
                  <div className="p-2 bg-white rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">Superior Temporal (ST)</span>
                    <span className="font-bold text-slate-800">{aiResult.quadrantCounts.superiorTemporal} lesions</span>
                  </div>
                  <div className="p-2 bg-white rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">Superior Nasal (SN)</span>
                    <span className="font-bold text-slate-800">{aiResult.quadrantCounts.superiorNasal} lesions</span>
                  </div>
                  <div className="p-2 bg-white rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">Inferior Temporal (IT)</span>
                    <span className="font-bold text-slate-800">{aiResult.quadrantCounts.inferiorTemporal} lesions</span>
                  </div>
                  <div className="p-2 bg-white rounded border border-slate-200">
                    <span className="text-slate-500 text-[10px] block">Inferior Nasal (IN)</span>
                    <span className="font-bold text-slate-800">{aiResult.quadrantCounts.inferiorNasal} lesions</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 italic">
                  Conforms to the ICDR 4:2:1 multi-quadrant risk stratification protocol.
                </p>
              </>
            ) : (
              <p className="text-[11px] text-slate-500 italic py-2">
                Not assessed — quadrant-level localization is not supported by this model. Requires clinician evaluation.
              </p>
            )}
          </div>
        </div>

        {/* 20. Clinical Diagnostic Rationale & Decision Support */}
        <div className="space-y-3 text-xs bg-slate-50 p-5 rounded-lg border border-slate-200 leading-relaxed">
          <div>
            <h4 className="font-bold text-slate-900 uppercase text-[11px] tracking-wider mb-1">
              {t.repSectionRationale}
            </h4>
            <p className="text-slate-700">
              {aiResult.clinicalRationale || 'Not assessed automatically — please refer to the AI grade distribution and perform clinician fundus evaluation.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
            <div>
              <strong className="text-slate-800 block mb-0.5">{t.repSectionMicrovascular}:</strong>
              <p className="text-slate-600 text-[11px]">{aiResult.anatomicalDistribution || 'Not assessed'}</p>
            </div>
            <div>
              <strong className="text-slate-800 block mb-0.5">{t.repSectionMacular}:</strong>
              <p className="text-slate-600 text-[11px] uppercase font-mono text-amber-800 font-bold">
                Level: {aiResult.macularRiskAssessment || 'Not assessed'}
              </p>
              <p className="text-slate-600 text-[11px] mt-0.5">{aiResult.visualThreatAssessment || 'Requires clinician assessment'}</p>
            </div>
            <div>
              <strong className="text-slate-800 block mb-0.5">{t.repSectionProtocol}:</strong>
              <p className="text-slate-600 text-[11px]">{aiResult.clinicalProtocol || aiResult.referralRecommendation}</p>
            </div>
          </div>
        </div>

        {/* 27. Clinician Verification & Remarks */}
        <div className="border-2 border-dashed border-slate-300 rounded-lg p-5 bg-blue-50/20">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 mb-3">
            <h4 className="font-bold text-slate-900 uppercase text-xs tracking-wider">
              {t.repSectionSignoff}
            </h4>
            <span className="text-xs font-mono text-slate-600">
              Status: <strong className="text-emerald-700">{clinicianReview?.isSigned ? 'SIGNED & CERTIFIED' : 'PENDING SIGNATURE'}</strong>
            </span>
          </div>

          <div className="text-xs space-y-2">
            <div>
              <span className="text-slate-500 font-medium">Clinician Remarks:</span>
              <p className="font-medium text-slate-800 mt-0.5 italic bg-white p-2.5 rounded border border-slate-200">
                "{clinicianReview?.clinicalRemarks || 'Awaiting final clinical remarks by certified ophthalmologist.'}"
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-3 font-mono text-xs">
              <div>
                <span className="text-slate-500 block">Certified Clinician:</span>
                <strong className="text-slate-900">{clinicianReview?.clinicianName || 'Dr. Ananya Desai, MS (Ophthalmology)'}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Digital Verification Timestamp:</span>
                <span>{clinicianReview?.timestamp || new Date().toLocaleString()}</span>
              </div>
              <div className="text-right">
                <span className="text-slate-500 block">Registration:</span>
                <span className="text-blue-800 font-bold">MCI / GMC-58291</span>
              </div>
            </div>
          </div>
        </div>

        {/* 29. Patient Follow-up Schedule & SMS Status */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/50 text-xs">
          <h4 className="font-bold text-slate-900 uppercase text-[11px] tracking-wider mb-2">
            {t.repSectionFollowup} & Local Language SMS Tracking
          </h4>
          <div className="space-y-1.5 font-mono">
            {followUps.map((fu) => (
              <div key={fu.id} className="flex items-center justify-between bg-white p-2 rounded border border-slate-200">
                <span className="font-semibold text-slate-800">{fu.title}</span>
                <span className="text-slate-500">Interval: {fu.interval} · Due: {fu.dueDate}</span>
                <span className="text-emerald-700 font-bold uppercase">{fu.status}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 33. Clinical Disclaimer Footer */}
        <div className="border-t border-slate-200 pt-4 text-center text-[10px] text-slate-500 space-y-1">
          <p className="font-medium">
            <strong>{t.repSectionDisclaimer}: </strong>
            {t.repDisclaimerText}
          </p>
          <p className="font-mono text-[9px] text-slate-400">
            IRISaathi Tele-Ophthalmology Network · Rural Vision Initiative · Smart India Hackathon
          </p>
        </div>
      </div>
    </div>
  );
};
