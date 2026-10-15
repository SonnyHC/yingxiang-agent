import { config, json } from '@/lib/server';
import { publicStatus } from '@/lib/providers';
export const dynamic = 'force-dynamic';
export async function GET() {
  const c = config();
  return json(publicStatus(c));
}
