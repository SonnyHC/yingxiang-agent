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
export type Analysis = { mode: Mode; model: string; generatedAt: string; steps: Step[]; report: Report };
export type AnalyzeInput = {
  mode: Mode; caseId?: string; imageData?: string; clinicalContext: string; observations: string;
  bodyPart: string; projection: string; question: string; consent: boolean; accessCode?: string;
};
export type ChatInput = AnalyzeInput & { reportContext?: string; messages: { role: 'user' | 'assistant'; content: string }[] };
