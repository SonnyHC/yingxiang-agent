import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requestSession } from '@/lib/auth-server';
import WebWorkbench from './web-workbench';

export const dynamic = 'force-dynamic';

export default async function WorkbenchPage() {
  if (!await requestSession(await headers())) redirect('/?login=1');
  const analysisBodyLimit = process.env.VERCEL === '1' && process.env.VERCEL_SUPPORT_LARGE_REQUEST_BODY !== '1'
    ? 4_500_000 : undefined;
  return <WebWorkbench analysisBodyLimit={analysisBodyLimit} />;
}
