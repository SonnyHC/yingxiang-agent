import test from 'node:test';
import assert from 'node:assert/strict';
import type { AnalysisProgress, AnalysisStreamEvent, AnalyzeInput } from '../lib/contracts';
import { runAgent, runChat } from '../lib/agent';
import { resolveConfig } from '../lib/providers';
import { resolveStudyReview, studyReviewFormatProblem, StudyReviewError } from '../lib/study-review';
import { analyzeSchema, inputImages, studyContext, validateLiveInput } from '../lib/validation';
import { demoAnalysis } from '../lib/demo';
import { POST as analyzePost } from '../app/api/analyze/route';
import { POST as chatPost } from '../app/api/chat/route';
import { GET as statusGet } from '../app/api/status/route';
import { acquire } from '../lib/server';
import { readFileSync } from 'node:fs';
import { EXAMPLE_CASES } from '../lib/example-cases';
import { loadPreparedImage, serializeStudyRequest } from '../lib/public-example-transport';
import { resolvePublicExamples } from '../lib/resolve-public-examples';

// Synthetic bytes test contracts only. No patient data, credentials or network.
globalThis.fetch = async () => { throw new Error('External network disabled'); };
const pixels = 'data:image/png;base64,iVBORw0KGgo=';
const input: AnalyzeInput = {
  mode: 'live', bodyPart: '部位不明', anatomy: '不明', laterality: '不明', projection: '体位不明', autoDetectStudy: true,
  clinicalContext: 'PRIVATE_CONTEXT_TEST', observations: '', question: '',
  images: [{ id: 'image-1', data: pixels, projection: '体位不明' }, { id: 'image-2', data: pixels, projection: '体位不明' }],
};
const dual = resolveConfig({ MODEL_PIPELINE: 'dual', VISION_PROVIDER: 'qwen', VISION_API_KEY: 'private-test-vision', REVIEW_PROVIDER: 'deepseek', REVIEW_API_KEY: 'private-test-review', REVIEW_IMAGE_INPUT: 'false' });
const checks = () => ({ images: inputImages(input).map(image => ({
  id: image.id, bodyPart: '四肢骨关节', anatomy: '膝关节', laterality: '不明', projection: '体位不明',
  ordinaryRadiograph: true as boolean | null, readable: true as boolean | null, regionMatch: 'uncertain', identification: 'confident', needsConfirmation: false, reason: 'PRIVATE_PREFLIGHT_REASON',
})) });
const completion = (value: unknown) => Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: typeof value === 'string' ? value : JSON.stringify(value) } }] });
type Wire = { model: string; messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[] }[]; tools?: { function: { name: string } }[] };
const preflight = (wire: Wire) => String(wire.messages[0].content).includes('STUDY_REVIEW_V1');
const initial = (wire: Wire) => String(wire.messages[0].content).includes('本轮只作首轮观察');
const metadata = (wire: Wire) => {
  const content = wire.messages.find(message => Array.isArray(message.content))!.content;
  assert.ok(Array.isArray(content)); return JSON.parse(content[0].text!.split('\n').at(-1)!);
};
function transport(candidate: unknown = checks(), override?: (wire: Wire, init?: RequestInit) => Response | Promise<Response> | undefined) {
  const sent: Wire[] = [];
  const fetcher: typeof fetch = async (_url, init) => {
    const wire: Wire = JSON.parse(String(init?.body)); sent.push(wire);
    const replaced = override?.(wire, init); if (replaced) return replaced;
    if (preflight(wire)) return completion(candidate);
    if (String(wire.messages[0].content).includes('本轮为医生追问')) return completion('本轮仅核对文字。');
    if (wire.tools?.length) return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-' + sent.length, type: 'function', function: { name: wire.tools[0].function.name, arguments: '{}' } }] } }] });
    const hasPixels = wire.messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url'));
    const evidenceGate = { textApplicable: true, imageChecks: hasPixels ? inputImages(input).map(({ id }) => ({ id, ordinaryRadiograph: true, readable: true, matchesRequestedRegion: true })) : [] };
    return completion({ ...demoAnalysis('quality').report, draft: '【影像所见】合成流程测试。', applicable: true, evidenceGate, review: { agreements: [], disagreements: [], unresolved: [] } });
  };
  return { sent, fetcher };
}
const expectCode = (code: string) => (error: unknown) => error instanceof StudyReviewError && error.code === code;
function resolve(candidate = checks(), material = input) { return resolveStudyReview(candidate, inputImages(material), studyContext(material), !!material.studyConfirmed, { autoDetectStudy: material.autoDetectStudy, projection: material.projection }); }
let sequence = 0;
function request(material: unknown = input, accept = 'application/x-ndjson', signal?: AbortSignal, ip = 'v17-' + sequence++) {
  return new Request('https://local.invalid/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json', accept, 'cf-connecting-ip': ip }, body: JSON.stringify(material), signal });
}
async function streamed(material: unknown, fetcher: typeof fetch) {
  const previous = globalThis.fetch; globalThis.fetch = fetcher;
  try {
    const response = await analyzePost(request(material));
    assert.equal(response.status, 200); assert.match(response.headers.get('content-type')!, /application\/x-ndjson/);
    const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as AnalysisStreamEvent);
    assert.equal(events.filter(event => event.type !== 'progress').length, 1);
    return events;
  } finally { globalThis.fetch = previous; }
}

