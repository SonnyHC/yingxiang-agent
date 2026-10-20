import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import { Miniflare, Response, Log, LogLevel } from 'miniflare';
import { syntheticAuthBindings, syntheticSessionCookie } from '../tests/auth-fixture.mjs';
const bundled = await build({ entryPoints: ['tests/agent-progress.worker.ts'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false, external: ['cloudflare:workers', 'node:crypto'] });
const input = { mode: 'live', bodyPart: '部位不明', anatomy: '不明', laterality: '不明', projection: '体位不明', autoDetectStudy: true, consent: true, clinicalContext: 'Synthetic contract test', observations: '', question: '', images: [{ id: 'image-1', data: 'data:image/png;base64,iVBORw0KGgo=', projection: '体位不明' }] };

for (const mode of ['stream', 'json']) await test(`Workers incoming ${mode} TCP reset aborts native model fetch and releases permits`, { timeout: 15000 }, async () => {
  let reached;
  const started = new Promise(resolve => { reached = resolve; });
  let finishOutbound;
  const mf = new Miniflare({
    unsafeDirectSockets: [{ host: '127.0.0.1', port: 0 }],
    modules: true, script: bundled.outputFiles[0].text, compatibilityDate: '2026-05-15',
    compatibilityFlags: ['nodejs_compat', 'enable_request_signal'], log: new Log(LogLevel.ERROR),
    bindings: { ...syntheticAuthBindings, MODEL_PIPELINE: 'dual', VISION_PROVIDER: 'qwen', VISION_API_KEY: 'fake-worker-vision', REVIEW_PROVIDER: 'deepseek', REVIEW_API_KEY: 'fake-worker-review', REVIEW_IMAGE_INPUT: 'false' },
    // No external request is possible, including unexpected destinations.
    outboundService: async request => {
      const body = await request.json();
      assert.equal(request.url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
      assert.equal(body.model, 'qwen3.8-max');
      reached();
      return new Promise(resolve => { finishOutbound = () => resolve(Response.json({ choices: [] })); });
    },
  });
  let client; let upstream;
  try {
    const url = new URL('/api/analyze', await mf.unsafeGetDirectURL());
    let headersReceived;
    const headers = new Promise(resolve => { headersReceived = resolve; });
    client = http.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': 'offline-native-cancel', accept: mode === 'stream' ? 'application/x-ndjson' : 'application/json', cookie: syntheticSessionCookie() } }, response => {
      upstream = response; response.on('error', () => {}); response.on('data', () => {}); headersReceived(response);
    });
    client.on('error', () => {});
    client.end(JSON.stringify(input));
    await started;
    if (mode === 'stream') assert.match((await headers).headers['content-type'], /application\/x-ndjson/);
    // A real TCP RST represents an interrupted connection. A graceful FIN can
    // be treated as a half-close by this workerd version until its next write.
    client.socket.resetAndDestroy();
    upstream?.destroy(); client.destroy();
    // Only read state after the real incoming abort; polling never advances
    // application progress. Bound the test and avoid spending the rate budget.
    let state;
    for (let attempt = 0; attempt < 50; attempt++) {
      state = await (await mf.dispatchFetch('https://test.invalid/state')).json();
      if (state.incomingAborted && state.outboundAborted) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(state.incomingAborted, true, 'requires enable_request_signal in the runtime: ' + JSON.stringify(state));
    assert.equal(state.outboundAborted, true, 'native provider fetch signal must be aborted');
    assert.equal(state.outboundCalls, 1, 'review provider must never be reached');
    assert.equal(state.permitsFree, true, 'both concurrency slots must be available after disconnect');
  } finally {
    upstream?.destroy(); client?.destroy(); finishOutbound?.(); await mf.dispose();
  }
});
