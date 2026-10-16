import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare, Response, Log, LogLevel } from 'miniflare';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const bundled = await build({
  absWorkingDir: projectRoot,
  entryPoints: ['tests/agent.worker.ts'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  write: false,
});
const script = bundled.outputFiles[0].text;
const reply = '本轮只有人工文字，没有读取影像。';
const redirectedUrl = 'https://redirect-target.invalid/never-call';
const redirectError = '模型接口返回了重定向，本次已停止，请核对官方 API 地址。';

for (const provider of ['qwen', 'deepseek']) {
  for (const upstreamStatus of [200, 302]) {
    await test(`Workers ${provider} request ${upstreamStatus === 200 ? 'accepts a model response' : 'rejects redirects without forwarding credentials'}`, async () => {
      const sent = [];
      const expectedUrl = provider === 'qwen'
        ? 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
        : 'https://api.deepseek.com/chat/completions';
      const fakeKey = `worker-test-${provider}-not-a-real-key`;
      const mf = new Miniflare({
        modules: true,
        script,
        compatibilityDate: '2026-05-15',
        log: new Log(LogLevel.ERROR),
        // No request leaves this callback, including an unexpected redirect.
        outboundService: async request => {
          const recorded = {
            url: request.url,
            method: request.method,
            authorization: request.headers.get('Authorization'),
            body: undefined,
          };
          sent.push(recorded);
          if (request.url !== expectedUrl) {
            return new Response('Unexpected outbound destination blocked by test', { status: 502 });
          }
          recorded.body = await request.json();
          if (upstreamStatus === 302) {
            return new Response(`Private upstream diagnostic ${fakeKey}`, {
              status: 302,
              headers: { Location: redirectedUrl },
            });
          }
          return Response.json({ choices: [{ message: { role: 'assistant', content: reply }, finish_reason: 'stop' }] });
        },
      });
      try {
        const response = await mf.dispatchFetch(`https://worker-test.invalid/?provider=${provider}`);
        const result = await response.json();
        assert.equal(sent.length, 1, 'Native fetch must issue one request and never follow a redirect');
        assert.equal(sent[0].url, expectedUrl);
        assert.equal(sent[0].method, 'POST');
        assert.equal(sent[0].authorization, `Bearer ${fakeKey}`);
        assert.equal(sent[0].body.stream, false);
        if (upstreamStatus === 200) {
          assert.equal(response.status, 200);
          assert.equal(result.reply, reply);
          assert.equal(result.usesImage, false);
        } else {
          assert.equal(response.status, 400);
          assert.equal(result.error, redirectError);
        }
        const returned = JSON.stringify(result);
        assert.ok(!returned.includes(fakeKey));
        assert.ok(!returned.includes(redirectedUrl));
        assert.ok(!returned.includes('Private upstream diagnostic'));
      } finally {
        await mf.dispose();
      }
    });
  }
}
