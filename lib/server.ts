import { env } from 'cloudflare:workers';

type Secrets = { DEEPSEEK_API_KEY?: string; DEEPSEEK_MODEL?: string; REVIEW_ACCESS_CODE?: string };
export function config() {
  const e = env as Secrets;
  const apiKey = e.DEEPSEEK_API_KEY?.trim() || '';
  const code = e.REVIEW_ACCESS_CODE?.trim() || '';
  const model = e.DEEPSEEK_MODEL?.trim() || 'deepseek-flash';
  const validModel = model === 'deepseek-flash';
  return { apiKey, code, model, configured: !!apiKey && code.length >= 16 && validModel, reason: !apiKey ? '等待团队配置 DeepSeek API；教学流程可直接体验。' : code.length < 16 ? '等待团队配置评审体验口令。' : !validModel ? '本原型需要支持图像的 deepseek-flash 模型。' : undefined };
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

export async function authorized(given: string | undefined, expected: string) {
  if (!given || !expected) return false;
  const encode = (v: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  const [a, b] = await Promise.all([encode(given), encode(expected)]);
  const aa = new Uint8Array(a), bb = new Uint8Array(b); let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

// Best-effort abuse protection in this Worker isolate. The reviewer secret is the
// primary access boundary; this is deliberately not described as a global quota.
const inflight = new Map<string, { busy: number; count: number; reset: number }>();
export function acquire(request: Request) {
  const key = request.headers.get('cf-connecting-ip') || 'local';
  const now = Date.now();
  if (inflight.size > 500) for (const [k, v] of inflight) if (v.reset < now && v.busy === 0) inflight.delete(k);
  const previous = inflight.get(key);
  const bucket = previous || { busy: 0, count: 0, reset: now + 60_000 };
  if (bucket.reset <= now) { bucket.count = 0; bucket.reset = now + 60_000; }
  if (bucket.busy >= 2 || bucket.count >= 8) throw new Error('请求较多，请稍后再试。');
  bucket.busy++; bucket.count++; inflight.set(key, bucket);
  return () => { bucket.busy = Math.max(0, bucket.busy - 1); };
}

export function safeError(error: unknown) {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return '模型请求超时，本次未生成结果，请稍后重试。';
  return error instanceof Error ? error.message : '服务暂不可用，请稍后重试。';
}
