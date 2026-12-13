export type Mode = 'demo' | 'live';
export type Step = { id: string; title: string; status: 'done'; detail: string };
export type Reference = { title: string; url: string; note: string };
// Omit imageId for the whole study. A view-specific draft follows the image
// identifier through reordering and projection correction.
export type PhysicianDraft = { imageId?: string; text: string };
export type DraftComparison = { imageId?: string; agreements: string[]; discrepancies: string[]; omissions: string[] };
export type Report = {
  summary: string;
  quality: string[];
  findings: { region: string; observation: string; basis: string; uncertainty: string }[];
  differentials: { name: string; support: string; against: string; nextCheck: string }[];
  priorityReview: string[];
  questions: string[];
  limitations: string[];
  draft: string;
  draftComparison?: DraftComparison[];
  references: Reference[];
};
export type Collaboration = {
  initial: { model: string; usesImage: boolean; summary: string; quality: string[]; findings: Report['findings']; limitations: string[] };
  review: { model: string; usesImage: boolean; agreements: string[]; disagreements: { topic: string; initial: string; review: string; action: string }[]; unresolved: string[] };
  isDemo: boolean;
};
export type ModelStatus = { role: 'vision' | 'review'; label: string; provider: string; model: string; configured: boolean; imageInput: boolean };
export type ServiceStatus = { configured: boolean; model: string; provider: string; requiresAccessCode: false; reason?: string; pipeline: 'single' | 'dual'; models: ModelStatus[]; dataRecipients: string[] };
// The application sets outputStyle after deterministically merging every review
// action and unresolved issue into priorityReview. Older responses omit it; raw review
// records remain available in collaboration for detail views and full exports.
export type Analysis = { mode: Mode; model: string; generatedAt: string; outputStyle?: 'concise'; steps: Step[]; report: Report; collaboration?: Collaboration; study?: ResolvedStudy };
export type RadiographInput = { id: string; data: string; projection: string };
export type StudySelection = { bodyPart: string; anatomy: string; laterality: string };
export type ResolvedStudy = StudySelection & { projection: string; images: { id: string; projection: string }[]; source: 'model' | 'user' };
export type AnalysisProgress = {
  stage: 'input' | 'study-review' | 'vision' | 'checklist' | 'reference' | 'review';
  status: 'running' | 'done'; label: string; detail: string; model?: string; elapsedMs: number;
};
export type AnalysisStreamEvent =
  | { type: 'progress'; progress: AnalysisProgress }
  | { type: 'result'; analysis: Analysis }
  | { type: 'error'; error: string; status?: number; code?: string; studyReview?: StudyReview };
export type StudyImageReview = {
  id: string; bodyPart: string; anatomy: string; projection: string; laterality: string;
  ordinaryRadiograph: boolean | null; readable: boolean | null;
  needsConfirmation: boolean; reason: string;
};
export type StudyReview = {
  status: 'needs_confirmation' | 'rejected'; reason: string;
  images: StudyImageReview[]; suggestedStudy?: StudySelection;
};
export type AnalyzeInput = {
  mode: Mode; caseId?: string; imageData?: string; clinicalContext: string; observations: string;
  physicianDrafts?: PhysicianDraft[];
  bodyPart: string; projection: string; question: string;
  anatomy?: string; laterality?: string; images?: RadiographInput[]; studyConfirmed?: boolean; autoDetectStudy?: boolean;
};
// The ellipse's bounding box in untransformed image space, normalized to [0, 1].
export type ChatRegion = { id: number; imageId: string; x: number; y: number; width: number; height: number };
export type ChatInput = AnalyzeInput & {
  intent?: 'ask' | 'teach'; region?: ChatRegion;
  reportContext?: string; messages: { role: 'user' | 'assistant'; content: string }[];
};
export type ChatResult = {
  reply: string; mode: Mode; model: string; usesImage: boolean;
  study?: ResolvedStudy; initial?: Collaboration['initial'];
};
