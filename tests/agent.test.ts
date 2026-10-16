import test from 'node:test';
import assert from 'node:assert/strict';
import { demoAnalysis, demoReply } from '../lib/demo';
import { runAgent, runChat } from '../lib/agent';
import { analyzeSchema, assertImage, validateLiveInput, reportSchema } from '../lib/validation';
import type { AnalyzeInput } from '../lib/contracts';
import { officialBaseUrl, publicStatus, resolveConfig, type Environment } from '../lib/providers';

const input: AnalyzeInput = { mode: 'live', clinicalContext: '教学材料', observations: '人工观察待复核', bodyPart: '胸部', projection: 'PA', question: '', consent: true };
const config = { apiKey: 'unit-test-secret-never-a-real-key', model: 'deepseek-flash' };
const completion = (message: unknown, finish_reason = 'stop') => Response.json({ choices: [{ message, finish_reason }] });
const tool = (name: string) => ({ role: 'assistant', content: null, tool_calls: [{ id: name + '-id', type: 'function', function: { name, arguments: name === 'lookup_reference' ? '{"topic":"胸片局限"}' : '{}' } }] });

test('teaching reports are explicitly text-only and do not change across user state', () => {
  for (const id of ['quality', 'opacity', 'priority']) {
    const result = demoAnalysis(id);
    assert.equal(result.mode, 'demo');
    assert.match(result.model, /未调用模型/);
    assert.match(result.report.limitations.join(' '), /未进行图像推理/);
    assert.equal(result.collaboration?.isDemo, true);
    assert.equal(result.collaboration?.initial.usesImage, false);
    assert.equal(result.collaboration?.review.usesImage, false);
    assert.match(result.collaboration!.initial.model, /未调用模型/);
    assert.match(demoReply(id, '能确定诊断吗'), /未进行图像推理/);
    result.report.quality.push('modified');
    assert.ok(!demoAnalysis(id).report.quality.includes('modified'));
  }
  assert.throws(() => demoAnalysis('unknown'));
});

const pixelInput = { ...input, imageData: 'data:image/png;base64,iVBORw0KGgo=' };
const dualConfig = (extra: Environment = {}) => resolveConfig({ MODEL_PIPELINE: 'dual', VISION_PROVIDER: 'qwen', VISION_API_KEY: 'fixture-vision-key', REVIEW_PROVIDER: 'deepseek', REVIEW_API_KEY: 'fixture-review-key', ...extra });
const observed = () => {
  const r = demoAnalysis('quality').report;
  return { applicable: true, summary: r.summary, quality: r.quality, findings: r.findings, limitations: r.limitations };
};
const reviewed = () => ({ ...demoAnalysis('quality').report, review: { agreements: ['投照条件待核实'], disagreements: [{ topic: '心影宽度', initial: '可能显宽', review: '无法从资料确定原因', action: '医师核实原始片' }], unresolved: ['缺少既往片'] } });
const sequenceReply = (index: number) => index === 1 ? completion({ content: JSON.stringify(observed()) }) : index === 2 ? completion(tool('get_review_checklist')) : index === 3 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(reviewed()) });

test('legacy configuration still resolves a single DeepSeek model without exposing secrets', () => {
  const c = resolveConfig({ DEEPSEEK_API_KEY: 'legacy-secret' });
  assert.equal(c.configured, true); assert.equal(c.pipeline, 'single'); assert.equal(c.vision.model, 'deepseek-flash');
  const status = publicStatus(c);
  assert.equal(status.models.length, 1); assert.equal(status.models[0].role, 'vision');
  assert.deepEqual(status.dataRecipients, ['DeepSeek']);
  assert.ok(!JSON.stringify(status).includes('legacy-secret'));
});

test('public access needs only model configuration and never exposes API keys', () => {
  const c = dualConfig();
  assert.equal(c.configured, true);
  const status = publicStatus(c);
  assert.equal(status.requiresAccessCode, false);
  assert.ok(!JSON.stringify(status).includes('fixture-vision-key'));
  assert.ok(!JSON.stringify(status).includes('fixture-review-key'));
  assert.equal(dualConfig({ VISION_API_KEY: '' }).configured, false);
  assert.ok(analyzeSchema.safeParse(input).success);
  const legacy = analyzeSchema.parse({ ...input, accessCode: 'obsolete-value' });
  assert.equal(legacy.accessCode, undefined);
});

