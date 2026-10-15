import test from 'node:test';
import assert from 'node:assert/strict';
import { demoAnalysis, demoReply } from '../lib/demo';
import { runAgent, runChat } from '../lib/agent';
import { analyzeSchema, assertImage, validateLiveInput, reportSchema } from '../lib/validation';
import type { AnalyzeInput } from '../lib/contracts';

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
    assert.match(demoReply(id, '能确定诊断吗'), /未进行图像推理/);
    result.report.quality.push('modified');
    assert.ok(!demoAnalysis(id).report.quality.includes('modified'));
  }
  assert.throws(() => demoAnalysis('unknown'));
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

test('a model cannot skip the required tool workflow', async () => {
  await assert.rejects(() => runAgent(input, config, async () => completion({ role: 'assistant', content: JSON.stringify(demoAnalysis('quality').report) })), /未完成必要/);
});

test('upstream failures never silently replace live analysis with teaching content', async () => {
  await assert.rejects(() => runAgent(input, config, async () => new Response('secret upstream diagnostic ' + config.apiKey, { status: 401 })), e => {
    assert.match(String(e), /密钥无效/); assert.ok(!String(e).includes(config.apiKey)); return true;
  });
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