test('visitors can read model status and use analyze and chat without a session', async () => {
  const status = await statusGet();
  assert.equal(status.status, 200);
  const settings = await status.json() as { configured: boolean };
  assert.equal(settings.configured, true);
  assert.doesNotMatch(JSON.stringify(settings), /synthetic-test-key-not-real|synthetic-review-not-real/);
  const demo = { mode: 'demo', caseId: 'quality', bodyPart: '胸部' };
  const analysis = await analyzePost(request(demo, 'application/json'));
  const chat = await chatPost(request({ ...demo, messages: [{ role: 'user', content: '请解释体位。' }] }, 'application/json'));
  for (const response of [status, analysis, chat]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.has('set-cookie'), false);
    assert.match(response.headers.get('cache-control') || '', /no-store/);
  }
  assert.equal((await analysis.json() as { mode: string }).mode, 'demo');
  assert.equal((await chat.json() as { mode: string }).mode, 'demo');
});

test('every prepared example restores the exact preview and keeps local, redacted and desktop images inline', async t => {
  t.mock.method(globalThis, 'fetch', async (path: string) => Response.json(JSON.parse(readFileSync('public' + path, 'utf8'))));
  for (const example of EXAMPLE_CASES) {
    const key = example.image!.preparedId;
    const prepared = await loadPreparedImage(key, new AbortController().signal);
    const view = { id: 'image-1', projection: '体位不明', data: prepared.data };
    const file = { id: 'image-2', projection: '侧位', data: pixels };
    const material = { ...input, images: [view, file], physicianDrafts: [
      { text: '综合稿' }, { imageId: file.id, text: '本地图稿' }, { imageId: view.id, text: '示例图稿' },
    ] };
    const displayed = { ...view, ...prepared, name: example.image!.filename };
    const sameNameUpload = { ...file, name: displayed.name };
    const compact = JSON.parse(serializeStudyRequest(material, [displayed, sameNameUpload], 'web'));
    assert.deepEqual(compact.images, [{ id: view.id, projection: view.projection, exampleId: key }, file]);
    assert.deepEqual(compact.physicianDrafts, material.physicianDrafts);
    assert.deepEqual(resolvePublicExamples(compact), material);
    assert.deepEqual(JSON.parse(serializeStudyRequest(material, [displayed, sameNameUpload], 'desktop')), material);
    for (const changed of [
      { ...displayed, redacted: true },
      { ...displayed, data: pixels },
      { ...view, name: displayed.name },
    ]) {
      const current = { ...view, data: changed.data };
      const sent = serializeStudyRequest({ ...input, images: [current] }, [changed], 'web');
      assert.deepEqual(JSON.parse(sent).images, [current]);
    }
  }
});

test('public example drafts survive streaming analysis and regional chat, isolated from both first reads', async t => {
  const physicianDrafts = [{ imageId: 'image-1', text: 'PRIVATE_EXAMPLE_DRAFT' }, { text: 'PRIVATE_WHOLE_DRAFT' }];
  const draftComparison = [{ imageId: 'image-1', agreements: ['一致'], discrepancies: [], omissions: [] },
    { agreements: [], discrepancies: ['综合分歧'], omissions: ['综合遗漏'] }];
  const key = EXAMPLE_CASES[0].image!.preparedId;
  const material = { ...input, physicianDrafts,
    images: [{ id: 'image-1', projection: '体位不明', exampleId: key }, input.images![1]] };
  const mock = transport(checks(), body => {
    if (!preflight(body) && !initial(body) && !body.tools && !String(body.messages[0].content).includes('本轮为医生追问')) {
      return completion({ ...demoAnalysis('quality').report, draftComparison,
        review: { agreements: [], disagreements: [], unresolved: [] }, evidenceGate: { textApplicable: true, imageChecks: [] } });
    }
  });
  const events = await streamed(material, mock.fetcher);
  const final = events.at(-1)!;
  assert.ok(final.type === 'result');
  assert.deepEqual(final.analysis.report.draftComparison, draftComparison);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_.*_DRAFT/);
  t.mock.method(globalThis, 'fetch', mock.fetcher);
  const chat = await chatPost(request({ ...material, messages: [{ role: 'user', content: '圈选处？' }],
    region: { id: 1, imageId: 'image-1', x: 0.1, y: 0.1, width: 0.2, height: 0.2 } }, 'application/json'));
  assert.equal(chat.status, 200);
  assert.equal(mock.sent.length, 8);
  for (const body of mock.sent) {
    const independent = preflight(body) || initial(body);
    assert.deepEqual(metadata(body).physicianDrafts, independent ? undefined : physicianDrafts);
    assert.deepEqual(metadata(body).providedImages.map((image: {id: string}) => image.id), ['image-1', 'image-2']);
    if (independent) assert.doesNotMatch(JSON.stringify(body), /PRIVATE_(EXAMPLE|WHOLE)_DRAFT/);
  }
});

test('analysis and regional chats resolve mixed public references and uploaded pixels before the model sees them', async t => {
  const mock = transport();
  t.mock.method(globalThis, 'fetch', mock.fetcher);
  const key = EXAMPLE_CASES[0].image!.preparedId;
  const expected = JSON.parse(readFileSync('public/examples/prepared/' + key + '.json', 'utf8')).data;
  const material = { ...input, images: [{ id: 'image-1', projection: '体位不明', exampleId: key }, input.images![1]] };
  for (const [post, body] of [
    [analyzePost, material],
    [chatPost, { ...material, intent: 'ask', messages: [{ role: 'user', content: '这个区域有什么局限？' }],
      region: { id: 1, imageId: 'image-1', x: 0.1, y: 0.1, width: 0.2, height: 0.2 } }],
  ] as const) {
    const before = mock.sent.length;
    assert.equal((await post(request(body, 'application/json'))).status, 200);
    const content = mock.sent[before].messages[1].content;
    assert.ok(Array.isArray(content));
    assert.deepEqual(content.filter(part => part.type === 'image_url').map(part => part.image_url?.url), [expected, pixels]);
  }
});

