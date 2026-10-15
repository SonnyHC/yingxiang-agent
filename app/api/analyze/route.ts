import { analyzeSchema, validateLiveInput } from '@/lib/validation';
import { demoAnalysis } from '@/lib/demo';
import { runAgent } from '@/lib/agent';
import { acquire, authorized, config, json, readBody, safeError } from '@/lib/server';
export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    const parsed = analyzeSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: '输入字段格式有误，请检查长度与所选模式。' }, 400);
    const input = parsed.data;
    if (input.mode === 'demo') {
      if (input.imageData) return json({ error: '教学模式不分析上传图像，请切换模型模式。' }, 400);
      return json(demoAnalysis(input.caseId || 'quality'));
    }
    const c = config();
    if (!c.configured) return json({ error: c.reason }, 503);
    if (!await authorized(input.accessCode, c.code)) return json({ error: '评审体验口令不正确，请向项目团队获取。' }, 401);
    validateLiveInput(input);
    release = acquire(request);
    return json(await runAgent(input, c));
  } catch (e) { return json({ error: safeError(e) }, 400); } finally { release?.(); }
}
