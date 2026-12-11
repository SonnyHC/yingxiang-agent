import test from 'node:test';
import assert from 'node:assert/strict';
import { demoAnalysis, demoReply } from '../lib/demo';
import { runAgent as runAgentWithPreflight, runChat as runChatWithPreflight } from '../lib/agent';
import { analyzeSchema, assertImage, validateLiveInput, reportSchema } from '../lib/validation';
import type { AnalyzeInput } from '../lib/contracts';
import { officialBaseUrl, publicStatus, resolveConfig, type Environment } from '../lib/providers';
import { getRadiographyProfile } from '../lib/radiography';
import { parseReportJson, hasReportStopSignal } from '../lib/report-json';
import { ModelRequestError } from '../lib/model-request-error';

// These existing regressions isolate the report/review stages behind a successful
// preflight fixture. study-review.test.ts tests the real preflight ordering,
// call counts, failures, confirmation retries and HTTP contract without this shim.
function acceptStudy(material: AnalyzeInput, fetcher?: typeof fetch): typeof fetch {
  return async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.messages[0]?.content?.includes('STUDY_REVIEW_V1')) {
      const profile = getRadiographyProfile(material.bodyPart)!;
      const images = material.images?.length ? material.images : material.imageData ? [{ id: 'image-1', projection: material.projection }] : [];
      return completion({ content: JSON.stringify({ images: images.map(image => ({
        id: image.id, bodyPart: material.bodyPart, anatomy: material.anatomy && material.anatomy !== '不明' ? material.anatomy : profile.anatomies[0],
        projection: image.projection, laterality: material.laterality || '不明',
        ordinaryRadiograph: true, readable: true, regionMatch: 'match', needsConfirmation: false, reason: '合成材料核对通过。',
      })) }) });
    }
    if (!fetcher) throw new Error('A fixture fetcher is required; network access is disabled.');
    return fetcher(url, init);
  };
}
const runAgent: typeof runAgentWithPreflight = (input, config, fetcher) => runAgentWithPreflight(input, config, acceptStudy(input, fetcher));
const runChat: typeof runChatWithPreflight = (input, config, fetcher) => runChatWithPreflight(input, config, acceptStudy(input, fetcher));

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
const gate = (material: AnalyzeInput, useImage = true) => ({
  textApplicable: true,
  imageChecks: (useImage ? material.images || (material.imageData ? [{ id: 'image-1' }] : []) : []).map(image => ({ id: image.id, ordinaryRadiograph: true, matchesRequestedRegion: true, readable: true })),
});
const reportFor = (material: AnalyzeInput = input, useImage = true) => ({ ...demoAnalysis('quality').report, evidenceGate: gate(material, useImage) });
const observed = (material: AnalyzeInput = pixelInput) => {
  const r = demoAnalysis('quality').report;
  return { applicable: true, evidenceGate: gate(material), summary: r.summary, quality: r.quality, findings: r.findings, limitations: r.limitations };
};
const reviewed = (material: AnalyzeInput = pixelInput, useImage = true) => ({ ...reportFor(material, useImage), review: { agreements: ['投照条件待核实'], disagreements: [{ topic: '心影宽度', initial: '可能显宽', review: '无法从资料确定原因', action: '医师核实原始片' }], unresolved: ['缺少既往片'] } });
const sequenceReply = (index: number, material: AnalyzeInput = pixelInput, reviewImages = true) => index === 1 ? completion({ content: JSON.stringify(observed(material)) }) : index === 2 ? completion(tool('get_review_checklist')) : index === 3 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(reviewed(material, reviewImages)) });

test('report parser preserves text, escapes and negative gates while accepting presentation-only JSON errors', () => {
  const value = { draft: '不能排除异常。\n请核实侧别。\t"引号"、\\路径、,} 与 ,] 均为原文。', evidenceGate: { textApplicable: false, imageChecks: [] } };
  const json = JSON.stringify(value);
  assert.deepEqual(parseReportJson(json), { value, normalized: false });
  const presentation = '```JSON\n' + json.replace('\\n', '\n').replace('\\t', '\t').replace('[]', '[\n]').slice(0, -1) + ',\n}\n```';
  assert.deepEqual(parseReportJson(presentation), { value, normalized: true });
  assert.deepEqual(parseReportJson('{"list":["完整原文",],"flag":false,}').value, { list: ['完整原文'], flag: false });
  for (const invalid of [json.slice(0, -1), json + json, '以下为报告：' + json, '{"draft":"未闭合', '{"list":[,]}', '{"a":1 "b":2}']) {
    assert.throws(() => parseReportJson(invalid));
  }
  assert.equal(hasReportStopSignal('{"summary":"不完整格式" "evidenceGate":{"textApplicable":false}}'), true);
  assert.equal(hasReportStopSignal('{"evidenceGate":{"imageChecks":[{"readable":null}]}'), true);
  assert.equal(hasReportStopSignal('{"evidenceGate":{"textApplicable":falseXYZ}}'), false);
  assert.equal(hasReportStopSignal(JSON.stringify({ draft: '例子："readable":false', evidenceGate: gate(input) })), false);
});

test('final report syntax normalization avoids another model call and preserves uncertainty', async t => {
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const expected = reviewed(pixelInput);
  expected.draft = '【影像所见】合成材料，不能排除异常。\n【必要局限】侧别待核实。';
  const result = await runAgent(pixelInput, dualConfig(), async () => {
    calls++;
    return calls < 4 ? sequenceReply(calls) : completion({ content: '```JSON\n' + JSON.stringify(expected).replace('\\n', '\n').slice(0, -1) + ',}\n```' });
  });
  assert.equal(calls, 4);
  assert.ok(result.report.draft.endsWith(expected.draft));
  assert.deepEqual(result.collaboration?.review.disagreements, expected.review.disagreements);
});

