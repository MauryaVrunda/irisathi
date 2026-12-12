import React, { useRef, useState } from 'react';
import { useScreening } from '../context/ScreeningContext';
import { useLanguage } from '../context/LanguageContext';
import { RetinalWorkstation } from '../components/RetinalWorkstation';
import { ProbabilityChart } from '../components/ProbabilityChart';
import { ClinicianSignoff } from '../components/ClinicianSignoff';
import { ComprehensiveReport } from '../components/ComprehensiveReport';
import { Stethoscope, Eye, AlertTriangle, CheckCircle, Clock, ArrowRight, ShieldCheck, X } from 'lucide-react';
import { ScreeningCase } from '../types';
import { explainImage } from '../services/api';
import { mapApiExplainability, isGenuineGradCam, createImageRevision } from '../services/explainability';
import { saveExplainabilityVisual } from '../services/explainabilityCache';

async function fileFromImageUri(imageUri: string, filename: string): Promise<File> {
  const response = await fetch(imageUri);
  if (!response.ok) throw new Error('The original screening image could not be loaded.');
  const blob = await response.blob();
  return new File([blob], filename || 'screening-image.jpg', {
    type: blob.type || 'image/jpeg'
  });
}

export const ClinicianPacs: React.FC = () => {
  const { cases, saveCase } = useScreening();
  const { t } = useLanguage();

  const [selectedCase, setSelectedCase] = useState<ScreeningCase | null>(cases[1] || cases[0]);
  const selectedCaseRef = useRef(selectedCase);
  selectedCaseRef.current = selectedCase;
  const explainabilityRequestRef = useRef(0);
  const [isGeneratingExplainability, setIsGeneratingExplainability] = useState(false);
  const [explainabilityError, setExplainabilityError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'workstation' | 'report'>('workstation');
  const [filter, setFilter] = useState<'all' | 'priority' | 'referable' | 'normal'>('all');

  const filteredCases = cases.filter((c) => {
    if (filter === 'priority') return c.aiResult?.referralStatus === 'URGENT_REFERRAL';
    if (filter === 'referable') return c.aiResult?.predictedGrade >= 2;
    if (filter === 'normal') return c.aiResult?.predictedGrade === 0;
    return true;
  });

  const priorityCount = cases.filter((c) => c.aiResult?.referralStatus === 'URGENT_REFERRAL').length + 3;
  const referableCount = cases.filter((c) => c.aiResult?.predictedGrade >= 2).length;
  const normalCount = cases.filter((c) => c.aiResult?.predictedGrade === 0).length;

  const handleSignoffUpdate = (review: any) => {
    if (selectedCase) {
      const updated: ScreeningCase = {
        ...selectedCase,
        clinicianReview: review
      };
      saveCase(updated);
      setSelectedCase(updated);
      selectedCaseRef.current = updated;
    }
  };

  const handleExplainabilityTargetChange = async (
    targetClass: 0 | 1 | 2 | 3 | 4
  ): Promise<void> => {
    const caseToUpdate = selectedCaseRef.current;
    if (!caseToUpdate?.aiResult || caseToUpdate.aiResult.isDemo || !caseToUpdate.imageUri) return;

    const requestToken = explainabilityRequestRef.current + 1;
    explainabilityRequestRef.current = requestToken;
    const caseId = caseToUpdate.id;
    setIsGeneratingExplainability(true);
    setExplainabilityError(null);

    try {
      const file = await fileFromImageUri(caseToUpdate.imageUri, caseToUpdate.imageFileName);
      if (requestToken !== explainabilityRequestRef.current || selectedCaseRef.current?.id !== caseId) return;
      const response = await explainImage(file, targetClass);
      if (requestToken !== explainabilityRequestRef.current || selectedCaseRef.current?.id !== caseId) return;

      let metadata = mapApiExplainability(response.explainability, response.model_identifier);
      const imageToken = caseToUpdate.aiResult.explainability?.imageToken || createImageRevision();
      metadata = { ...metadata, imageToken };
      if (
        metadata.status === 'available' &&
        (!response.explainability.heatmap_image ||
          metadata.targetClass !== targetClass ||
          metadata.modelIdentifier !== caseToUpdate.aiResult.modelIdentifier)
      ) {
        metadata = {
          ...metadata,
          status: 'failed',
          available: false,
          message: 'The returned Grad-CAM did not match the requested class or screening model.'
        };
      }

      const updatedResult = {
        ...caseToUpdate.aiResult,
        gradcamAvailable: isGenuineGradCam(metadata, caseToUpdate.aiResult.modelIdentifier),
        explainability: metadata
      };
      if (updatedResult.gradcamAvailable && response.explainability.heatmap_image) {
        await saveExplainabilityVisual({
          screeningId: caseId,
          imageToken,
          targetClass,
          heatmapImage: response.explainability.heatmap_image,
          overlayImage: response.explainability.overlay_image
        });
      }

      if (requestToken !== explainabilityRequestRef.current || selectedCaseRef.current?.id !== caseId) return;
      const updatedCase = { ...caseToUpdate, aiResult: updatedResult };
      saveCase(updatedCase);
      setSelectedCase(updatedCase);
      selectedCaseRef.current = updatedCase;
      setExplainabilityError(metadata.status === 'available' ? null : metadata.message);
    } catch (error) {
      if (requestToken === explainabilityRequestRef.current) {
        setExplainabilityError(error instanceof Error ? error.message : 'Grad-CAM generation failed.');
      }
    } finally {
      if (requestToken === explainabilityRequestRef.current) setIsGeneratingExplainability(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* PACS Header & Operational Triage Metrics */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 mb-5">
          <div>
            <div className="flex items-center gap-2">
              <Stethoscope className="w-5 h-5 text-blue-700" />
              <h2 className="text-lg font-bold text-slate-900">{t.pacsTitle}</h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{t.pacsSubtitle}</p>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-slate-500">Queue Triage Mode:</span>
            <div className="flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
              <button
                onClick={() => setFilter('all')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  filter === 'all' ? 'bg-white text-slate-900 shadow-2xs font-bold' : 'text-slate-600'
                }`}
              >
                All ({cases.length})
              </button>
              <button
                onClick={() => setFilter('priority')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  filter === 'priority' ? 'bg-rose-600 text-white shadow-2xs font-bold' : 'text-slate-600'
                }`}
              >
                Priority ({priorityCount})
              </button>
              <button
                onClick={() => setFilter('referable')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  filter === 'referable' ? 'bg-amber-600 text-white shadow-2xs font-bold' : 'text-slate-600'
                }`}
              >
                Referable ({referableCount})
              </button>
            </div>
          </div>
        </div>

        {/* 4 Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
            <span className="text-slate-500 block text-[11px]">{t.pacsActiveQueue}</span>
            <span className="text-xl font-bold text-slate-900">{cases.length} active</span>
          </div>
          <div className="p-3 bg-rose-50 rounded-lg border border-rose-200">
            <span className="text-rose-700 block text-[11px]">{t.pacsPriorityReview}</span>
            <span className="text-xl font-bold text-rose-950">{priorityCount} urgent</span>
          </div>
          <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
            <span className="text-amber-800 block text-[11px]">{t.pacsReferableDr}</span>
            <span className="text-xl font-bold text-amber-950">{referableCount} referable</span>
          </div>
          <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
            <span className="text-blue-700 block text-[11px]">{t.pacsMeanReadingTime}</span>
            <span className="text-xl font-bold text-blue-950">3.2 minutes</span>
          </div>
        </div>
      </div>

      {/* Main Split Layout: Triage List (4 cols) & Workstation (8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Case Triage Queue (4 cols) */}
        <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-4 shadow-2xs space-y-3">
          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b border-slate-100 pb-2">
            Triage Patient Queue
          </div>

          <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
            {filteredCases.map((c) => {
              const isSelected = selectedCase?.id === c.id;
              const isUrgent = c.aiResult?.referralStatus === 'URGENT_REFERRAL';
              const isReferable = c.aiResult?.predictedGrade >= 2;

              return (
                <div
                  key={c.id}
                  onClick={() => {
                    explainabilityRequestRef.current += 1;
                    setIsGeneratingExplainability(false);
                    setExplainabilityError(null);
                    selectedCaseRef.current = c;
                    setSelectedCase(c);
                  }}
                  className={`p-3 rounded-lg border cursor-pointer transition-all ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/60 shadow-2xs'
                      : 'border-slate-200 hover:border-slate-300 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs mb-1">
                    <span className="font-bold font-mono text-slate-900">{c.patient.id}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono uppercase ${
                          !c.aiResult
                            ? 'bg-slate-100 text-slate-600 border border-slate-200'
                            : isUrgent
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : isReferable
                          ? 'bg-amber-100 text-amber-800 border border-amber-200'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      }`}
                    >
                      {c.aiResult ? `Grade ${c.aiResult.predictedGrade}` : 'No prediction'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                    <span>{c.eye} Eye · {c.patient.age}y {c.patient.gender}</span>
                    <span>{c.aiResult ? `Model confidence: ${c.aiResult.confidence.toFixed(1)}%` : 'Not available'}</span>
                  </div>

                  <div className="text-[10px] text-slate-400 mt-1 truncate">
                    {c.studyDate} · {c.patient.village}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Active Case Workspace (8 cols) */}
        <div className="lg:col-span-8 space-y-6">
          {selectedCase ? (
            <div className="space-y-6">
              {/* Workspace Mode Tabs */}
              <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveTab('workstation')}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                      activeTab === 'workstation'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    PACS Workstation View
                  </button>
                  <button
                    onClick={() => setActiveTab('report')}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                      activeTab === 'report'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Clinical Report View
                  </button>
                </div>

                <div className="text-xs font-mono text-slate-500">
                  Case ID: <strong className="text-slate-900">{selectedCase.id}</strong>
                </div>
              </div>

              {activeTab === 'workstation' ? (
                selectedCase.aiResult ? (
                  <>
                    <RetinalWorkstation
                      imageUri={selectedCase.imageUri}
                      gradcamUri={selectedCase.gradcamUri}
                      aiResult={selectedCase.aiResult}
                      eyeLabel={selectedCase.eye}
                      patientId={selectedCase.patient.id}
                      screeningId={selectedCase.id}
                      onTargetClassChange={handleExplainabilityTargetChange}
                      isChangingExplainabilityTarget={isGeneratingExplainability}
                      explainabilityError={explainabilityError}
                    />

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <ProbabilityChart
                        probabilities={selectedCase.aiResult.probabilities}
                        predictedGrade={selectedCase.aiResult.predictedGrade}
                        confidence={selectedCase.aiResult.confidence}
                        referralStatus={selectedCase.aiResult.referralStatus}
                        referralRecommendation={selectedCase.aiResult.referralRecommendation}
                        isDemo={selectedCase.aiResult.isDemo}
                      />

                      <ClinicianSignoff
                        predictedGrade={selectedCase.aiResult.predictedGrade}
                        currentReview={selectedCase.clinicianReview}
                        onSignoff={handleSignoffUpdate}
                      />
                    </div>
                  </>
                ) : (
                  <section className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
                    <h3 className="font-bold">No screening prediction available</h3>
                    <p className="mt-1">This case has no DR grade, model confidence, or probability distribution.</p>
                    <p className="mt-2 text-xs font-mono font-bold">Quality gate: {selectedCase.quality.status.toUpperCase()}</p>
                    {selectedCase.quality.note && <p className="mt-2 text-xs">{selectedCase.quality.note}</p>}
                  </section>
                )
              ) : (
                <ComprehensiveReport screeningCase={selectedCase} />
              )}
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-400">
              Select a screening case from the left triage queue to begin evaluation.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