test('provider fallback keys never cross vendors or reuse another role secret', () => {
  const c = resolveConfig({ MODEL_PIPELINE: 'dual', VISION_PROVIDER: 'qwen', DEEPSEEK_API_KEY: 'deepseek-only' });
  assert.equal(c.vision.apiKey, ''); assert.equal(c.vision.configured, false); assert.equal(c.review?.apiKey, 'deepseek-only');
  assert.equal(c.configured, false);
  const d = dualConfig({ VISION_API_KEY: '', REVIEW_API_KEY: '', DEEPSEEK_API_KEY: 'vendor-d', DASHSCOPE_API_KEY: 'vendor-q' });
  assert.equal(d.vision.apiKey, 'vendor-q'); assert.equal(d.review?.apiKey, 'vendor-d');
  const e = dualConfig({ VISION_PROVIDER: 'deepseek', REVIEW_API_KEY: '' });
  assert.equal(e.review?.apiKey, '');
});

test('only official HTTPS endpoints are allowed and unsupported image/thinking configurations fail closed', () => {
  assert.equal(officialBaseUrl('qwen', 'https://workspace-123.ap-northeast-1.maas.aliyuncs.com/compatible-mode/v1/'), 'https://workspace-123.ap-northeast-1.maas.aliyuncs.com/compatible-mode/v1');
  for (const endpoint of ['http://api.deepseek.com', 'https://api.deepseek.com.attacker.test', 'https://user:password@api.deepseek.com', 'https://api.deepseek.com/?key=x', 'https://api.deepseek.com/other', 'https://api.deepseek.com:8443']) assert.throws(() => officialBaseUrl('deepseek', endpoint), /官方|HTTPS/);
  assert.throws(() => officialBaseUrl('qwen', 'https://api.deepseek.com/compatible-mode/v1'));
  assert.throws(() => officialBaseUrl('qwen', 'https://evil.example/compatible-mode/v1'));
  assert.equal(dualConfig({ REVIEW_MODEL: 'deepseek-v4-pro', REVIEW_IMAGE_INPUT: 'true' }).configured, false);
  assert.equal(dualConfig({ REVIEW_MODEL: 'deepseek-v4-pro', REVIEW_IMAGE_INPUT: 'false' }).configured, true);
  assert.equal(dualConfig({ REVIEW_MODEL: 'deepseek-pro', REVIEW_IMAGE_INPUT: 'false' }).configured, false);
  assert.equal(dualConfig({ REVIEW_PROVIDER: 'qwen', REVIEW_THINKING: 'true' }).configured, false);
  assert.equal(dualConfig({ REVIEW_IMAGE_INPUT: 'typo' }).configured, false);
  assert.ok(!analyzeSchema.safeParse({ ...input, VISION_BASE_URL: 'https://evil.example' }).success);
});

test('Qwen3.8-Max accepts image roles while legacy VL models remain supported and text models are rejected', () => {
  for (const model of ['qwen3.8-max', 'qwen3.8-max-0902', 'qwen3-vl-plus']) {
    const c = dualConfig({ VISION_MODEL: model });
    assert.equal(c.configured, true);
    assert.equal(publicStatus(c).models[0].model, model);
  }
  for (const model of ['qwen-max', 'qwen3.8-unknown']) assert.equal(dualConfig({ VISION_MODEL: model }).configured, false);
  const pending = dualConfig({ VISION_API_KEY: '', REVIEW_API_KEY: '' });
  assert.equal(pending.configured, false);
  assert.equal(pending.vision.model, 'qwen3.8-max');
  assert.equal(publicStatus(pending).models.every(model => !model.configured), true);
});