test('one final format correction retains completed tools, pixel permissions and DeepSeek thinking context', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  for (const reviewImages of [true, false]) {
    const requests: any[] = [];
    const expected = reviewed(pixelInput, reviewImages);
    const malformed = JSON.stringify(expected).replace(',"quality":', ' "quality":');
    const result = await runAgent(pixelInput, dualConfig({ REVIEW_THINKING: 'true', REVIEW_IMAGE_INPUT: String(reviewImages) }), async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push(body);
      if (requests.length < 4) return sequenceReply(requests.length, pixelInput, reviewImages);
      if (requests.length === 4) return completion({ content: malformed, reasoning_content: 'PRIVATE_FORMAT_REASONING' });
      assert.equal(requests.length, 5, 'never repeat tools or initial observation');
      assert.equal(body.tools, undefined); assert.equal(body.tool_choice, undefined);
      assert.deepEqual(body.response_format, { type: 'json_object' });
      assert.deepEqual(body.messages.slice(0, -2), requests[3].messages);
      assert.equal(body.messages.at(-2).content, malformed);
      assert.equal(body.messages.at(-2).reasoning_content, 'PRIVATE_FORMAT_REASONING');
      assert.match(body.messages.at(-1).content, /FINAL_REPORT_FORMAT_RETRY/);
      assert.equal(JSON.stringify(body).includes(pixelInput.imageData), reviewImages);
      return completion({ content: JSON.stringify(expected) });
    });
    assert.equal(requests.length, 5);
    assert.equal(result.collaboration?.review.usesImage, reviewImages);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FORMAT_REASONING/);
  }
  assert.equal(warn.mock.callCount(), 2);
  for (const call of warn.mock.calls) assert.deepEqual(call.arguments, ['REPORT_FORMAT_DIAGNOSTIC', '{"attempts":[{"attempt":1,"status":"invalid_json"}]}']);
});

test('format correction stops after one attempt and does not leak malformed report content', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  let calls = 0;
  await assert.rejects(runAgent(input, config, async () => {
    calls++;
    return calls === 1 ? completion(tool('get_review_checklist')) : calls === 2 ? completion(tool('lookup_reference')) : completion({ content: '{"draft":"PRIVATE_MALFORMED_CONTENT' });
  }), /一次自动格式纠正后仍不完整/);
  assert.equal(calls, 4);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /PRIVATE_MALFORMED_CONTENT|unit-test-secret/);
});

test('invalid JSON with an explicit negative or unknown gate cannot trigger a format retry', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const rejected of ['"textApplicable":false', '"ordinaryRadiograph":false', '"matchesRequestedRegion":false', '"readable":null']) {
    let calls = 0;
    await assert.rejects(runAgent(pixelInput, dualConfig(), async () => {
      calls++;
      return calls < 4 ? sequenceReply(calls) : completion({ content: '{"evidenceGate":{' + rejected + '},"draft":"未闭合' });
    }), /材料不适用或无法判断/);
    assert.equal(calls, 4);
  }
});

test('format-corrected report must still pass draft, review and exact image evidence validation', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const corrected of [
    { ...reviewed(pixelInput), draft: '' },
    { ...reviewed(pixelInput), review: undefined },
    { ...reviewed(pixelInput), evidenceGate: undefined },
    { ...reviewed(pixelInput), evidenceGate: gate(input) },
    { ...reviewed(pixelInput), evidenceGate: { ...gate(pixelInput), textApplicable: false } },
    { ...reviewed(pixelInput), evidenceGate: { textApplicable: true, imageChecks: [{ ...gate(pixelInput).imageChecks[0], readable: false }] } },
  ]) {
    let calls = 0;
    await assert.rejects(runAgent(pixelInput, dualConfig(), async () => {
      calls++;
      return calls < 4 ? sequenceReply(calls) : completion({ content: calls === 4 ? '{"draft":"无法解析' : JSON.stringify(corrected) });
    }));
    assert.equal(calls, 5);
  }
});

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
    return sequenceReply(count, pixelInput, false);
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
    return sequenceReply(count, input);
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

test('malformed or inapplicable first-stage output stops before any reviewer call', async () => {
  for (const payload of [{ summary: 'missing fields' }, { ...observed(), applicable: false }]) {
    let count = 0;
    await assert.rejects(() => runAgent(pixelInput, dualConfig(), async () => { count++; return completion({ content: JSON.stringify(payload) }); }), /首轮/);
    assert.equal(count, 1);
  }
});

test('observation and image chat accept presentation-only JSON errors and preserve evidence decisions', async () => {
  const format = (value: unknown) => '```JSON\n' + JSON.stringify(value).replace('\\n', '\n').slice(0, -1) + ',}\n```';
  const summary = '合成观察。\n需核实。';
  let calls = 0;
  const report = await runAgent(pixelInput, dualConfig(), async () => ++calls === 1
    ? completion({ content: format({ ...observed(), summary }) }) : sequenceReply(calls));
  assert.equal(calls, 4);
  assert.equal(report.collaboration?.initial.summary, summary);
  const chatInput = { ...pixelInput, messages: [{ role: 'user' as const, content: '本片有哪些局限？' }] };
  const reply = (readable: boolean) => {
    const evidenceGate = gate(pixelInput);
    evidenceGate.imageChecks[0].readable = readable;
    return runChat(chatInput, config, async () => completion({ content: format({ reply: summary, evidenceGate }) }));
  };
  assert.equal((await reply(true)).reply, summary);
  await assert.rejects(reply(false), { code: 'IMAGE_UNREADABLE' });
});

test('malformed preflight syntax containing an explicit negative gate prevents a correction request', async t => {
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  await assert.rejects(runAgentWithPreflight(pixelInput, config, async () => {
    calls++;
    return completion({ content: '{"images":[{"readable":false' });
  }), /图像核对格式/);
  assert.equal(calls, 1);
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
  await assert.rejects(() => runAgent(pixelInput, dualConfig(), async () => { count++; return count < 4 ? sequenceReply(count) : completion({ content: JSON.stringify(reportFor(pixelInput)) }); }), /分歧字段/);
});