test('invalid, ambiguous and oversized public reference lists stop before any model request', async t => {
  const mock = transport();
  t.mock.method(globalThis, 'fetch', mock.fetcher);
  const view = { id: 'image-1', projection: '正位', exampleId: EXAMPLE_CASES[0].image!.preparedId };
  for (const images of [
    [{ ...view, data: pixels }], [{ ...view, exampleId: '__proto__' }], [{ ...view, exampleId: '/examples/chest-pa.jpg' }],
    [{ ...view, exampleId: 'https://unlisted.invalid/photo' }], [{ ...view, url: '/unlisted.jpg' }], Array(5).fill(view),
  ]) {
    assert.equal((await analyzePost(request({ ...input, images }, 'application/json'))).status, 400);
  }
  assert.equal(mock.sent.length, 0);
  const large = Buffer.alloc(8 * 1024 * 1024);
  large.set([255, 216, 255]);
  const expanded = resolvePublicExamples({ ...input, images: [view,
    { id: 'image-2', projection: '侧位', data: 'data:image/jpeg;base64,' + large.toString('base64') }] });
  assert.throws(() => validateLiveInput(analyzeSchema.parse(expanded)), /总大小/);
});

test('public analysis and chat reject cross-origin POSTs before handling the case', async () => {
  for (const post of [analyzePost, chatPost]) {
    const req = request({}, 'application/json');
    req.headers.set('origin', 'https://other.invalid');
    const response = await post(req);
    assert.equal(response.status, 400);
    assert.match((await response.json() as { error: string }).error, /跨站/);
  }
});

test('live public requests run directly and discard consent flags sent by older clients', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const legacy of [{}, { consent: true }, { consent: false }]) {
      const mock = transport();
      globalThis.fetch = mock.fetcher;
      const material = { ...input, ...legacy };
      const analysis = await analyzePost(request(material, 'application/json'));
      assert.equal(analysis.status, 200);
      assert.equal((await analysis.json() as { mode: string }).mode, 'live');
      const chat = await chatPost(request({ ...material, messages: [{ role: 'user', content: '请解释局限。' }] }, 'application/json'));
      assert.equal(chat.status, 200);
      assert.equal((await chat.json() as { mode: string }).mode, 'live');
      assert.ok(mock.sent.length > 0);
      for (const wire of mock.sent) assert.equal('consent' in metadata(wire), false);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('confident auto selection preserves unknown projection/side and exact image order', () => {
  const candidate = checks(); candidate.images.reverse();
  const resolved = resolve(candidate).study;
  assert.deepEqual(resolved, { bodyPart: '四肢骨关节', anatomy: '膝关节', laterality: '不明', projection: '体位不明', source: 'model', images: input.images!.map(({ id, projection }) => ({ id, projection })) });
  assert.equal(input.bodyPart, '部位不明', 'input must not mutate');
});

test('auto uses concrete projections and skull aliases without assuming unknown views', () => {
  const candidate = checks();
  candidate.images[0] = { ...candidate.images[0], bodyPart: '头颅', anatomy: '头颅', projection: '正位' };
  candidate.images[1] = { ...candidate.images[1], bodyPart: '头颅', anatomy: '颅骨', projection: '侧位' };
  assert.equal(resolve(candidate).study.anatomy, '颅骨'); assert.equal(resolve(candidate).study.projection, '多体位');
  candidate.images[1].projection = '无法确认'; assert.equal(resolve(candidate).study.projection, '体位不明');
});

for (const variant of ['missing-confidence', 'uncertain', 'confirmation', 'unknown-region', 'unknown-anatomy'] as const) test(`auto requires confirmation: ${variant}`, () => {
  const candidate = checks();
  if (variant === 'missing-confidence') Reflect.deleteProperty(candidate.images[1], 'identification');
  if (variant === 'uncertain') candidate.images[1].identification = 'uncertain';
  if (variant === 'confirmation') candidate.images[1].needsConfirmation = true;
  if (variant === 'unknown-region') { candidate.images[1].bodyPart = '部位不明'; candidate.images[1].anatomy = '不明'; }
  if (variant === 'unknown-anatomy') candidate.images[1].anatomy = '不明';
  assert.throws(() => resolve(candidate), expectCode('STUDY_CONFIRMATION_REQUIRED'));
});
for (const field of ['ordinaryRadiograph', 'readable'] as const) for (const value of [false, null]) test(`auto cannot bypass ${field}=${value}`, () => {
  const candidate = checks(); candidate.images[1][field] = value;
  assert.throws(() => resolve(candidate, { ...input, studyConfirmed: true }), expectCode(field === 'readable' ? 'IMAGE_UNREADABLE' : 'IMAGE_NOT_SUPPORTED'));
});

test('auto rejects contradictory or incomplete image sets', () => {
  const candidate = checks(); candidate.images[1].anatomy = '踝关节';
  assert.throws(() => resolve(candidate), expectCode('STUDY_MISMATCH'));
  candidate.images.pop(); assert.throws(() => resolve(candidate), expectCode('IMAGE_NOT_SUPPORTED'));
});

test('explicit selection is never replaced even with autoDetectStudy true', () => {
  const candidate = checks(); candidate.images.forEach(image => { image.regionMatch = 'match'; });
  const explicit = { ...input, bodyPart: '四肢骨关节', anatomy: '膝关节' };
  assert.equal(resolve(candidate, explicit).study.source, 'user');
  assert.throws(() => resolve(candidate, { ...explicit, anatomy: '踝关节', studyConfirmed: true }), expectCode('STUDY_MISMATCH'));
});

test('auto resolution feeds all downstream model calls, report labels and subsequent chat', async () => {
  const mock = transport(); const result = await runAgent(input, dual, mock.fetcher);
  assert.equal(result.study?.source, 'model');
  assert.equal(metadata(mock.sent[0]).bodyPart, '部位不明');
  for (const wire of mock.sent.slice(1)) { assert.equal(metadata(wire).anatomy, '膝关节'); assert.equal(metadata(wire).laterality, '不明'); }
  const explicitChecks = checks(); explicitChecks.images.forEach(image => { image.regionMatch = 'match'; });
  const chat = transport(explicitChecks);
  await runChat({ ...input, bodyPart: result.study!.bodyPart, anatomy: result.study!.anatomy, laterality: result.study!.laterality, messages: [{ role: 'user', content: '请解释局限。' }] }, dual, chat.fetcher);
  assert.equal(metadata(chat.sent.at(-1)!).anatomy, '膝关节');
});

test('progress follows actual calls and tools, uses real role models and contains no supplied content', async () => {
  const events: AnalysisProgress[] = [];
  const mock = transport(undefined, wire => {
    const latest = events.at(-1);
    // fetch is invoked before its running event: no model completion is fabricated.
    if (preflight(wire)) assert.equal(latest?.stage, 'input');
    return undefined;
  });
  await runAgent(input, dual, mock.fetcher, { onProgress: progress => events.push(progress) });
  assert.deepEqual(events.map(({ stage, status }) => `${stage}:${status}`), ['input:running', 'input:done', 'study-review:running', 'study-review:done', 'vision:running', 'vision:done', 'checklist:running', 'checklist:done', 'reference:running', 'reference:done', 'review:running', 'review:done']);
  for (const event of events) {
    if (['study-review', 'vision'].includes(event.stage)) assert.equal(event.model, dual.vision.model);
    if (['checklist', 'reference', 'review'].includes(event.stage)) assert.equal(event.model, dual.review!.model);
    assert.ok(event.elapsedMs >= 0);
  }
  assert.ok(events.every((event, i) => !i || event.elapsedMs >= events[i - 1].elapsedMs));
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|private-test-|base64|iVBOR/);
});

