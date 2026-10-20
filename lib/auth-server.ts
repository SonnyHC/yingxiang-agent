import { env } from 'cloudflare:workers';
import { loginConfig, sessionFromCookie, verifySession } from './auth-core';

export function authConfig() {
  return loginConfig(env as Record<string, unknown>);
}

export function authJson(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0, must-revalidate', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

export async function requestSession(requestHeaders: Headers) {
  const config = authConfig();
  return config ? verifySession(config, sessionFromCookie(requestHeaders.get('cookie'))) : null;
}

export async function requireApiSession(request: Request) {
  if (!authConfig()) return authJson({ error: '登录服务尚未配置，请联系管理员。' }, 503);
  if (!await requestSession(request.headers)) return authJson({ error: '请先登录。', code: 'AUTH_REQUIRED' }, 401);
  return null;
}