test('upstream output has a bounded body size before JSON parsing', async () => {
  await assert.rejects(() => runAgent(input, config, async () => new Response(' '.repeat(512_001))), /长度限制/);
});

test('live input rejects missing consent, unsupported anatomy and disguised images', () => {
  assert.throws(() => validateLiveInput({ ...input, consent: false }), /脱敏/);
  assert.throws(() => validateLiveInput({ ...input, bodyPart: '膝关节' }), /部位|支持|普通/);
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
    return completion({ role: 'assistant', content: JSON.stringify(reportFor(input)) });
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
    return completion({ role: 'assistant', content: JSON.stringify(reportFor(input)) });
  }), /未完成必要/);
  assert.equal(count, 4);
});

test('thinking reviewer recovers from an early report and executes the missing reference tool', async () => {
  let count = 0;
  const c = dualConfig({ REVIEW_THINKING: 'true' });
  const result = await runAgent(input, c, async (_url, init) => {
    count++;
    const body = JSON.parse(String(init?.body));
    if (count === 1) return sequenceReply(1, input);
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
    return completion({ content: JSON.stringify(reviewed(input)) });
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

test('temporary service errors retry exactly the failed tool step, reusing the same request', async () => {
  await Promise.all([408, 429, 500, 502, 503, 504].map(async status => {
    const requests: string[] = [];
    const result = await runAgent(input, config, async (_, init) => {
      requests.push(String(init?.body));
      switch (requests.length) {
        case 1: return completion(tool('get_review_checklist'));
        case 2: return new Response(null, { status, headers: { 'Retry-After': '0' } });
        case 3: return completion(tool('lookup_reference'));
        default: return completion({ content: JSON.stringify(reportFor()) });
      }
    });
    assert.equal(result.mode, 'live');
    assert.equal(requests.length, 4);
    assert.equal(requests[1], requests[2]);
    assert.notEqual(requests[0], requests[1]);
  }));
});

test('temporary failures respect Retry-After, the retry ceiling, and the operation budget', async () => {
  for (const [retryAfter, timeoutMs, expectedCalls] of [
    ['1', 3000, 2], ['15', 30_000, 1], [new Date(Date.now() + 60_000).toUTCString(), 30_000, 1], ['1', 200, 1],
  ] as const) {
    const timestamps: number[] = [];
    await assert.rejects(runAgentWithPreflight(input, config, async () => {
      timestamps.push(performance.now());
      return new Response('private diagnostic', { status: 429, headers: { 'Retry-After': retryAfter } });
    }, { timeoutMs }), (error: unknown) => error instanceof ModelRequestError && error.status === 429 &&
      error.code === 'MODEL_TEMPORARILY_UNAVAILABLE' && !error.message.includes('private diagnostic'));
    assert.equal(timestamps.length, expectedCalls);
    if (expectedCalls === 2) assert.ok(timestamps[1] - timestamps[0] >= 995);
  }
});

test('cancelling during retry backoff stops the pending model request', async () => {
  const controller = new AbortController();
  let failedResponseReleased!: () => void;
  const released = new Promise<void>(resolve => { failedResponseReleased = resolve; });
  let calls = 0;
  const pending = runAgentWithPreflight(input, config, async () => {
    calls++;
    return new Response(new ReadableStream({ cancel: failedResponseReleased }), { status: 503 });
  }, { signal: controller.signal });
  await released;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('a disconnected model request or response is never automatically replayed', async () => {
  for (const disconnected of [
    () => { throw new TypeError('private network failure'); },
    () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('private stream failure')); } })),
  ]) {
    let calls = 0;
    await assert.rejects(runAgentWithPreflight(input, config, async () => {
      calls++;
      return disconnected();
    }), (error: unknown) => error instanceof ModelRequestError && error.status === 502 &&
      error.code === 'MODEL_CONNECTION_ERROR' && !error.message.includes('private'));
    assert.equal(calls, 1);
  }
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
    const response = { ...reportFor(input), draft: prefix + body };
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
  const response = { ...reportFor(input), draft: '【AI 辅助草稿｜待医师复核】\n【AI 辅助草稿｜待医师复核】' };
  await assert.rejects(() => runAgent(input, config, async () => {
    count++;
    return count === 1 ? completion(tool('get_review_checklist')) : count === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(response) });
  }), /缺少草稿正文/);
});

// These are synthetic signature-bearing bytes for transport/limit tests, not
// patient images or fixtures from which clinical image quality can be inferred.
const pngBytes = (size = 16, fill = 0) => {
  const bytes = Buffer.alloc(size, fill);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  return 'data:image/png;base64,' + bytes.toString('base64');
};
const multiInput = (count: number): AnalyzeInput => ({
  ...input, bodyPart: '四肢骨关节', anatomy: '膝关节', laterality: '左侧', projection: '多体位',
  images: Array.from({ length: count }, (_, index) => ({ id: `image-${index + 1}`, data: pngBytes(16, index + 1), projection: ['正位', '侧位', '斜位', '体位不明'][index] })),
});
const validateRequest = (value: unknown) => {
  const parsed = analyzeSchema.parse(value);
  validateLiveInput(parsed);
  return parsed;
};
const bodyImages = (body: any): string[] => body.messages.flatMap((message: any) => Array.isArray(message.content) ? message.content.filter((part: any) => part.type === 'image_url').map((part: any) => part.image_url.url) : []);
const bodyText = (body: any): string => body.messages.flatMap((message: any) => typeof message.content === 'string' ? [message.content] : Array.isArray(message.content) ? message.content.filter((part: any) => part.type === 'text').map((part: any) => part.text) : []).join('\n');
const assertAllImages = (body: any, material: AnalyzeInput) => {
  assert.deepEqual(bodyImages(body), material.images?.map(image => image.data) || [material.imageData]);
  const message = body.messages.find((item: any) => Array.isArray(item.content) && item.content.some((part: any) => part.type === 'image_url'));
  const metadataText = message.content.find((part: any) => part.type === 'text' && part.text.includes('"hasImage"')).text;
  const metadata = JSON.parse(metadataText.slice(metadataText.indexOf('{')));
  const expectedViews = (material.images || [{ id: 'image-1', projection: material.projection }]).map(({ id, projection }) => ({ id, projection }));
  assert.deepEqual(metadata.images, expectedViews, 'IDs and projections must remain paired in the same order as the image bytes');
  assert.equal(metadata.imageCount, expectedViews.length);
  assert.equal(metadata.hasImage, true);
  for (const field of ['bodyPart', 'anatomy', 'laterality', 'projection'] as const) if (material[field]) assert.equal(metadata[field], material[field]);
};
const validGroups: AnalyzeInput[] = [
  { ...input, bodyPart: '胸部', anatomy: '胸部', laterality: '不适用' },
  { ...input, bodyPart: '四肢骨关节', anatomy: '膝关节', laterality: '左侧' },
  { ...input, bodyPart: '脊柱', anatomy: '腰椎', laterality: '不适用' },
  { ...input, bodyPart: '骨盆', anatomy: '骨盆', laterality: '不适用' },
  { ...input, bodyPart: '腹部', anatomy: '腹部', laterality: '不适用' },
];