test('candidate diagnostics identify anatomy and laterality rules without model values', () => {
  for (const field of ['anatomy', 'laterality'] as const) {
    const candidate = checks();
    candidate.images[0][field] = field === 'anatomy' ? 'PRIVATE_INVALID_ANATOMY' : '不适用';
    assert.deepEqual(studyReviewFormatProblem(candidate, inputImages(input)), {
      kind: 'SCHEMA', issues: [{ path: `$.images[0].${field}`, code: 'custom' }],
    });
  }
});

test('one format correction resends original constraints and every image, with safe diagnostics and real call events', async () => {
  const savedWarn = console.warn;
  try {
    for (const explicit of [false, true]) for (const kind of ['JSON_PARSE', 'SCHEMA', 'IMAGE_IDS']) {
      const diagnostics: unknown[][] = []; console.warn = (...args: unknown[]) => { diagnostics.push(args); };
      const candidate = checks(); if (explicit) candidate.images.forEach(image => { image.regionMatch = 'match'; });
      const material = explicit ? { ...input, bodyPart: '四肢骨关节', anatomy: '膝关节' } : input;
      const malformed = structuredClone(candidate);
      if (kind === 'SCHEMA') malformed.images[0].laterality = 'PRIVATE_MODEL_VALUE';
      if (kind === 'IMAGE_IDS') malformed.images[0].id = 'image-private-model-id';
      let attempts = 0;
      const mock = transport(candidate, wire => preflight(wire) && ++attempts === 1 ? completion(kind === 'JSON_PARSE' ? 'PRIVATE_RAW_INVALID_JSON' : malformed) : undefined);
      const events: AnalysisProgress[] = [];
      const result = await runAgent(material, dual, mock.fetcher, { onProgress: event => events.push(event) });
      assert.equal(attempts, 2); assert.equal(mock.sent.length, 6);
      assert.equal(result.study?.bodyPart, '四肢骨关节');
      assert.deepEqual(mock.sent[1].messages.slice(0, 2), mock.sent[0].messages);
      assert.equal(mock.sent[1].messages.length, 3);
      assert.match(String(mock.sent[1].messages[2].content), /唯一一次格式纠正/);
      assert.doesNotMatch(JSON.stringify(mock.sent[1]), /PRIVATE_MODEL_VALUE|PRIVATE_RAW_INVALID_JSON|image-private-model-id/);
      const preflightEvents = events.filter(event => event.stage === 'study-review');
      assert.deepEqual(preflightEvents.map(event => event.status), ['running', 'done', 'running', 'done']);
      assert.match(preflightEvents[2].detail, /唯一一次格式纠正/);
      assert.equal(diagnostics.length, 1); assert.match(JSON.stringify(diagnostics), new RegExp(kind));
      if (kind === 'SCHEMA') assert.match(JSON.stringify(diagnostics), /\$\.images\[0\]\.laterality/);
      assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE_|private-test-|image-|base64|iVBOR/);
    }
  } finally { console.warn = savedWarn; }
});

