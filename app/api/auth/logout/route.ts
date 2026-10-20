import { isSameOrigin, sessionCookie } from '@/lib/auth-core';
import { authJson } from '@/lib/auth-server';

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return authJson({ error: '不允许跨站请求。' }, 403);
  return authJson({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, '', true) });
}