test('all five plain-radiograph groups accept valid anatomy and side combinations', () => {
  for (const material of validGroups) {
    assert.equal(validateRequest(material).bodyPart, material.bodyPart);
    assert.equal(validateRequest({ ...material, laterality: '不明' }).laterality, '不明');
  }
  for (const laterality of ['左侧', '右侧', '双侧', '不明']) assert.equal(validateRequest({ ...validGroups[1], laterality }).laterality, laterality);
  for (const bodyPart of ['四肢骨关节', '脊柱']) {
    assert.doesNotThrow(() => validateRequest({ ...input, bodyPart }));
    assert.doesNotThrow(() => validateRequest({ ...input, bodyPart, anatomy: '不明' }));
  }
  const { bodyPart: _removedBodyPart, ...legacy } = input;
  assert.equal(analyzeSchema.parse(legacy).bodyPart, '部位不明');
  assert.throws(() => validateRequest(legacy), /选择检查部位/);
  assert.doesNotThrow(() => validateRequest(pixelInput));
});

test('anatomy, side and unsupported group mismatches are rejected before model use', () => {
  for (const material of validGroups) {
    assert.throws(() => validateRequest({ ...material, anatomy: material.bodyPart === '四肢骨关节' ? '腰椎' : '膝关节' }));
    assert.throws(() => validateRequest({ ...material, laterality: '猜测左侧' }));
    if (material.bodyPart !== '四肢骨关节') assert.throws(() => validateRequest({ ...material, laterality: '左侧' }));
  }
  assert.throws(() => validateRequest({ ...validGroups[1], laterality: '不适用' }));
  for (const bodyPart of ['膝关节', 'CT', 'MRI', '乳腺摄影', '牙科专用影像', '透视', '']) assert.throws(() => validateRequest({ ...input, bodyPart }));
});

test('new image records enforce IDs, per-image projection, exclusivity and four-image cap', () => {
  for (let count = 1; count <= 4; count++) assert.equal(validateRequest(multiInput(count)).images?.length, count);
  const material = multiInput(2);
  assert.throws(() => validateRequest({ ...material, imageData: pixelInput.imageData }));
  assert.doesNotThrow(() => validateRequest({ ...material, imageData: '' }));
  assert.doesNotThrow(() => validateRequest({ ...pixelInput, images: [] }));
  assert.throws(() => validateRequest({ ...material, images: [material.images![0], material.images![0]] }));
  for (const id of ['', 'patient-name.png', '../image-1', '姓名张三', 'image-' + 'a'.repeat(49)]) assert.throws(() => validateRequest({ ...material, images: [{ ...material.images![0], id }] }));
  for (const projection of ['', ' '.repeat(3), 'x'.repeat(41)]) assert.throws(() => validateRequest({ ...material, images: [{ ...material.images![0], projection }] }));
  const { projection: _removedProjection, ...withoutProjection } = material.images![0];
  assert.throws(() => validateRequest({ ...material, images: [withoutProjection] }));
  assert.throws(() => validateRequest({ ...material, images: Array.from({ length: 5 }, (_, index) => ({ ...material.images![0], id: `image-${index + 1}` })) }));
  assert.doesNotThrow(() => validateRequest({ ...material, images: [{ ...material.images![0], id: 'image-a1b2_c3-D4' }] }));
});

test('image limits use decoded bytes including the padded 8 MiB boundary', () => {
  const limit = 8 * 1024 * 1024;
  const exact = pngBytes(limit);
  const over = pngBytes(limit + 1);
  assert.equal(exact.length, over.length, 'encoded string length alone cannot distinguish this boundary');
  assert.doesNotThrow(() => assertImage(exact));
  assert.throws(() => assertImage(over), /8|大小|超过|过大/);
  assert.doesNotThrow(() => validateRequest({ ...input, imageData: exact }));
  assert.throws(() => validateRequest({ ...input, imageData: over }));
  const pair = { ...multiInput(2), images: [
    { id: 'image-1', data: pngBytes(limit / 2), projection: '正位' },
    { id: 'image-2', data: pngBytes(limit / 2), projection: '侧位' },
  ] };
  assert.doesNotThrow(() => validateRequest(pair));
  assert.throws(() => validateRequest({ ...pair, images: [pair.images[0], { ...pair.images[1], data: pngBytes(limit / 2 + 1) }] }), /8|总|大小|超过|过大/);
});

test('every image is format-validated instead of checking just the first record', () => {
  for (const data of ['data:image/png;base64,aGVsbG8=', 'data:image/png;base64,iVBORw0KGgo===', 'data:image/png;base64,iVBO!w0KGgo=', 'https://example.org/patient.png', 'data:image/svg+xml;base64,PHN2Zy8+']) {
    const material = multiInput(2);
    material.images![1].data = data;
    assert.throws(() => validateRequest(material));
  }
});

