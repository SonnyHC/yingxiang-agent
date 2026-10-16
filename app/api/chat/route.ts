import { chatSchema, validateDemoInput, validateLiveInput } from '@/lib/validation';
import { demoReply } from '@/lib/demo';
import { runChat } from '@/lib/agent';
import { acquire, config, json, readBody, safeError } from '@/lib/server';
import { StudyReviewError } from '@/lib/study-review';
export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    const parsed = chatSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: '对话格式有误，单次最多保留 16 条消息，每条不超过 6000 字。' }, 400);
    const input = parsed.data;
    if (input.messages.at(-1)?.role !== 'user') return json({ error: '请填写本轮问题。' }, 400);
    if (input.mode === 'demo') {
      validateDemoInput(input);
      return json({ reply: demoReply(input.caseId || 'quality', input.messages.at(-1)!.content), mode: 'demo', model: '预设教学流程（未调用模型）', usesImage: false });
    }
    validateLiveInput(input);
    const c = config();
    if (!c.configured) return json({ error: c.reason }, 503);
    release = acquire(request);
    return json(await runChat(input, c));
  } catch (e) { return e instanceof StudyReviewError ? json(e.response(), e.status) : json({ error: safeError(e) }, 400); } finally { release?.(); }
}
