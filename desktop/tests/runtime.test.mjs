import { build } from 'esbuild';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const result = await build({ entryPoints: [fileURLToPath(new URL('../sidecar/runtime.ts', import.meta.url))], platform: 'node', format: 'esm', bundle: true, write: false });
const { execute, errorBody, gateway } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const input = { mode: 'live', bodyPart: '胸部', consent: true, observations: '教学文字示例', messages: [{ role: 'user', content: '复核体位' }] };
const noop = () => {};

test('teaching analysis stays offline and uploaded images require consent', async () => {
  const offline = () => { throw new Error('unexpected model call'); };
  assert.equal((await execute('analyze', { mode: 'demo', bodyPart: '胸部' }, noop, offline)).mode, 'demo');
  await assert.rejects(execute('chat', { ...input, consent: false }, noop, offline), /确认/);
});

test('review requests send no device identifiers or credentials to the pinned gateway', async () => {
  const data = await execute('chat', input, noop, async (url, init) => {
    assert.equal(url, gateway + '/v1/chat/completions?role=review');
    assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
    assert.equal(JSON.parse(init.body).model, 'deepseek-flash');
    assert.equal(init.redirect, 'error');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '教学测试回复' } }] });
  });
  assert.equal(data.reply, '教学测试回复');
});

test('first read sends the vision role, reports real progress and respects cancellation', async () => {
  const controller = new AbortController();
  const events = [];
  const { messages, ...analysisInput } = input;
  await assert.rejects(execute('analyze', analysisInput, p => events.push(p), async (url, init) => {
    assert.equal(url, gateway + '/v1/chat/completions?role=vision');
    assert.equal(JSON.parse(init.body).model, 'qwen3.8-max');
    controller.abort();
    throw init.signal.reason;
  }, controller.signal), error => errorBody(error).code === 'REQUEST_CANCELLED');
  assert.ok(events.some(e => e.stage === 'input' && e.status === 'done'));
});

test('status validates the sponsored model pair and preserves the published recipients', async () => {
  const status = { configured: false, pipeline: 'dual', models: [{ role: 'vision', model: 'qwen3.8-max', imageInput: true }, { role: 'review', model: 'deepseek-flash', imageInput: true }], dataRecipients: ['阿里云百炼（通义千问）', 'DeepSeek'] };
  const data = await execute('status', null, noop, async url => {
    assert.equal(url, gateway + '/v1/status');
    return Response.json(status);
  });
  assert.equal(data.configured, false);
  assert.deepEqual(data.dataRecipients, status.dataRecipients);
  await assert.rejects(execute('status', null, noop, async () => Response.json({})), /配置/);
});

test('desktop IPC preserves a temporary model error for chat JSON and the terminal analysis event', async () => {
  let calls = 0;
  let failure;
  await assert.rejects(execute('chat', input, noop, async () => {
    calls++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
  }), error => {
    failure = errorBody(error);
    return failure.status === 429 && failure.code === 'MODEL_TEMPORARILY_UNAVAILABLE';
  });
  assert.equal(calls, 2);

  // Replace only the native IPC call. The actual bridge and transport handle its terminal result.
  const transport = await build({
    entryPoints: [fileURLToPath(new URL('../ui/transport.ts', import.meta.url))],
    platform: 'node', format: 'esm', bundle: true, write: false,
    plugins: [{ name: 'offline-tauri', setup(builder) {
      builder.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({ path: 'ipc', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: `export class Channel {} export async function invoke() { return ${JSON.stringify({ type: 'error', ...failure })} }`,
      }));
    } }],
  });
  const { requestDesktop } = await import('data:text/javascript;base64,' + Buffer.from(transport.outputFiles[0].contents).toString('base64'));
  const init = { method: 'POST', body: JSON.stringify(input) };
  const chat = await requestDesktop('/api/chat', init);
  assert.equal(chat.status, 429);
  assert.deepEqual(await chat.json(), { error: failure.error, code: failure.code });
  const analysis = await requestDesktop('/api/analyze', init);
  assert.equal(analysis.status, 200);
  assert.match(analysis.headers.get('content-type'), /application\/x-ndjson/);
  assert.deepEqual(JSON.parse((await analysis.text()).trim()), { type: 'error', ...failure });
});