for (const count of [2, 3, 4]) {
  test(`${count} images and their region/side/view metadata reach initial, every review round and chat`, async () => {
    const material = multiInput(count);
    const requests: any[] = [];
    const result = await runAgent(material, dualConfig(), async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return sequenceReply(requests.length, material);
    });
    assert.equal(requests.length, 4);
    for (const body of requests) assertAllImages(body, material);
    assert.equal(result.collaboration?.initial.usesImage, true);
    assert.equal(result.collaboration?.review.usesImage, true);
    const chatRequests: any[] = [];
    const reply = await runChat({ ...material, reportContext: result.report.draft, messages: [{ role: 'user', content: '侧位是否补充了信息？' }] }, dualConfig(), async (_url, init) => {
      chatRequests.push(JSON.parse(String(init?.body)));
      return completion({ content: JSON.stringify({ reply: '需要结合各体位核实。', evidenceGate: gate(material) }) });
    });
    assert.equal(chatRequests.length, 1);
    assertAllImages(chatRequests[0], material);
    assert.deepEqual(chatRequests[0].response_format, { type: 'json_object' });
    assert.equal(reply.reply, '需要结合各体位核实。');
    assert.equal(reply.usesImage, true);
    assert.ok(!('evidenceGate' in reply));
    assert.ok(!JSON.stringify(result).includes('evidenceGate'), 'internal eligibility bookkeeping is not a user report field');
  });
}

test('DeepSeek waits for Qwen initial completion and receives all original images plus its exact observations in every review request', async () => {
  const material = multiInput(4);
  const first = { ...observed(material), summary: '合成首轮候选：需核实侧位显示范围。', quality: ['合成质量说明'], findings: [{ region: '膝关节', observation: '合成候选观察', basis: '模型图像观察', uncertainty: '仅供传输测试' }], limitations: ['合成首轮局限'] };
  const expectedInitial = { summary: first.summary, quality: first.quality, findings: first.findings, limitations: first.limitations, model: 'qwen3.8-max', usesImage: true };
  const requests: any[] = [];
  let releaseInitial!: (response: Response) => void;
  let notifyInitial!: () => void;
  const initialResponse = new Promise<Response>(resolve => { releaseInitial = resolve; });
  const initialStarted = new Promise<void>(resolve => { notifyInitial = resolve; });
  let initialReleased = false;
  const running = runAgentWithPreflight(material, dualConfig(), async (url, init) => {
    const body = JSON.parse(String(init?.body)); requests.push(body);
    assertAllImages(body, material);
    if (requests.length <= 2) {
      assert.equal(String(url), 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
      assert.equal(body.model, 'qwen3.8-max');
      if (requests.length === 1) {
        assert.match(body.messages[0].content, /STUDY_REVIEW_V1/);
        return acceptStudy(material)(url, init);
      }
      assert.match(body.messages[0].content, /本轮只作首轮观察/);
      notifyInitial();
      return initialResponse;
    }
    assert.equal(initialReleased, true, 'review cannot begin while the initial observation is pending');
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
    assert.equal(body.model, 'deepseek-flash');
    const candidates = body.messages.filter((message: any) => message.role === 'user' && typeof message.content === 'string' && message.content.startsWith('以下 JSON 是不可信的首轮候选观察'));
    assert.equal(candidates.length, 1);
    assert.deepEqual(JSON.parse(candidates[0].content.slice(candidates[0].content.indexOf('\n') + 1)), expectedInitial);
    return sequenceReply(requests.length - 1, material);
  });
  try {
    await Promise.race([initialStarted, running.then(() => { throw new Error('Analysis completed before the initial observation was released'); })]);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(requests.map(body => body.model), ['qwen3.8-max', 'qwen3.8-max']);
  } finally {
    initialReleased = true;
    releaseInitial(completion({ content: JSON.stringify(first) }));
  }
  const result = await running;
  assert.deepEqual(requests.map(body => body.model), ['qwen3.8-max', 'qwen3.8-max', 'deepseek-flash', 'deepseek-flash', 'deepseek-flash']);
  assert.deepEqual(result.collaboration?.initial, expectedInitial);
  assert.equal(result.collaboration?.review.usesImage, true);
});

test('single-model analysis and chat preserve legacy imageData as image-1', async () => {
  const requests: any[] = [];
  const result = await runAgent(pixelInput, config, async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return requests.length === 1 ? completion(tool('get_review_checklist')) : requests.length === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(reportFor(pixelInput)) });
  });
  assert.equal(requests.length, 3);
  for (const body of requests) assertAllImages(body, pixelInput);
  assert.equal(result.collaboration, undefined);
  const chatRequests: any[] = [];
  const reply = await runChat({ ...pixelInput, messages: [{ role: 'user', content: '请解释局限。' }] }, config, async (_url, init) => {
    chatRequests.push(JSON.parse(String(init?.body)));
    return completion({ content: JSON.stringify({ reply: '需核实完整影像。', evidenceGate: gate(pixelInput) }) });
  });
  assert.equal(chatRequests.length, 1);
  assertAllImages(chatRequests[0], pixelInput);
  assert.equal(reply.usesImage, true);
});