test('two invalid preflights stop with one retryable terminal error and separate JSON/schema diagnostics', async () => {
  const savedWarn = console.warn; const diagnostics: unknown[][] = []; console.warn = (...args: unknown[]) => { diagnostics.push(args); };
  try {
    let attempts = 0;
    const mock = transport(undefined, wire => preflight(wire) ? completion(++attempts === 1 ? 'PRIVATE_BROKEN_JSON' : { PRIVATE_UNKNOWN_KEY: 'PRIVATE_VALUE' }) : undefined);
    const events = await streamed(input, mock.fetcher);
    assert.equal(attempts, 2); assert.equal(mock.sent.length, 2);
    const terminal = events.at(-1)!; assert.equal(terminal.type, 'error');
    if (terminal.type === 'error') {
      assert.match(terminal.error, /未完整返回图像核对格式.*请重试/);
      assert.equal(terminal.code, undefined); assert.equal(terminal.studyReview, undefined);
    }
    assert.equal(events.filter(event => event.type !== 'progress').length, 1);
    assert.equal(diagnostics.length, 1);
    assert.match(JSON.stringify(diagnostics), /JSON_PARSE/); assert.match(JSON.stringify(diagnostics), /SCHEMA/);
    assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE_|image-|base64/);
  } finally { console.warn = savedWarn; }
});

test('actual unsupported, unreadable, conflict and uncertain decisions are never format-retried', async () => {
  for (const variant of ['unsupported', 'unreadable', 'conflict', 'uncertain']) {
    const candidate = checks();
    if (variant === 'unsupported') candidate.images[0].ordinaryRadiograph = false;
    if (variant === 'unreadable') candidate.images[0].readable = false;
    if (variant === 'conflict') candidate.images[0].regionMatch = 'mismatch';
    if (variant === 'uncertain') { candidate.images[0].identification = 'uncertain'; candidate.images[0].needsConfirmation = true; }
    const mock = transport(candidate);
    await assert.rejects(runAgent({ ...input, studyConfirmed: true }, dual, mock.fetcher), expectCode(variant === 'unsupported' ? 'IMAGE_NOT_SUPPORTED' : variant === 'unreadable' ? 'IMAGE_UNREADABLE' : variant === 'conflict' ? 'STUDY_MISMATCH' : 'STUDY_CONFIRMATION_REQUIRED'));
    assert.equal(mock.sent.length, 1, variant);
  }
});

test('a malformed result containing a refusal or uncertainty cannot use format correction to reverse it', async () => {
  const savedWarn = console.warn; console.warn = () => {};
  try {
    for (const variant of ['unsupported', 'unreadable', 'conflict', 'uncertain']) {
      const candidate = checks(); Reflect.deleteProperty(candidate.images[0], 'reason');
      if (variant === 'unsupported') candidate.images[0].ordinaryRadiograph = false;
      if (variant === 'unreadable') candidate.images[0].readable = false;
      if (variant === 'conflict') candidate.images[0].regionMatch = 'mismatch';
      if (variant === 'uncertain') candidate.images[0].identification = 'uncertain';
      const mock = transport(candidate);
      await assert.rejects(runAgent(input, dual, mock.fetcher), /未完整返回图像核对格式/);
      assert.equal(mock.sent.length, 1, variant);
    }
  } finally { console.warn = savedWarn; }
});

test('cancellation after an invalid preflight prevents the correction fetch', async () => {
  const savedWarn = console.warn; console.warn = () => {};
  try {
    const controller = new AbortController(); const mock = transport(null);
    await assert.rejects(runAgent(input, dual, mock.fetcher, { signal: controller.signal, onProgress: event => {
      if (event.stage === 'study-review' && event.status === 'done') controller.abort();
    } }), (error: unknown) => error instanceof Error && error.name === 'AbortError');
    assert.equal(mock.sent.length, 1);
  } finally { console.warn = savedWarn; }
});

test('rejected preflight shows Qwen response before one terminal error; review not reached', async () => {
  const candidate = checks(); candidate.images[0].ordinaryRadiograph = false;
  const mock = transport(candidate); const events = await streamed(input, mock.fetcher);
  assert.deepEqual(events.filter(event => event.type === 'progress').map(event => `${event.progress.stage}:${event.progress.status}`), ['input:running', 'input:done', 'study-review:running', 'study-review:done']);
  assert.deepEqual(mock.sent.map(wire => wire.model), [dual.vision.model]);
  const last = events.at(-1)!; assert.equal(last.type, 'error'); if (last.type === 'error') assert.equal(last.code, 'IMAGE_NOT_SUPPORTED');
});

test('no fake done events when a model declines required tools', async () => {
  const events: AnalysisProgress[] = []; const mock = transport(undefined, wire => wire.tools?.length ? completion('暂不能调用') : undefined);
  await assert.rejects(runAgent(input, dual, mock.fetcher, { onProgress: event => events.push(event) }), /必要的复核工具流程/);
  assert.ok(events.some(event => event.stage === 'checklist' && event.status === 'running'));
  assert.ok(!events.some(event => event.stage === 'checklist' && event.status === 'done'));
  assert.ok(!events.some(event => event.stage === 'review'));
});

