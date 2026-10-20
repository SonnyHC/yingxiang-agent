import { createLoginLimiter, isSameOrigin, issueSession, sessionCookie, verifyCredentials } from '@/lib/auth-core';
import { authConfig, authJson } from '@/lib/auth-server';

const limiter = createLoginLimiter();

async function credentials(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') throw new Error('Invalid content type');
  if (Number(request.headers.get('content-length') || 0) > 4096) throw new Error('Body too large');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing body');
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 4096) { await reader.cancel(); throw new Error('Body too large'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || typeof data.username !== 'string' || typeof data.password !== 'string'
    || !data.username.length || data.username.length > 128 || !data.password.length || data.password.length > 1024) throw new Error('Invalid credentials');
  return data as { username: string; password: string };
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return authJson({ error: '不允许跨站请求。' }, 403);
  const config = authConfig();
  if (!config) return authJson({ error: '登录服务尚未配置，请联系管理员。' }, 503);
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const retryAfter = limiter.take(ip);
  if (retryAfter) return authJson({ error: '尝试次数过多，请稍后再试。' }, 429, { 'Retry-After': String(retryAfter) });
  let input: { username: string; password: string };
  try { input = await credentials(request); } catch { return authJson({ error: '请填写有效的账号和密码。' }, 400); }
  try {
    if (!await verifyCredentials(config, input.username, input.password)) return authJson({ error: '账号或密码不正确，请重试。' }, 401);
    const token = await issueSession(config);
    limiter.clear(ip);
    return authJson({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, token) });
  } catch {
    // Never include runtime exceptions, credentials, or tokens in public responses.
    return authJson({ error: '登录服务暂不可用，请稍后重试。' }, 503);
  }
}