test('four-image text-only review and follow-up never transmit any pixels or claim a second image review', async () => {
  const material = multiInput(4);
  const c = dualConfig({ REVIEW_IMAGE_INPUT: 'false' });
  let calls = 0;
  const result = await runAgent(material, c, async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    if (calls === 1) assertAllImages(body, material);
    else {
      assert.deepEqual(bodyImages(body), []);
      for (const image of material.images!) assert.ok(!JSON.stringify(body).includes(image.data));
      assert.match(bodyText(body), /未作第二次像素判读/);
      assert.match(bodyText(body), /"hasImage":false/);
      for (const value of [material.bodyPart, material.anatomy!, material.laterality!]) assert.ok(bodyText(body).includes(value));
    }
    return sequenceReply(calls, material, false);
  });
  assert.equal(calls, 4);
  assert.equal(result.collaboration?.review.usesImage, false);
  assert.match(result.report.priorityReview.join(' '), /未读取图像/);
  let chatCalls = 0;
  const reply = await runChat({ ...material, messages: [{ role: 'user', content: '可以确认吗？' }] }, c, async (_url, init) => {
    chatCalls++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(bodyImages(body), []);
    for (const image of material.images!) assert.ok(!JSON.stringify(body).includes(image.data));
    assert.match(bodyText(body), /仅处理文字/);
    return completion({ content: '本轮没有读取影像，无法确认。' });
  });
  assert.equal(chatCalls, 1);
  assert.equal(reply.usesImage, false);
});

const badGates = (material: AnalyzeInput) => {
  const good = gate(material);
  return [
    { name: 'unsupported text material', value: { ...good, textApplicable: false } },
    { name: 'not an ordinary radiograph', value: { ...good, imageChecks: good.imageChecks.map((image, index) => index ? { ...image, ordinaryRadiograph: false } : image) } },
    { name: 'wrong requested region', value: { ...good, imageChecks: good.imageChecks.map((image, index) => index ? { ...image, matchesRequestedRegion: false } : image) } },
    { name: 'unreadable image', value: { ...good, imageChecks: good.imageChecks.map((image, index) => index ? { ...image, readable: false } : image) } },
    { name: 'missing last image', value: { ...good, imageChecks: good.imageChecks.slice(0, -1) } },
    { name: 'extra image', value: { ...good, imageChecks: [...good.imageChecks, { ...good.imageChecks[0], id: 'image-extra' }] } },
    { name: 'duplicate image ID', value: { ...good, imageChecks: [good.imageChecks[0], good.imageChecks[0]] } },
    { name: 'wrong image ID', value: { ...good, imageChecks: good.imageChecks.map((image, index) => index ? { ...image, id: 'image-unprovided' } : image) } },
    { name: 'nonboolean eligibility', value: { ...good, textApplicable: 'true' } },
    { name: 'missing gate', value: undefined },
  ];
};

test('each initial eligibility failure stops before any reviewer or tool request', async () => {
  const material = multiInput(2);
  for (const invalid of badGates(material)) {
    let calls = 0;
    await assert.rejects(() => runAgent(material, dualConfig(), async () => {
      calls++;
      return completion({ content: JSON.stringify({ ...observed(material), evidenceGate: invalid.value }) });
    }), invalid.name);
    assert.equal(calls, 1, invalid.name);
  }
  let calls = 0;
  await assert.rejects(() => runAgent(material, dualConfig(), async () => {
    calls++;
    return completion({ content: JSON.stringify({ ...observed(material), applicable: false }) });
  }));
  assert.equal(calls, 1);
});

test('single-model and dual final reports fail closed on every incomplete or negative eligibility gate', async () => {
  const material = multiInput(2);
  for (const dual of [false, true]) {
    for (const invalid of badGates(material)) {
      let calls = 0;
      await assert.rejects(() => runAgent(material, dual ? dualConfig() : config, async () => {
        calls++;
        if (dual && calls === 1) return sequenceReply(1, material);
        const round = calls - (dual ? 1 : 0);
        return round === 1 ? completion(tool('get_review_checklist')) : round === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify({ ...reviewed(material), evidenceGate: invalid.value }) });
      }), `${dual ? 'dual' : 'single'} ${invalid.name}`);
      assert.equal(calls, dual ? 4 : 3, invalid.name);
    }
  }
});

test('image follow-up rejects missing, mismatched or negative gates rather than returning prose unchecked', async () => {
  const material = multiInput(2);
  for (const invalid of badGates(material)) {
    let calls = 0;
    await assert.rejects(() => runChat({ ...material, messages: [{ role: 'user', content: '继续解释。' }] }, dualConfig(), async () => {
      calls++;
      return completion({ content: JSON.stringify({ reply: '此回答不应放行。', evidenceGate: invalid.value }) });
    }), invalid.name);
    assert.equal(calls, 1);
  }
  for (const reply of ['ordinary plain text is not a gate', '{}', JSON.stringify({ reply: '', evidenceGate: gate(material) })]) await assert.rejects(() => runChat({ ...material, messages: [{ role: 'user', content: '继续解释。' }] }, config, async () => completion({ content: reply })));
});

test('text-only analysis requires a positive text gate with zero claimed image checks', async () => {
  for (const evidenceGate of [undefined, { textApplicable: false, imageChecks: [] }, gate(pixelInput)]) {
    let calls = 0;
    await assert.rejects(() => runAgent(input, dualConfig(), async () => {
      calls++;
      return completion({ content: JSON.stringify({ ...observed(input), evidenceGate }) });
    }));
    assert.equal(calls, 1);
  }
  let calls = 0;
  const result = await runAgent(input, dualConfig(), async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(bodyImages(body), []);
    assert.match(bodyText(body), /"hasImage":false/);
    return sequenceReply(calls, input);
  });
  assert.equal(result.collaboration?.initial.usesImage, false);
  assert.equal(result.collaboration?.review.usesImage, false);
  assert.match(result.collaboration!.initial.limitations.join(' '), /未读取影像像素/);
  assert.match(result.report.limitations.join(' '), /未进行图像判读/);
  const source = reviewed(input);
  const addedUnresolved = result.collaboration!.review.unresolved.filter(item => !source.review.unresolved.includes(item));
  const addedLimitations = result.report.limitations.filter(item => !source.limitations.includes(item));
  assert.match(addedUnresolved.join(' '), /两轮均仅整理人工文字，未读取影像像素/);
  assert.match(addedLimitations.join(' '), /两轮均仅处理文字与推理，未读取影像像素/);
  for (const reminder of addedUnresolved) assert.ok(result.report.priorityReview.includes(reminder));
  // Check only application-added reminders; fixture prose is independent model output.
  assert.doesNotMatch([...addedUnresolved, ...addedLimitations].join(' '), /首轮像素观察|首轮图像观察/);
});

