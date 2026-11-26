import { Channel, invoke } from '@tauri-apps/api/core';
import type { Analysis, AnalysisProgress, AnalyzeInput, ChatInput, ServiceStatus, StudyReview } from '../lib/contracts';

type Options = { signal?: AbortSignal; onProgress?: (p: AnalysisProgress) => void };
type Event = { type: 'ready' } | { type: 'progress'; progress: AnalysisProgress };
type Result<T> = { type: 'result'; data: T } | { type: 'error'; error: string; status: number; code?: string; studyReview?: StudyReview };

async function request<T>(method: string, input: unknown, { signal, onProgress }: Options = {}): Promise<T> {
  signal?.throwIfAborted();
  const id = crypto.randomUUID();
  const events = new Channel<Event>();
  let ready = false;
  const cancel = () => { if (ready) void invoke('cancel_operation', { id }).catch(() => {}); };
  events.onmessage = event => {
    if (event.type === 'ready') { ready = true; if (signal?.aborted) cancel(); }
    else if (!signal?.aborted) onProgress?.(event.progress);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await invoke<Result<T>>('run_operation', { id, method, input, events });
    signal?.throwIfAborted();
    if (result.type === 'error') throw Object.assign(new Error(result.error), { status: result.status, code: result.code, studyReview: result.studyReview });
    return result.data;
  } catch (error) {
    if (typeof error === 'string') throw new Error(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export const getStatus = () => request<ServiceStatus>('status', null);
export const analyze = (input: AnalyzeInput, options?: Options) => request<Analysis>('analyze', input, options);
export const chat = (input: ChatInput, options?: Options) => request<{ reply: string; mode: string; model: string; usesImage: boolean }>('chat', input, options);
export const openExternal = (url: string) => invoke<void>('open_external', { url });
export const saveFile = (suggestedName: string, bytes: Uint8Array) =>
  invoke<boolean>('save_file', bytes, { headers: { 'x-report-filename': encodeURIComponent(suggestedName) } });
