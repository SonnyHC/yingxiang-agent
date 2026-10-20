import { authConfig, authJson, requestSession } from '@/lib/auth-server';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  if (!authConfig()) return authJson({ error: '登录服务尚未配置，请联系管理员。' }, 503);
  const session = await requestSession(request.headers);
  return session
    ? authJson({ authenticated: true, expiresAt: session.expiresAt })
    : authJson({ authenticated: false }, 401);
}
