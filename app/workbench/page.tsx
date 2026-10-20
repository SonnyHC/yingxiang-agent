import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requestSession } from '@/lib/auth-server';
import WorkbenchClient from './workbench-client';

export const dynamic = 'force-dynamic';

export default async function WorkbenchPage() {
  if (!await requestSession(await headers())) redirect('/?login=1');
  return <WorkbenchClient />;
}