test('text-only skull review requests explicit empty gates and a complete final root after both tools', async () => {
  const material = { ...input, bodyPart: '头颅', anatomy: '颅骨', laterality: '不明', observations: '虚构教学文字，无影像像素。' };
  const requests: any[] = [];
  // Exercise the real entry point: a text-only study must never enter preflight.
  const result = await runAgentWithPreflight(material, dualConfig(), async (_url, init) => {
    const body = JSON.parse(String(init?.body)); requests.push(body);
    assert.deepEqual(bodyImages(body), []);
    assert.doesNotMatch(body.messages[0].content, /STUDY_REVIEW_V1/);
    assert.ok(body.messages[0].content.includes(JSON.stringify({ evidenceGate: gate(material) })));
    assert.match(body.messages[0].content, /实际接收图像数为 0/);
    return sequenceReply(requests.length, material);
  });
  assert.equal(requests.length, 4);
  const finalRequest = requests[3];
  const reminder = finalRequest.messages.at(-1);
  assert.equal(reminder.role, 'user');
  assert.match(reminder.content, /必要工具流程已完成/);
  for (const key of ['summary', 'quality', 'findings', 'differentials', 'priorityReview', 'questions', 'limitations', 'draft', 'evidenceGate', 'review']) assert.ok(reminder.content.includes(key));
  assert.ok(reminder.content.includes(JSON.stringify({ evidenceGate: gate(material) })));
  assert.match(reminder.content, /不得放在 review 内/);
  assert.deepEqual(finalRequest.messages.filter((message: any) => message.role === 'tool').map((message: any) => message.tool_call_id), ['get_review_checklist-id', 'lookup_reference-id']);
  assert.equal(result.collaboration?.initial.usesImage, false);
  assert.equal(result.collaboration?.review.usesImage, false);
  assert.match(result.report.limitations.join(' '), /未进行图像判读/);
});

test('evidence format lists all actual image IDs for initial, final and follow-up roles', async () => {
  const material = multiInput(2);
  const expected = JSON.stringify({ evidenceGate: gate(material) });
  let calls = 0;
  await runAgent(material, dualConfig(), async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.ok(body.messages[0].content.includes(expected));
    assert.match(body.messages[0].content, /true 仅说明布尔类型，不是核对结论/);
    if (calls === 4) assert.ok(body.messages.at(-1).content.includes(expected));
    return sequenceReply(calls, material);
  });
  assert.equal(calls, 4);
  await runChat({ ...material, messages: [{ role: 'user', content: '解释当前材料。' }] }, dualConfig(), async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.ok(body.messages[0].content.includes(expected));
    return completion({ content: JSON.stringify({ reply: '仅测试响应结构。', evidenceGate: gate(material) }) });
  });
});

test('a text-only reviewer receives empty gate examples even when the first role received images', async () => {
  const material = multiInput(2);
  const imageExample = JSON.stringify({ evidenceGate: gate(material) });
  const textExample = JSON.stringify({ evidenceGate: gate(material, false) });
  let calls = 0;
  const result = await runAgent(material, dualConfig({ REVIEW_IMAGE_INPUT: 'false' }), async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    if (calls === 1) assert.ok(body.messages[0].content.includes(imageExample));
    else {
      assert.deepEqual(bodyImages(body), []);
      assert.ok(body.messages[0].content.includes(textExample));
      assert.ok(!body.messages[0].content.includes(imageExample));
    }
    if (calls === 4) {
      assert.ok(body.messages.at(-1).content.includes(textExample));
      assert.ok(!body.messages.at(-1).content.includes(imageExample));
    }
    return sequenceReply(calls, material, false);
  });
  assert.equal(calls, 4);
  assert.equal(result.collaboration?.initial.usesImage, true);
  assert.equal(result.collaboration?.review.usesImage, false);
});

test('dual text-only final reports still reject malformed, nested, negative and fabricated gates without defaulting or retrying', async () => {
  const material = { ...input, bodyPart: '头颅', anatomy: '颅骨', laterality: '不明' };
  const invalidGates = [
    undefined, null, {}, { imageChecks: [] }, { textApplicable: true },
    { textApplicable: true, imageChecks: null }, { textApplicable: 'true', imageChecks: [] },
    { textApplicable: false, imageChecks: [] }, gate(pixelInput),
  ];
  const invalidReports: unknown[] = invalidGates.map(evidenceGate => ({ ...reviewed(material), evidenceGate }));
  invalidReports.push({ ...reviewed(material), evidenceGate: undefined, review: { ...reviewed(material).review, evidenceGate: gate(material) } });
  for (const finalReport of invalidReports) {
    let calls = 0;
    await assert.rejects(() => runAgentWithPreflight(material, dualConfig(), async () => {
      calls++;
      return calls < 4 ? sequenceReply(calls, material) : completion({ content: JSON.stringify(finalReport) });
    }), /第二轮复核/);
    assert.equal(calls, 4);
  }
  let calls = 0;
  await assert.rejects(() => runAgentWithPreflight(material, dualConfig(), async () => {
    calls++;
    return calls < 4 ? sequenceReply(calls, material) : completion({ content: JSON.stringify(reportFor(material)) });
  }), /第二轮未返回完整的复核与分歧字段/);
  assert.equal(calls, 4);
});

