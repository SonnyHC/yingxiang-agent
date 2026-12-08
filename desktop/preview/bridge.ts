import type { Analysis, AnalysisProgress, AnalyzeInput, ChatInput, ServiceStatus, StudyReview } from '../../lib/contracts';
export { downloadReportFile as saveFile } from '../../lib/report-file';

type Options = { signal?: AbortSignal; onProgress?: (progress: AnalysisProgress) => void };
type Failure = { error: string; code?: string; status: number; studyReview?: StudyReview };
declare global {
  interface Window {
    workbenchPreview: {
      run: <T>(id: string, method: string, input: unknown) => Promise<{ data: T } | { failure: Failure }>;
      cancel: (id: string) => void;
      subscribe: (id: string, notify: (progress: AnalysisProgress) => void) => () => void;
    };
  }
}

async function run<T>(method: string, input: unknown, { signal, onProgress }: Options = {}): Promise<T> {
  signal?.throwIfAborted();
  const bridge = window.workbenchPreview;
  const id = crypto.randomUUID();
  const unsubscribe = onProgress && bridge.subscribe(id, onProgress);
  const cancel = () => bridge.cancel(id);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const response = await bridge.run<T>(id, method, input);
    signal?.throwIfAborted();
    if ('failure' in response) throw Object.assign(new Error(response.failure.error), response.failure);
    return response.data;
  } finally {
    signal?.removeEventListener('abort', cancel);
    unsubscribe?.();
  }
}

export const getStatus = () => run<ServiceStatus>('status', null);
export const analyze = (input: AnalyzeInput, options?: Options) => run<Analysis>('analyze', input, options);
export const chat = (input: ChatInput, options?: Options) => run<{ reply: string; mode: string; model: string; usesImage: boolean }>('chat', input, options);
export async function openExternal(url: string) {
  if (new URL(url).protocol === 'https:') window.open(url, '_blank', 'noopener,noreferrer');
}
