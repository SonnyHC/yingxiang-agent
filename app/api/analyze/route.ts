import { analyzeSchema, validateDemoInput, validateLiveInput } from '@/lib/validation';
import { demoAnalysis } from '@/lib/demo';
import { runAgent } from '@/lib/agent';
import { acquire, config, json, readBody, safeError } from '@/lib/server';
import { StudyReviewError } from '@/lib/study-review';
export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    const parsed = analyzeSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: '输入字段格式有误，请核对检查部位、侧别、图片数量与体位。' }, 400);
    const input = parsed.data;
    if (input.mode === 'demo') {
      validateDemoInput(input);
      return json(demoAnalysis(input.caseId || 'quality'));
    }
    validateLiveInput(input);
    const c = config();
    if (!c.configured) return json({ error: c.reason }, 503);
    release = acquire(request);
    return json(await runAgent(input, c));
  } catch (e) { return e instanceof StudyReviewError ? json(e.response(), e.status) : json({ error: safeError(e) }, 400); } finally { release?.(); }
}