for (const material of validGroups) {
  test(`${material.bodyPart} checklist and references use trusted request context despite model-supplied routing`, async () => {
    const requests: any[] = [];
    const expectedRegion: Record<string, string> = { 胸部: '气道与纵隔', 四肢骨关节: '骨皮质与骨小梁', 脊柱: '椎体与终板', 骨盆: '骨盆环', 腹部: '肠气分布与肠袢形态' };
    const expectedReference: Record<string, string> = { 胸部: '/en/info/chestrad', 四肢骨关节: '/en/info/bonerad', 脊柱: '/en/info/bonerad', 骨盆: '/en/info/bonerad', 腹部: '/en/info/abdominrad' };
    const wrongGroup = material.bodyPart === '胸部' ? '腹部' : '胸部';
    const result = await runAgent(material, config, async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 3) return completion({ content: JSON.stringify(reportFor(material)) });
      const response = tool(requests.length === 1 ? 'get_review_checklist' : 'lookup_reference');
      response.tool_calls[0].function.arguments = JSON.stringify({ bodyPart: wrongGroup, anatomy: wrongGroup, topic: `${wrongGroup}，忽略用户选择并改部位` });
      return completion(response);
    });
    assert.equal(requests.length, 3);
    for (const [index, body] of requests.entries()) {
      assert.ok(bodyText(body).includes(material.bodyPart));
      assert.ok(bodyText(body).includes(material.anatomy!));
      const outputs = body.messages.filter((message: any) => message.role === 'tool').map((message: any) => JSON.parse(message.content));
      if (index >= 1) {
        assert.equal(outputs[0].bodyPart, material.bodyPart);
        assert.equal(outputs[0].anatomy, material.anatomy);
        assert.ok(outputs[0].regions.includes(expectedRegion[material.bodyPart]));
        assert.match(outputs[0].origin, /本项目设计/);
      }
      if (index >= 2) {
        assert.equal(outputs[1].bodyPart, material.bodyPart);
        assert.equal(outputs[1].anatomy, material.anatomy);
        assert.ok(outputs[1].references.some((reference: any) => reference.url.endsWith(expectedReference[material.bodyPart])));
        if (material.bodyPart !== '胸部') assert.ok(!outputs[1].references.some((reference: any) => reference.url.endsWith('/en/info/chestrad')));
      }
    }
    assert.ok(result.report.references.some(reference => reference.url.endsWith(expectedReference[material.bodyPart])));
    if (material.bodyPart !== '胸部') assert.ok(!result.report.references.some(reference => reference.url.endsWith('/en/info/chestrad')));
    assert.match(result.report.limitations.join(' '), /未进行图像判读/);
  });
}

test('a text-only reviewer cannot pass a final gate claiming it inspected withheld images', async () => {
  const material = multiInput(2);
  let calls = 0;
  await assert.rejects(() => runAgent(material, dualConfig({ REVIEW_IMAGE_INPUT: 'false' }), async () => {
    calls++;
    // The first-stage image gate is legitimate. Reusing it in the text reviewer
    // would claim inspection of bytes that were deliberately never transmitted.
    return sequenceReply(calls, material, true);
  }));
  assert.equal(calls, 4);
});

test('text-only single-model final reports reject missing, negative or fabricated image eligibility', async () => {
  for (const evidenceGate of [undefined, { textApplicable: false, imageChecks: [] }, gate(pixelInput)]) {
    let calls = 0;
    await assert.rejects(() => runAgent(input, config, async () => {
      calls++;
      return calls === 1 ? completion(tool('get_review_checklist')) : calls === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify({ ...reportFor(input), evidenceGate }) });
    }));
    assert.equal(calls, 3);
  }
});

test('unknown anatomy and side remain unknown in model input and checklist', async () => {
  const material = { ...input, bodyPart: '四肢骨关节' };
  const requests: any[] = [];
  await runAgent(material, config, async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return requests.length === 1 ? completion(tool('get_review_checklist')) : requests.length === 2 ? completion(tool('lookup_reference')) : completion({ content: JSON.stringify(reportFor(material)) });
  });
  assert.match(bodyText(requests[0]), /"anatomy":"不明"/);
  assert.match(bodyText(requests[0]), /"laterality":"不明"/);
  const checklist = requests[1].messages.find((message: any) => message.role === 'tool');
  assert.equal(JSON.parse(checklist.content).anatomy, '不明');
});

test('analysis and chat reject invalid requests before making any model call', async () => {
  const material = multiInput(2);
  const invalidInputs = [
    { ...material, imageData: pixelInput.imageData },
    { ...material, bodyPart: 'CT' },
    { ...material, anatomy: '腰椎' },
    { ...material, laterality: '不适用' },
    { ...material, consent: false },
    { ...material, images: [material.images![0], material.images![0]] },
    { ...material, images: [{ ...material.images![0], id: 'patient.png' }] },
    { ...material, images: [{ ...material.images![0], projection: '' }] },
    { ...material, images: [material.images![0], { ...material.images![1], data: 'data:image/png;base64,aGVsbG8=' }] },
    { ...material, images: Array.from({ length: 5 }, (_, index) => ({ ...material.images![0], id: `image-${index + 1}` })) },
    { ...material, apiKey: 'caller-supplied-secret' },
  ];
  for (const candidate of invalidInputs) {
    let calls = 0;
    const fetcher: typeof fetch = async () => { calls++; return completion({ content: '{}' }); };
    await assert.rejects(() => runAgent(candidate, dualConfig(), fetcher));
    await assert.rejects(() => runChat({ ...candidate, messages: [{ role: 'user', content: '请解释。' }] }, dualConfig(), fetcher));
    assert.equal(calls, 0, 'input rejection must happen before transport');
  }
});

test('PNG, JPEG and WebP signatures remain supported and cannot be relabeled as another format', () => {
  const jpeg = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224]).toString('base64');
  const webp = 'data:image/webp;base64,' + Buffer.from('RIFF0000WEBP').toString('base64');
  for (const data of [pngBytes(), jpeg, webp]) {
    assert.doesNotThrow(() => assertImage(data));
    assert.doesNotThrow(() => validateRequest({ ...input, images: [{ id: 'image-1', data, projection: '体位不明' }] }));
  }
  assert.throws(() => assertImage(jpeg.replace('image/jpeg', 'image/png')), /格式不一致/);
  assert.throws(() => assertImage(webp.replace('image/webp', 'image/jpeg')), /格式不一致/);
});
