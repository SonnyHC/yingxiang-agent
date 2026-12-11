import { env } from 'cloudflare:workers';
import { resolveConfig, type Environment } from './providers';
import { cancellationResponse } from './analysis-operation';
import { ModelRequestError } from './model-request-error';

export function config() {
  return resolveConfig(env as Environment);
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export async function readBody(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) throw new Error('不允许跨站请求。');
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Error('请求格式必须为 JSON。');
  if (Number(request.headers.get('content-length') || 0) > 12_000_000) throw new Error('请求过大，请上传更小的图像。');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('请求内容为空。');
  const chunks: Uint8Array[] = []; let total = 0;
  while (true) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > 12_000_000) { await reader.cancel(); throw new Error('请求过大，请上传更小的图像。'); } chunks.push(value); }
  const merged = new Uint8Array(total); let offset = 0; for (const c of chunks) { merged.set(c, offset); offset += c.length; }
  try { return JSON.parse(new TextDecoder().decode(merged)); } catch { throw new Error('请求内容不是有效 JSON。'); }
}

// Best-effort abuse protection for public requests in this Worker isolate.
// This is deliberately not described as a global quota.
const inflight = new Map<string, { busy: number; count: number; reset: number }>();
class AnalysisBusyError extends Error {}

export function acquire(request: Request) {
  const addressHeader = process.env.VERCEL === '1' ? 'x-vercel-forwarded-for' : 'cf-connecting-ip';
  const key = request.headers.get(addressHeader) || 'local';
  const now = Date.now();
  if (inflight.size > 500) for (const [k, v] of inflight) if (v.reset < now && v.busy === 0) inflight.delete(k);
  const previous = inflight.get(key);
  const bucket = previous || { busy: 0, count: 0, reset: now + 60_000 };
  if (bucket.reset <= now) { bucket.count = 0; bucket.reset = now + 60_000; }
  if (bucket.busy >= 2 || bucket.count >= 8) throw new AnalysisBusyError('当前连接的阅片请求较多，请稍后再试。');
  bucket.busy++; bucket.count++; inflight.set(key, bucket);
  return () => { bucket.busy = Math.max(0, bucket.busy - 1); };
}

export function analysisApiError(error: unknown): { error: string; status: number; code?: string } {
  const cancelled = cancellationResponse(error);
  if (cancelled) return { ...cancelled, status: cancelled.code === 'ANALYSIS_TIMEOUT' ? 504 : 499 };
  if (error instanceof AnalysisBusyError) return { error: error.message, code: 'ANALYSIS_BUSY', status: 429 };
  if (error instanceof ModelRequestError) return { error: error.message, code: error.code, status: error.status };
  return { error: error instanceof Error ? error.message : '服务暂不可用，请稍后重试。', status: 400 };
}