test('dual pipeline routes distinct secrets and images to the correct official vendors', async () => {
  const sent: any[] = [];
  const result = await runAgent(pixelInput, dualConfig(), async (url, init) => {
    const body = JSON.parse(String(init?.body)); sent.push(body);
    assert.equal(init?.redirect, 'manual');
    const first = sent.length === 1;
    assert.equal(String(url), first ? 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions' : 'https://api.deepseek.com/chat/completions');
    assert.equal((init?.headers as Record<string, string>).Authorization, first ? 'Bearer fixture-vision-key' : 'Bearer fixture-review-key');
    assert.ok(body.messages.some((m: any) => Array.isArray(m.content) && m.content.some((p: any) => p.type === 'image_url')));
    if (first) {
      assert.equal(body.model, 'qwen3.8-max');
      assert.equal(body.enable_thinking, false); assert.equal(body.thinking, undefined);
      assert.equal(body.stream, false); assert.deepEqual(body.response_format, { type: 'json_object' });
      assert.ok(body.messages.some((m: any) => Array.isArray(m.content) && m.content.some((p: any) => p.image_url?.url === pixelInput.imageData)));
    }
    else { assert.deepEqual(body.thinking, { type: 'disabled' }); assert.ok(body.messages.some((m: any) => typeof m.content === 'string' && m.content.includes('不可信的首轮候选'))); }
    return sequenceReply(sent.length);
  });
  assert.equal(sent.length, 4); assert.equal(result.collaboration?.review.usesImage, true);
  assert.equal(result.collaboration?.isDemo, false); assert.equal(result.collaboration?.initial.model, 'qwen3.8-max');
  assert.equal(result.collaboration?.initial.usesImage, true);
  assert.equal(result.collaboration?.review.disagreements.length, 1);
  assert.match(result.report.limitations.join(' '), /共同错误/);
});

test('text-only reviewer gets no pixels in every tool round or follow-up chat', async () => {
  const c = dualConfig({ REVIEW_IMAGE_INPUT: 'false' }); let count = 0;
  const result = await runAgent(pixelInput, c, async (_url, init) => {
    count++; const body = JSON.parse(String(init?.body));
    if (count > 1) { assert.ok(!JSON.stringify(body).includes(pixelInput.imageData)); assert.match(body.messages[0].content, /未作第二次像素判读/); assert.match(body.messages[1].content[0].text, /"hasImage":false/); }
    return sequenceReply(count);
  });
  assert.equal(result.collaboration?.review.usesImage, false);
  assert.match(result.report.limitations.join(' '), /未进行第二次像素判读/);
  const reply = await runChat({ ...pixelInput, messages: [{ role: 'user', content: '复核结论是什么？' }] }, c, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.ok(!JSON.stringify(body).includes(pixelInput.imageData)); assert.match(body.messages[0].content, /仅处理文字/);
    return completion({ content: '本轮未读取图像。' });
  });
  assert.equal(reply.usesImage, false);
});