test('downstream evidence gates still reject after successful auto detection', async () => {
  const mock = transport(undefined, wire => initial(wire) ? completion({ evidenceGate: { textApplicable: true, imageChecks: [] } }) : undefined);
  await assert.rejects(runAgent(input, dual, mock.fetcher), expectCode('IMAGE_NOT_SUPPORTED')); assert.equal(mock.sent.length, 2);
});

test('JSON clients keep results and 409/422 statuses; streaming result is opt-in', async () => {
  const saved = globalThis.fetch;
  try {
    for (const accept of ['application/json', 'application/x-ndjson;q=0']) {
      globalThis.fetch = transport().fetcher; const response = await analyzePost(request(input, accept));
      assert.equal(response.status, 200); assert.match(response.headers.get('content-type')!, /application\/json/);
      assert.equal((await response.json() as { study: { source: string } }).study.source, 'model');
    }
    for (const status of [409, 422]) {
      const candidate = checks(); if (status === 409) candidate.images[0].identification = 'uncertain'; else candidate.images[0].readable = false;
      globalThis.fetch = transport(candidate).fetcher; const response = await analyzePost(request(input, 'application/json'));
      assert.equal(response.status, status); assert.ok((await response.json() as { studyReview?: unknown }).studyReview);
    }
  } finally { globalThis.fetch = saved; }
});

test('stream yields one result with study and no fabricated model events for demo', async () => {
  const events = await streamed(input, transport().fetcher); const last = events.at(-1)!;
  assert.equal(last.type, 'result'); if (last.type === 'result') assert.equal(last.analysis.study?.source, 'model');
  const demo = await streamed({ mode: 'demo', caseId: 'quality', bodyPart: '胸部' }, globalThis.fetch);
  assert.equal(demo.length, 1); assert.equal(demo[0].type, 'result');
});

test('partial stream ends with one safe upstream error, no result or fabricated completion', async () => {
  const mock = transport(undefined, wire => initial(wire) ? new Response('PRIVATE_UPSTREAM_KEY', { status: 401 }) : undefined);
  const events = await streamed(input, mock.fetcher);
  assert.equal(events.at(-1)?.type, 'error'); assert.doesNotMatch(JSON.stringify(events), /PRIVATE_UPSTREAM/);
  assert.ok(!events.some(event => event.type === 'progress' && event.progress.stage === 'vision' && event.progress.status === 'done'));
});

test('final JSON format retry produces progress and one valid terminal result in stream and JSON routes', async t => {
  t.mock.method(console, 'warn', () => {});
  for (const accept of ['application/x-ndjson', 'application/json']) {
    let finals = 0;
    const mock = transport(undefined, wire => {
      if (preflight(wire) || initial(wire) || wire.tools?.length) return;
      if (++finals === 1) return completion('{"draft":"PRIVATE_REPORT_FORMAT_TEST');
    });
    if (accept === 'application/x-ndjson') {
      const events = await streamed(input, mock.fetcher);
      const retry = events.findIndex(event => event.type === 'progress' && event.progress.stage === 'review' && /自动纠正一次/.test(event.progress.detail));
      assert.ok(retry > 0);
      assert.equal(events.at(-1)?.type, 'result');
      assert.equal(events.at(-2)?.type, 'progress');
      assert.ok(events.some(event => event.type === 'progress' && event.progress.stage === 'review' && event.progress.status === 'done'));
      assert.doesNotMatch(JSON.stringify(events), /PRIVATE_REPORT_FORMAT_TEST/);
    } else {
      const saved = globalThis.fetch; globalThis.fetch = mock.fetcher;
      try {
        const response = await analyzePost(request(input, accept));
        assert.equal(response.status, 200);
        assert.match((await response.json() as { report: { draft: string } }).report.draft, /合成流程测试/);
      } finally { globalThis.fetch = saved; }
    }
    assert.equal(finals, 2);
    assert.equal(mock.sent.filter(preflight).length, 1);
    assert.equal(mock.sent.filter(initial).length, 1);
    assert.equal(mock.sent.filter(wire => wire.tools?.length).length, 2);
  }
});

test('failed final JSON correction emits one error and never a review completion or result', async t => {
  t.mock.method(console, 'warn', () => {});
  const mock = transport(undefined, wire => !preflight(wire) && !initial(wire) && !wire.tools?.length ? completion('{"draft":"PRIVATE_INVALID_REPORT') : undefined);
  const events = await streamed(input, mock.fetcher);
  assert.equal(events.at(-1)?.type, 'error');
  assert.equal(mock.sent.length, 6);
  assert.ok(!events.some(event => event.type === 'result' || event.type === 'progress' && event.progress.stage === 'review' && event.progress.status === 'done'));
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_INVALID_REPORT/);
});

test('cancelling during final format correction aborts upstream and releases the stream permit', async t => {
  t.mock.method(console, 'warn', () => {});
  const stuck = stall(); let finals = 0;
  const mock = transport(undefined, (wire, init) => {
    if (preflight(wire) || initial(wire) || wire.tools?.length) return;
    return ++finals === 1 ? completion('{"draft":"格式错误') : stuck.fetcher('https://local.invalid', init);
  });
  const saved = globalThis.fetch; globalThis.fetch = mock.fetcher;
  const controller = new AbortController(); const req = request(input, 'application/x-ndjson', controller.signal);
  try {
    const response = await analyzePost(req); const upstream = await stuck.signal;
    await response.body!.cancel();
    assert.equal(upstream.aborted, true); assert.equal(finals, 2); assertPermitsFree(req);
  } finally { controller.abort(); globalThis.fetch = saved; }
});

