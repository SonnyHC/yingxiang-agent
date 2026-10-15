export type Mode = 'demo' | 'live';
export type Step = { id: string; title: string; status: 'done'; detail: string };
export type Reference = { title: string; url: string; note: string };
export type Report = {
  summary: string;
  quality: string[];
  findings: { region: string; observation: string; basis: string; uncertainty: string }[];
  differentials: { name: string; support: string; against: string; nextCheck: string }[];
  priorityReview: string[];
  questions: string[];
  limitations: string[];
  draft: string;
  references: Reference[];
};
export type Collaboration = {
  initial: { model: string; usesImage: boolean; summary: string; quality: string[]; findings: Report['findings']; limitations: string[] };
  review: { model: string; usesImage: boolean; agreements: string[]; disagreements: { topic: string; initial: string; review: string; action: string }[]; unresolved: string[] };
  isDemo: boolean;
};
export type ModelStatus = { role: 'vision' | 'review'; label: string; provider: string; model: string; configured: boolean; imageInput: boolean };
export type ServiceStatus = { configured: boolean; model: string; provider: string; requiresAccessCode: boolean; reason?: string; pipeline: 'single' | 'dual'; models: ModelStatus[]; dataRecipients: string[] };
export type Analysis = { mode: Mode; model: string; generatedAt: string; steps: Step[]; report: Report; collaboration?: Collaboration };
export type AnalyzeInput = {
  mode: Mode; caseId?: string; imageData?: string; clinicalContext: string; observations: string;
  bodyPart: string; projection: string; question: string; consent: boolean; accessCode?: string;
};
export type ChatInput = AnalyzeInput & { reportContext?: string; messages: { role: 'user' | 'assistant'; content: string }[] };