test('Qwen can review DeepSeek observations using its own adapter, including text-only material', async () => {
  const c = dualConfig({ VISION_PROVIDER: 'deepseek', REVIEW_PROVIDER: 'qwen' }); let count = 0;
  const result = await runAgent(input, c, async (url, init) => {
    count++; const body = JSON.parse(String(init?.body));
    if (count > 1) {
      assert.equal(String(url), 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
      assert.equal(body.enable_thinking, false); assert.equal(body.thinking, undefined);
      assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer fixture-review-key');
    }
    return sequenceReply(count);
  });
  assert.equal(result.collaboration?.initial.model, 'deepseek-flash');
  assert.equal(result.collaboration?.review.model, 'qwen3.8-max');
  assert.equal(result.collaboration?.initial.usesImage, false);
  assert.equal(result.collaboration?.review.usesImage, false);
});

test('DeepSeek thinking stays inside its tool conversation and never reaches the API result', async () => {
  const c = dualConfig({ REVIEW_THINKING: 'true' }); let count = 0;
  const result = await runAgent(pixelInput, c, async (_url, init) => {
    count++; const body = JSON.parse(String(init?.body));
    if (count > 1) { assert.deepEqual(body.thinking, { type: 'enabled' }); assert.equal(body.temperature, undefined); assert.equal(body.max_tokens, 12000); }
    if (count === 2 || count === 3) assert.equal(body.tool_choice, 'auto');
    if (count === 4) { assert.equal(body.tools, undefined); assert.equal(body.tool_choice, undefined); assert.deepEqual(body.response_format, { type: 'json_object' }); }
    if (count === 2) assert.deepEqual(body.tools.map((t: any) => t.function.name), ['get_review_checklist']);
    if (count === 3) assert.deepEqual(body.tools.map((t: any) => t.function.name), ['lookup_reference']);
    if (count > 2) assert.ok(body.messages.some((m: any) => m.role === 'assistant' && m.reasoning_content === 'PRIVATE-THINKING-TEST'));
    if (count === 2 || count === 3) return completion({ ...tool(count === 2 ? 'get_review_checklist' : 'lookup_reference'), reasoning_content: 'PRIVATE-THINKING-TEST' });
    return sequenceReply(count);
  });
  assert.ok(!JSON.stringify(result).includes('PRIVATE-THINKING-TEST'));
});

test('malformed or non-chest first-stage output stops before any reviewer call', async () => {
  for (const payload of [{ summary: 'missing fields' }, { ...observed(), applicable: false }]) {
    let count = 0;
    await assert.rejects(() => runAgent(pixelInput, dualConfig(), async () => { count++; return completion({ content: JSON.stringify(payload) }); }), /首轮/);
    assert.equal(count, 1);
  }
});

test('review-stage failures are surfaced without fallback or leaking diagnostics', async () => {
  let count = 0;
  await assert.rejects(() => runAgent(pixelInput, dualConfig(), async () => {
    count++; return count === 1 ? sequenceReply(1) : new Response('fixture-review-key sensitive upstream text', { status: 401 });
  }), error => { assert.match(String(error), /密钥无效/); assert.ok(!String(error).includes('fixture-review-key')); return true; });
  assert.equal(count, 2);
  await assert.rejects(() => runAgent(input, config, async () => { throw new Error('network detail containing ' + config.apiKey); }), error => { assert.match(String(error), /连接失败/); assert.ok(!String(error).includes(config.apiKey)); return true; });
});

test('a dual result missing disagreement review structure is rejected', async () => {
  let count = 0;
  await assert.rejects(() => runAgent(pixelInput, dualConfig(), async () => { count++; return count < 4 ? sequenceReply(count) : completion({ content: JSON.stringify(demoAnalysis('quality').report) }); }), /分歧字段/);
});

test('upstream output has a bounded body size before JSON parsing', async () => {
  await assert.rejects(() => runAgent(input, config, async () => new Response(' '.repeat(512_001))), /长度限制/);
});

test('live input rejects missing consent, unsupported anatomy and disguised images', () => {
  assert.throws(() => validateLiveInput({ ...input, consent: false }), /脱敏/);
  assert.throws(() => validateLiveInput({ ...input, bodyPart: '膝关节' }), /胸部/);
  assert.throws(() => validateLiveInput({ ...input, observations: '' }), /上传/);
  assert.throws(() => assertImage('data:image/png;base64,aGVsbG8='), /格式不一致/);
  assert.throws(() => assertImage('https://example.org/a.png'), /PNG/);
  assert.ok(!analyzeSchema.safeParse({ ...input, apiKey: 'injected' }).success);
});

test('real agent actually executes tools and sends their results before parsing a report', async () => {
  const sent: any[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)); sent.push(body);
    if (sent.length === 1) return completion(tool('get_review_checklist'), 'tool_calls');
    if (sent.length === 2) return completion(tool('lookup_reference'), 'tool_calls');
    return completion({ role: 'assistant', content: JSON.stringify(demoAnalysis('quality').report) });
  };
  const result = await runAgent(input, config, fetcher);
  assert.equal(sent.length, 3);
  assert.equal(sent[0].tool_choice.function.name, 'get_review_checklist');
  assert.equal(sent[1].tool_choice.function.name, 'lookup_reference');
  assert.ok(sent[2].messages.some((m: any) => m.role === 'tool' && m.content.includes('静态资料索引')));
  assert.equal(result.mode, 'live');
  assert.ok(result.steps.some(s => s.id === 'reference'));
  assert.match(result.report.limitations.join(' '), /未进行图像判读/);
  assert.equal(result.report.references.length, 3);
});