test('invalid stream input terminates without calling any model; text cannot auto-select region', async () => {
  const mock = transport(); assert.equal((await streamed({ ...input, autoDetectStudy: 'yes' }, mock.fetcher))[0].type, 'error');
  const events = await streamed({ ...input, images: [], observations: '人工文字' }, mock.fetcher);
  assert.equal(events.at(-1)?.type, 'error'); assert.equal(mock.sent.length, 0);
});

test('JSON, NDJSON and chat preserve temporary provider failures and expose only fixed diagnostic fields', async t => {
  const logs: string[] = [];
  t.mock.method(console, 'info', (...args: unknown[]) => logs.push(args.join(' ')));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    return new Response('PRIVATE_PROVIDER_ERROR', { status: 503, headers: { 'Retry-After': '30' } });
  });
  for (const accept of ['application/json', 'application/x-ndjson']) {
    const response = await analyzePost(request(input, accept));
    const stream = accept === 'application/x-ndjson';
    const data = stream ? JSON.parse((await response.text()).trim().split('\n').at(-1)!) : await response.json();
    assert.equal(response.status, stream ? 200 : 503);
    assert.equal(data.code, 'MODEL_TEMPORARILY_UNAVAILABLE');
    if (stream) { assert.equal(data.status, 503); assert.equal(data.type, 'error'); }
  }
  const response = await chatPost(request({ ...input, messages: [{ role: 'user', content: 'PRIVATE_FOLLOWUP' }] }));
  assert.equal(response.status, 503);
  const body = await response.json() as { code: string };
  assert.equal(body.code, 'MODEL_TEMPORARILY_UNAVAILABLE');
  assert.equal(attempts, 3);
  assert.match(logs.join(' '), /ANALYSIS_TERMINAL.*study-review/);
  assert.doesNotMatch(logs.join(' '), /PRIVATE_|base64|image-1/);
});

