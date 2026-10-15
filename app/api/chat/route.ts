import { chatSchema, validateLiveInput } from '@/lib/validation';
import { demoReply } from '@/lib/demo';
import { runChat } from '@/lib/agent';
import { acquire, authorized, config, json, readBody, safeError } from '@/lib/server';
export async function POST(request: Request) {
  let release: (() => void) | undefined;
  try {
    const parsed = chatSchema.safeParse(await readBody(request));
    if (!parsed.success) return json({ error: '对话格式有误，单次最多保留 16 条消息，每条不超过 6000 字。' }, 400);
    const input = parsed.data;
    if (input.messages.at(-1)?.role !== 'user') return json({ error: '请填写本轮问题。' }, 400);
    if (input.mode === 'demo') {
      if (input.imageData) return json({ error: '教学模式不分析上传图像。' }, 400);
      return json({ reply: demoReply(input.caseId || 'quality', input.messages.at(-1)!.content), mode: 'demo', model: '预设教学流程（未调用模型）' });
    }
    const c = config();
    if (!c.configured) return json({ error: c.reason }, 503);
    if (!await authorized(input.accessCode, c.code)) return json({ error: '评审体验口令不正确，请向项目团队获取。' }, 401);
    validateLiveInput(input);
    release = acquire(request);
    return json(await runChat(input, c));
  } catch (e) { return json({ error: safeError(e) }, 400); } finally { release?.(); }
}
