import WebWorkbench from './web-workbench';

export const dynamic = 'force-dynamic';

export default function WorkbenchPage() {
  const analysisBodyLimit = process.env.VERCEL === '1' && process.env.VERCEL_SUPPORT_LARGE_REQUEST_BODY !== '1'
    ? 4_500_000 : undefined;
  return <WebWorkbench analysisBodyLimit={analysisBodyLimit} />;
}