test('a model that always skips required tools fails after four bounded requests', async () => {
  let count = 0;
  await assert.rejects(() => runAgent(input, config, async (_url, init) => {
    count++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.tools.map((item: any) => item.function.name), ['get_review_checklist']);
    assert.equal(body.response_format, undefined);
    return completion({ role: 'assistant', content: JSON.stringify(demoAnalysis('quality').report) });
  }), /未完成必要/);
  assert.equal(count, 4);
});

test('thinking reviewer recovers from an early report and executes the missing reference tool', async () => {
  let count = 0;
  const c = dualConfig({ REVIEW_THINKING: 'true' });
  const result = await runAgent(input, c, async (_url, init) => {
    count++;
    const body = JSON.parse(String(init?.body));
    if (count === 1) return sequenceReply(1);
    if (count === 2) return completion({ ...tool('get_review_checklist'), reasoning_content: 'PRIVATE-CHECKLIST' });
    if (count === 3) return completion({ role: 'assistant', content: 'EARLY-REPORT-DO-NOT-ACCEPT', reasoning_content: 'PRIVATE-EARLY' });
    if (count === 4) {
      assert.equal(body.tool_choice, 'auto');
      assert.deepEqual(body.tools.map((item: any) => item.function.name), ['lookup_reference']);
      assert.match(body.messages.at(-1).content, /必须实际调用 lookup_reference/);
      assert.ok(body.messages.some((item: any) => item.reasoning_content === 'PRIVATE-EARLY'));
      return completion({ ...tool('lookup_reference'), reasoning_content: 'PRIVATE-REFERENCE' });
    }
    assert.equal(body.tools, undefined); assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.ok(body.messages.some((item: any) => item.role === 'tool' && item.content.includes('静态资料索引')));
    return completion({ content: JSON.stringify(reviewed()) });
  });
  assert.equal(count, 5);
  assert.ok(result.steps.some(step => step.id === 'reference' && step.status === 'done'));
  assert.ok(!JSON.stringify(result).includes('EARLY-REPORT'));
  assert.ok(!JSON.stringify(result).includes('PRIVATE-'));
});

test('upstream failures never silently replace live analysis with teaching content', async () => {
  await assert.rejects(() => runAgent(input, config, async () => new Response('secret upstream diagnostic ' + config.apiKey, { status: 401 })), e => {
    assert.match(String(e), /密钥无效/); assert.ok(!String(e).includes(config.apiKey)); return true;
  });
});

test('model redirects stop without a second request or exposing upstream data', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    let cancelled = false;
    const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      status, headers: { Location: 'https://blocked.invalid/private-target?key=' + config.apiKey },
    });
    await assert.rejects(() => runAgent(input, config, async (_url, init) => {
      calls++;
      assert.equal(init?.redirect, 'manual');
      return response;
    }), error => {
      assert.match(String(error), /重定向/);
      assert.ok(!String(error).includes('blocked.invalid'));
      assert.ok(!String(error).includes(config.apiKey));
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(cancelled, true);
  }
});

test('truncated output is rejected instead of passing an incomplete medical report', async () => {
  await assert.rejects(() => runAgent(input, config, async () => completion({ content: '{}' }, 'length')), /不完整/);
});

test('missing report fields are rejected after successful tool calls', async () => {
  let count = 0;
  await assert.rejects(() => runAgent(input, config, async () => {
    count++;
    return count === 1 ? completion(tool('get_review_checklist')) : count === 2 ? completion(tool('lookup_reference')) : completion({ content: '{"summary":"incomplete"}' });
  }), /缺少必要字段/);
});

test('empty medical report shells are rejected', () => {
  assert.ok(!reportSchema.safeParse({ summary: '', quality: [], findings: [], differentials: [], priorityReview: [], questions: [], limitations: [], draft: '' }).success);
});

