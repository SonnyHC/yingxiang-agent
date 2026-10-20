import { config, json } from '@/lib/server';
import { publicStatus } from '@/lib/providers';
import { requireApiSession } from '@/lib/auth-server';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const denied = await requireApiSession(request);
  if (denied) return denied;
  const c = config();
  return json(publicStatus(c));
}