test('the receipt and terminal log share a browser request ID and discard malformed IDs', async t => {
  const records: [string, { requestId?: string }][] = [];
  t.mock.method(console, 'info', (event: string, fields: string) => records.push([event, JSON.parse(fields)]));
  for (const id of ['0123456789abcdef', 'PRIVATE_CONTEXT_TEST']) {
    const req = request({ mode: 'invalid' }, 'application/json');
    req.headers.set('X-Analysis-Id', id);
    assert.equal((await analyzePost(req)).status, 400);
  }
  assert.deepEqual(records.map(([event, data]) => [event, data.requestId]), [
    ['ANALYSIS_RECEIVED', '0123456789abcdef'], ['ANALYSIS_TERMINAL', '0123456789abcdef'], ['ANALYSIS_TERMINAL', undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE_CONTEXT_TEST/);
});

test('Vercel clients have separate analysis permits and one client cannot claim extra permits', () => {
  const original = process.env.VERCEL;
  process.env.VERCEL = '1';
  const permits: (() => void)[] = [];
  const client = (address: string, forwarded = 'ignored') => new Request('https://local.invalid', {
    headers: { 'x-vercel-forwarded-for': address, 'cf-connecting-ip': forwarded },
  });
  try {
    permits.push(acquire(client('192.0.2.1')), acquire(client('192.0.2.1')));
    assert.throws(() => acquire(client('192.0.2.1', 'another')), /请求较多/);
    permits.push(acquire(client('192.0.2.2')));
  } finally {
    permits.forEach(release => release());
    if (original === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = original;
  }
});

function stall() {
  let started!: (signal: AbortSignal) => void;
  const signal = new Promise<AbortSignal>(resolve => { started = resolve; });
  // Deliberately non-cooperative fetch: cancellation must not await its settlement.
  const fetcher: typeof fetch = (_url, init) => { started(init!.signal!); return new Promise(() => {}); };
  return { signal, fetcher };
}

test('a slow model response keeps sending whitespace without adding a progress event', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const stuck = stall();
  t.mock.method(globalThis, 'fetch', stuck.fetcher);
  const response = await analyzePost(request());
  const reader = response.body!.getReader();
  try {
    const decode = (bytes?: Uint8Array) => new TextDecoder().decode(bytes);
    assert.equal(decode((await reader.read()).value), ' ');
    const signal = await stuck.signal;
    let chunk: string;
    do {
      chunk = decode((await reader.read()).value);
    } while (!chunk.includes('"stage":"study-review"'));
    t.mock.timers.tick(5_000);
    assert.equal(decode((await reader.read()).value), ' ');
    await reader.cancel();
    assert.equal(signal.aborted, true);
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
});

test('the web deployment returns a terminal timeout before its function deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = process.env.VERCEL;
  process.env.VERCEL = '1';
  const stuck = stall();
  t.mock.method(globalThis, 'fetch', stuck.fetcher);
  const controller = new AbortController();
  try {
    const response = await analyzePost(request(input, 'application/x-ndjson', controller.signal));
    const outbound = await stuck.signal;
    t.mock.timers.tick(285_000);
    const terminal = JSON.parse((await response.text()).trim().split('\n').at(-1)!);
    assert.equal(outbound.aborted, true);
    assert.equal(terminal.code, 'ANALYSIS_TIMEOUT');
    assert.equal(terminal.status, 504);
  } finally {
    controller.abort();
    if (original === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = original;
  }
});
function assertPermitsFree(req: Request) {
  const first = acquire(req); let second: (() => void) | undefined;
  try { second = acquire(req); } finally { first(); second?.(); }
}
for (const method of ['request-abort', 'reader-cancel'] as const) test(`${method} aborts outbound and releases the route concurrency permit`, async () => {
  const saved = globalThis.fetch; const stuck = stall(); globalThis.fetch = stuck.fetcher;
  const controller = new AbortController(); const req = request(input, 'application/x-ndjson', controller.signal);
  try {
    const response = await analyzePost(req); const upstream = await stuck.signal;
    if (method === 'request-abort') controller.abort(new Error('PRIVATE_ABORT_REASON'));
    else await response.body!.cancel();
    assert.equal(upstream.aborted, true); assertPermitsFree(req);
    if (method === 'request-abort') {
      const text = await response.text(); assert.doesNotMatch(text, /PRIVATE_ABORT/);
      const events = text.trim().split('\n').map(line => JSON.parse(line));
      assert.equal(events.at(-1).code, 'REQUEST_CANCELLED'); assert.equal(events.filter(event => event.type !== 'progress').length, 1);
    }
  } finally { controller.abort(); globalThis.fetch = saved; }
});

test('JSON analyze and chat abort quickly and release permits', async () => {
  for (const post of [analyzePost, chatPost]) {
    const saved = globalThis.fetch; const stuck = stall(); globalThis.fetch = stuck.fetcher;
    const controller = new AbortController(); const req = request({ ...input, ...(post === chatPost ? { messages: [{ role: 'user', content: '解释局限' }] } : {}) }, 'application/json', controller.signal);
    try {
      const pending = post(req); const upstream = await stuck.signal; controller.abort();
      const response = await pending; assert.equal(response.status, 499); assert.equal((await response.json() as { code: string }).code, 'REQUEST_CANCELLED');
      assert.equal(upstream.aborted, true); assertPermitsFree(req);
    } finally { controller.abort(); globalThis.fetch = saved; }
  }
});

test('actual operation timeout aborts provider; route reports a single timeout terminal', async () => {
  const stuck = stall();
  const pending = runAgent(input, dual, stuck.fetcher, { timeoutMs: 15 }); const upstream = await stuck.signal;
  await assert.rejects(pending, (error: unknown) => error instanceof Error && error.name === 'TimeoutError'); assert.equal(upstream.aborted, true);
  const saved = globalThis.fetch; const routeStuck = stall(); globalThis.fetch = routeStuck.fetcher;
  const controller = new AbortController(); const req = request(input, 'application/x-ndjson', controller.signal);
  try {
    const response = await analyzePost(req); await routeStuck.signal;
    controller.abort(new DOMException('PRIVATE_TIMEOUT_DETAIL', 'TimeoutError'));
    const text = await response.text(); assert.doesNotMatch(text, /PRIVATE_TIMEOUT/);
    const events = text.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(events.at(-1).code, 'ANALYSIS_TIMEOUT'); assert.equal(events.filter(event => event.type !== 'progress').length, 1); assertPermitsFree(req);
  } finally { controller.abort(); globalThis.fetch = saved; }
});

test('cancelling a stalled provider response body cancels its reader', async () => {
  const controller = new AbortController(); let cancelled = false; let reading!: () => void;
  const started = new Promise<void>(resolve => { reading = resolve; });
  const fetcher: typeof fetch = async () => new Response(new ReadableStream({ pull() { reading(); return new Promise(() => {}); }, cancel() { cancelled = true; } }, { highWaterMark: 0 }));
  const pending = runAgent(input, dual, fetcher, { signal: controller.signal }); await started; controller.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof Error && error.name === 'AbortError'); assert.equal(cancelled, true);
});

test('decoded ordinary-film pixels are supported, raw DICOM metadata cannot enter payload', async () => {
  const mock = transport(); await runAgent(input, dual, mock.fetcher);
  assert.match(String(mock.sent[0].messages[0].content), /DICOM 解码/);
  assert.match(String(mock.sent[1].messages[0].content), /DICOM 解码/);
  await assert.rejects(runAgent({ ...input, images: input.images!.map(image => ({ ...image, patientName: 'PRIVATE_DICOM_NAME' })) }, dual, mock.fetcher), /输入字段格式有误/);
  assert.doesNotMatch(JSON.stringify(mock.sent), /PRIVATE_DICOM_NAME/);
});

test('auto requires consistent known side coverage; unknown side is never filled in', () => {
  const candidate = checks(); candidate.images[0].laterality = '左侧'; candidate.images[1].laterality = '双侧';
  assert.throws(() => resolve(candidate), expectCode('STUDY_MISMATCH'));
  candidate.images[1].laterality = '不明'; assert.equal(resolve(candidate).study.laterality, '不明');
});

test('configured status alone emits no model-call events', async () => {
  const events: AnalysisProgress[] = []; const mock = transport();
  const unconfigured = resolveConfig({ MODEL_PIPELINE: 'dual', VISION_PROVIDER: 'qwen' });
  await assert.rejects(runAgent(input, unconfigured, mock.fetcher, { onProgress: event => events.push(event) }), /模型配置尚未完成/);
  assert.equal(mock.sent.length, 0); assert.ok(events.every(event => !event.model));
});