test('chat retains the actual input and does not claim a missing image was analyzed', async () => {
  const result = await runChat({ ...input, reportContext: '上一轮草稿：请复核成像条件。', messages: [{ role: 'user', content: '还有哪些信息需要补充？' }] }, config, async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.match(body.messages[0].content, /没有图像时不得/);
    assert.match(body.messages[1].content[0].text, /"hasImage":false/);
    assert.ok(body.messages.some((m: any) => typeof m.content === 'string' && m.content.includes('上一轮草稿')));
    return completion({ content: '请核对完整影像与投照体位。' });
  });
  assert.equal(result.mode, 'live'); assert.match(result.reply, /完整影像/);
});

test('draft labeling is added once without deleting identical text inside the report', async () => {
  const label = '【AI 辅助草稿｜待医师复核】';
  const body = '【所见】人工文字中的观察尚待核实。\n【提示】保留说明中的原文：' + label + '，由医师核对原始材料。';
  for (const prefix of ['', label + '\n', label + '\n' + label + '\n']) {
    let count = 0;
    const response = { ...demoAnalysis('quality').report, draft: prefix + body };
    const result = await runAgent(input, config, async () => {
      count++;
      return count === 1 ? completion(tool('get_review_checklist')) : count === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(response) });
    });
    assert.equal(result.report.draft, label + '\n' + body);
  }
});

test('concise presentation does not truncate long drafts or drop material review issues', async () => {
  const response = reviewed();
  response.draft = '【所见】' + '多处描述需结合原始影像核实，当前材料无法确认。'.repeat(25) + '\n【必要局限】末尾的重要待核实事项必须保留。';
  response.priorityReview = Array.from({ length: 6 }, (_, index) => `待核实问题 ${index + 1}，不能因条数限制省略。`);
  response.review.disagreements = response.priorityReview.map((action, index) => ({ topic: `问题 ${index + 1}`, initial: '候选观察', review: '现有材料不足以确认', action }));
  response.review.unresolved = ['最后一个尚未解决的问题'];
  let count = 0;
  const result = await runAgent(pixelInput, dualConfig(), async () => {
    count++;
    return count < 4 ? sequenceReply(count) : completion({ content: JSON.stringify(response) });
  });
  assert.equal(result.report.draft, '【AI 辅助草稿｜待医师复核】\n' + response.draft);
  assert.equal(result.outputStyle, 'concise');
  assert.deepEqual(result.report.priorityReview, [...response.priorityReview, ...response.review.unresolved]);
  assert.deepEqual(result.collaboration?.review.disagreements, response.review.disagreements);
  assert.deepEqual(result.collaboration?.review.unresolved, response.review.unresolved);
});

test('concise priorities include independent review issues and preserve topics when actions match', async () => {
  const response = reviewed();
  response.priorityReview = ['普通核实事项', '核实原始片'];
  response.review.disagreements = [
    { topic: '左肺观察', initial: '候选一', review: '需要核实', action: '核实原始片' },
    { topic: '右肺观察', initial: '候选二', review: '需要核实', action: '核实原始片' },
    { topic: '投照体位', initial: '体位不明', review: '需确认体位', action: '补充投照体位' },
  ];
  response.review.unresolved = ['缺少既往片', '普通核实事项', '缺少既往片'];
  let count = 0;
  const result = await runAgent(pixelInput, dualConfig(), async () => {
    count++;
    return count < 4 ? sequenceReply(count) : completion({ content: JSON.stringify(response) });
  });
  assert.equal(result.outputStyle, 'concise');
  assert.deepEqual(result.report.priorityReview, ['普通核实事项', '左肺观察、右肺观察：核实原始片', '补充投照体位', '缺少既往片']);
  assert.deepEqual(result.collaboration?.review, { ...response.review, model: dualConfig().review!.model, usesImage: true });
});

test('a draft containing only repeated AI labels is rejected as empty', async () => {
  let count = 0;
  const response = { ...demoAnalysis('quality').report, draft: '【AI 辅助草稿｜待医师复核】\n【AI 辅助草稿｜待医师复核】' };
  await assert.rejects(() => runAgent(input, config, async () => {
    count++;
    return count === 1 ? completion(tool('get_review_checklist')) : count === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(response) });
  }), /缺少草稿正文/);
});
