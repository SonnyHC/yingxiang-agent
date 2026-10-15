import { config, json } from '@/lib/server';
export const dynamic = 'force-dynamic';
export async function GET() {
  const c = config();
  return json({ configured: c.configured, model: c.model, provider: 'DeepSeek', requiresAccessCode: true, reason: c.reason });
}
