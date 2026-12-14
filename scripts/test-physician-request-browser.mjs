// Start a local web build, then run TEST_BASE_URL=http://127.0.0.1:5173 node scripts/test-physician-request-browser.mjs.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
assert.match(baseURL, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/, 'Use a local preview.');
const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(process.env.PLAYWRIGHT_MODULE)
  : createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
after(() => browser.close());

const history = '仅限本次测试的病史。';
const first = '第一幅的原始记录。\n  保留缩进。';
const second = '第二幅的原始记录。';
const overall = '本次检查的综合原稿。';
const changed = '修改后留待下次发送的原稿。';
const revision = '医生只修改了报告正文。';
const aiText = n => '【影像所见】第' + n + '轮初稿所见。\n【提示】第' + n + '轮初稿意见。';

function study(input) {
  return {
    bodyPart: '胸部', anatomy: '胸部', laterality: '不适用', projection: 'PA（后前位）', source: 'model',
    images: input.images.map(({ id }) => ({ id, projection: 'PA（后前位）' })),
  };
}

function result(input, n) {
  return {
    mode: 'live', model: 'test', generatedAt: '2026-12-12T01:00:00Z',
    steps: [], study: study(input), report: {
      summary: '分析摘要' + n, quality: [], findings: [], differentials: [], references: [],
      priorityReview: [], questions: [], limitations: [], draft: aiText(n),
      draftComparison: input.physicianDrafts?.map(({ imageId }) => {
        const index = input.images.findIndex(view => view.id === imageId);
        return {
          imageId, agreements: index === 0 ? ['首图一致项' + n] : [],
          discrepancies: index === 0 ? ['首图分歧' + n] : [], omissions: imageId ? [] : ['综合遗漏' + n],
        };
      }),
    },
  };
}

async function workbench(t, { hold = false, failAnalysis = false, failChat = false, viewport = { width: 1366, height: 850 } } = {}) {
  const page = await browser.newPage({
    viewport, isMobile: viewport.width < 700, hasTouch: viewport.width < 700, locale: 'zh-CN', reducedMotion: 'reduce',
    acceptDownloads: true, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(10_000);
  const errors = [], analyses = [], chats = [];
  const gate = Promise.withResolvers();
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    gate.resolve();
    try {
      if ((!t.passed || errors.length) && process.env.TEST_OUTPUT_DIR) {
        mkdirSync(process.env.TEST_OUTPUT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.TEST_OUTPUT_DIR, 'physician-' + t.name.split(' ')[0] + '.png') });
      }
      assert.deepEqual(errors, [], 'No uncaught UI errors');
    } finally { await page.close(); }
  });

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/status') {
      return route.fulfill({ json: { configured: true, model: 'test', provider: 'fixture', pipeline: 'single' } });
    }
    if (url.pathname === '/api/analyze') {
      const input = request.postDataJSON();
      const n = analyses.push(input);
      if (n === 1 && hold) await gate.promise;
      if (n === 1 && failAnalysis) return route.fulfill({ status: 503, json: { error: '服务繁忙。' } });
      const event = { type: 'result', analysis: result(input, n) };
      return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify(event) + '\n' });
    }
    if (url.pathname === '/api/chat') {
      const input = request.postDataJSON();
      const n = chats.push(input);
      if (n === 1 && failChat) return route.fulfill({ status: 503, json: { error: '服务繁忙。' } });
      return route.fulfill({ json: { mode: 'live', model: 'test', usesImage: true, reply: '问答回复' + n, study: study(input) } });
    }
    return request.method() === 'GET' ? route.continue() : route.abort();
  });

  const status = page.waitForRequest('**/api/status');
  await page.goto(baseURL + '/workbench');
  await status;
  const button = name => page.getByRole('button', { name, exact: true });
  const composer = page.locator('.reading-chat textarea');
  const feed = page.locator('.reading-chat-feed');
  const panel = page.locator('#draft-panel');
  const note = page.locator('#physician-note');
  const preview = page.locator('.ru-preview img');
  const films = await page.evaluate(() => [0, 1].map(i => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 640;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#777';
    ctx.fillRect(0, 0, 640, 640);
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(60 + i * 80, 70, 320, 400);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  await page.locator('.ru-file-input').setInputFiles(films.map((data, i) => ({
    name: 'fixture-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64'),
  })));
  await page.locator('.ru-thumbnail').nth(1).waitFor();
  await preview.waitFor();
  await button('病例资料').click();
  await page.locator('#clinical-context').fill(history);
  await button('完成').click();
  assert.equal(await composer.inputValue(), '');
  await button('写草稿').click();
  for (const [scope, text] of [['图 1', first], ['图 2', second], ['综合稿', overall]]) {
    await button(scope).click();
    await page.getByLabel(scope === '综合稿' ? scope : scope + ' 草稿', { exact: true }).fill(text);
  }
  await button('完成').click();
  assert.deepEqual([analyses.length, chats.length], [0, 0]);

  async function editFirst() {
    await button('图 1 草稿').click();
    assert.equal(await note.inputValue(), first);
    await note.fill(changed);
    await button('完成').click();
  }

  async function focusRegion() {
    await page.locator('.ru-thumbnail').first().click();
    await button('局部分析').click();
    await page.locator('.rv-embedded .rv-region-tool[aria-pressed=true]').waitFor();
    await preview.evaluate(img => img.decode());
    const box = await page.locator('.ru-preview').boundingBox();
    assert.ok(box && box.height >= 90 && box.width >= 90);
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.62, { steps: 8 });
    await page.mouse.up();
    await page.locator('.reading-chat-chip').waitFor();
  }

  async function exportText() {
    const download = page.waitForEvent('download');
    await button('完整记录 TXT').click();
    const file = await download;
    await panel.getByText(/已发起 TXT 下载/).waitFor();
    return readFileSync(await file.path(), 'utf8');
  }

  const ask = async text => { await composer.fill(text); await button('发送').click(); };
  const completed = n => feed.getByText('分析摘要' + n, { exact: true }).waitFor();
  const replied = n => feed.getByText('问答回复' + n, { exact: true }).waitFor();
  return { page, composer, feed, panel, analyses, chats, gate, button, editFirst, focusRegion, exportText, completed, replied, ask };
}

test('first question, history, regional input and follow-up have independent values and submission scopes', async t => {
  const { page, composer, feed, analyses, chats, button, editFirst, focusRegion, completed, replied } = await workbench(t);
  const question = '请核对整组的标记。';
  const amended = history + '补充病程。';
  const regional = '只解释框内的测试标记。';
  assert.equal(await composer.getAttribute('aria-label'), '输入问题');
  await composer.fill(question);
  await button('病史').click();
  assert.equal(await page.locator('#clinical-context').inputValue(), history);
  await page.locator('#clinical-context').fill(amended);
  await button('完成').click();
  assert.equal(await composer.inputValue(), question);
  await editFirst();
  assert.equal(await composer.inputValue(), question);
  await focusRegion();
  assert.equal(await composer.getAttribute('aria-label'), '输入圈选问题');
  assert.equal(await composer.inputValue(), '');
  await composer.fill(regional);
  await button('发送').click();
  await replied(1);
  assert.equal(chats[0].clinicalContext, amended);
  assert.equal(chats[0].messages.at(-1).content, regional);
  assert.ok(!JSON.stringify(chats[0]).includes(question));
  await button('移除圈选区域').click();
  assert.equal(await composer.inputValue(), question);
  await button('分析全片').click();
  await completed(1);
  assert.equal(analyses[0].clinicalContext, amended);
  assert.equal(analyses[0].question, question);
  assert.equal(analyses[0].physicianDrafts[0].text, changed);
  assert.ok(!JSON.stringify(analyses[0]).includes(regional));
  const sent = feed.getByRole('group', { name:'已发送病例资料' });
  assert.ok((await sent.innerText()).includes(question) && (await sent.innerText()).includes(amended));
  assert.equal(await composer.getAttribute('aria-label'), '输入追问内容');
  assert.equal(await composer.inputValue(), '');
  const followup = '请补充解释。';
  await composer.fill(followup);
  await focusRegion();
  assert.equal(await composer.inputValue(), '');
  await composer.fill('暂时取消本次圈选提问。');
  await button('移除圈选区域').click();
  assert.equal(await composer.inputValue(), followup);
  await button('发送').click();
  await replied(2);
  assert.equal(chats[1].messages.at(-1).content, followup);
  assert.ok(!JSON.stringify(chats[1]).includes('暂时取消本次圈选'));
});

test('mobile region questions keep the send action fully on screen with drafts and multiple lines', async t => {
  const { page, composer, chats, button, focusRegion, replied } = await workbench(t, { viewport: { width: 390, height: 745 } });
  await focusRegion();
  const question = ['圈选位置的标记是什么？', '请逐项比较。', '第一条记录。', '第二条记录。', '第三条记录。'].join('\n');
  await composer.fill(question);
  const send = button('发送');
  for (const height of [745, 800, 844]) {
    await page.setViewportSize({ width: 390, height });
    const rect = await send.boundingBox();
    assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= height && rect.x >= 0 && rect.x + rect.width <= 390,
      'Send button is clipped at 390 × ' + height + ' ' + JSON.stringify(rect));
    assert.equal(await composer.inputValue(), question);
  }
  await send.click();
  await replied(1);
  assert.equal(chats[0].messages.at(-1).content, question);
  assert.equal(chats[0].clinicalContext, history);
  assert.equal(chats[0].physicianDrafts.length, 2);
});

test('exclude toggles individual views, the combined note and history without erasing local text', async t => {
  const { page, button, completed, feed, analyses, exportText } = await workbench(t);
  for (const label of ['图 1 草稿', '图 2 草稿', '综合稿', '病史']) {
    await button('取消随发' + label).click();
    assert.ok(await button('附上' + label).isVisible());
  }
  await button('附上图 2 草稿').click();
  await button('分析全片').click();
  await completed(1);
  const input = analyses[0];
  assert.deepEqual(input.physicianDrafts, [{ imageId: input.images[1].id, text: second }]);
  assert.equal(input.clinicalContext, '');
  assert.equal(input.observations, '');
  assert.doesNotMatch(JSON.stringify(input), /第一幅|综合原稿|测试的病史|fixture-/);
  assert.deepEqual(await feed.locator('.physician-sent p').allTextContents(), [second]);
  await button('报告').click();
  const txt = await exportText();
  assert.ok(txt.includes('图 2\n' + second));
  assert.doesNotMatch(txt, /第一幅|综合原稿|测试的病史/);
  await button('返回阅片助手').click();
  await button('附上图 1 草稿').click();
  await button('图 1 草稿').click();
  assert.equal(await page.locator('#physician-note').inputValue(), first);
});

test('versions keeps in-flight edits local and binds comparison, originals and revisions to their submission', async t => {
  const { page, feed, panel, button, completed, analyses, gate, editFirst, exportText } = await workbench(t, { hold: true });
  const started = page.waitForRequest('**/api/analyze');
  await button('分析全片').click();
  await started;
  await editFirst();
  gate.resolve();
  await completed(1);
  const input = analyses[0];
  assert.equal(input.clinicalContext, history);
  assert.deepEqual(input.physicianDrafts, [
    { imageId: input.images[0].id, text: first }, { imageId: input.images[1].id, text: second }, { text: overall },
  ]);
  await feed.locator('.physician-sent summary').click();
  assert.deepEqual(await feed.locator('.physician-sent p').allTextContents(), [first, second, overall]);
  await button('查看完整分析').click();
  const comparison = page.locator('#findings-panel .draft-comparison');
  assert.match(await comparison.innerText(), /图 1[\s\S]*一致[\s\S]*首图一致项1[\s\S]*分歧[\s\S]*首图分歧1[\s\S]*图 2[\s\S]*未列出分歧或可能遗漏[\s\S]*综合稿[\s\S]*可能遗漏[\s\S]*综合遗漏1/);
  await button('查看并编辑报告草稿').click();
  await panel.getByText('医师原稿', { exact: true }).click();
  await panel.getByText('AI 初稿', { exact: true }).click();
  assert.deepEqual(await panel.locator('.report-original p').allTextContents(), [first, second, overall, aiText(1)]);
  await button('编辑草稿').click();
  assert.equal(await panel.locator('.report-original textarea').count(), 0);
  await page.locator('#draft-findings').fill(revision);
  await button('完成编辑').click();
  const v1 = await exportText();
  for (const text of [first, second, overall, aiText(1), '首图分歧1', '综合遗漏1', revision]) assert.ok(v1.includes(text), text);
  assert.ok(!v1.includes(changed));
  await button('返回阅片助手').click();
  await button('重新分析').click();
  await completed(2);
  assert.equal(analyses[1].physicianDrafts[0].text, changed);
  await button('报告').click();
  const versions = panel.getByRole('combobox', { name: '报告版本' });
  assert.equal(await versions.inputValue(), '2');
  const v2 = await exportText();
  assert.ok(v2.includes(changed) && v2.includes(aiText(2)) && v2.includes('首图分歧2'));
  assert.doesNotMatch(v2, /第一幅|第1轮|首图分歧1|医生只修改/);
  await versions.selectOption('1');
  assert.equal(await button('编辑草稿').count(), 0);
  assert.equal(await exportText(), v1);
});

test('retry resends exactly the failed analysis after changes to text and attachments', async t => {
  const { button, completed, analyses, composer, feed, editFirst, exportText } = await workbench(t, { failAnalysis: true });
  const question = '本次发送的问题。';
  await composer.fill(question);
  await button('分析全片').click();
  await button('重试本次分析').waitFor();
  assert.equal(analyses[0].question, question);
  assert.equal(await composer.inputValue(), '');
  await composer.fill('下一次的问题。');
  await editFirst();
  await button('取消随发综合稿').click();
  await button('取消随发病史').click();
  await button('重试本次分析').click();
  await completed(2);
  assert.deepEqual(analyses[1], analyses[0]);
  assert.equal(await feed.getByText(question, { exact: true }).count(), 1);
  await button('报告').click();
  const txt = await exportText();
  assert.ok(txt.includes(first) && txt.includes(history) && txt.includes(overall) && !txt.includes(changed));
});

test('followup sends all included notes, restricts regional chat and drops incompatible earlier context', async t => {
  const { button, feed, completed, replied, chats, analyses, ask, focusRegion } = await workbench(t);
  await button('分析全片').click();
  await completed(1);
  await ask('全片追问。');
  await replied(1);
  assert.deepEqual(chats[0].physicianDrafts, analyses[0].physicianDrafts);
  assert.match(chats[0].reportContext, /第1轮初稿所见/);
  await focusRegion();
  assert.equal(await button('取消随发图 2 草稿').count(), 0);
  await ask('仅问圈选区域。');
  await replied(2);
  const region = chats[1];
  assert.equal(region.region.imageId, analyses[0].images[0].id);
  assert.deepEqual(region.physicianDrafts, [{ imageId: region.region.imageId, text: first }, { text: overall }]);
  assert.equal(region.reportContext, undefined);
  assert.doesNotMatch(JSON.stringify(region), /第二幅|全片追问|问答回复1/);
  assert.deepEqual(await feed.locator('.physician-sent').last().locator('p').allTextContents(), [first, overall]);
  await button('移除圈选区域').click();
  await button('取消随发病史').click();
  await button('取消随发综合稿').click();
  await ask('排除资料后的追问。');
  await replied(3);
  assert.deepEqual(chats[2].physicianDrafts, analyses[0].physicianDrafts.slice(0, 2));
  assert.doesNotMatch(JSON.stringify(chats[2]), /测试的病史|综合原稿|问答回复|第1轮初稿/);
});

test('region-retry keeps one original question and only the selected film and study drafts', async t => {
  const { button, feed, chats, focusRegion, editFirst, ask, replied } = await workbench(t, { failChat: true });
  await focusRegion();
  await ask('重试局部提问。');
  await button('重试本次提问').waitFor();
  await editFirst();
  await button('重试本次提问').click();
  await replied(2);
  assert.deepEqual(chats[1], chats[0]);
  assert.deepEqual(chats[1].physicianDrafts, [{ imageId: chats[1].region.imageId, text: first }, { text: overall }]);
  assert.equal(await feed.getByText('重试局部提问。', { exact: true }).count(), 1);
});

test('accepted keeps a regional reply with its submitted drafts when the full study uses changed text', async t => {
  const { button, panel, focusRegion, editFirst, ask, replied, completed, exportText } = await workbench(t);
  await focusRegion();
  await ask('准备采纳的局部提问。');
  await replied(1);
  await editFirst();
  await button('加入报告草稿').click();
  await button('报告').click();
  const local = await exportText();
  assert.ok(local.includes(first) && local.includes(overall) && local.includes('问答回复1'));
  assert.doesNotMatch(local, /第二幅|修改后留待下次发送|【AI 初稿】/);
  await button('返回阅片助手').click();
  await button('移除圈选区域').click();
  await button('分析全片').click();
  await completed(1);
  await button('报告').click();
  const versions = panel.getByRole('combobox', { name: '报告版本' });
  assert.equal(await versions.inputValue(), '2');
  const full = await exportText();
  assert.ok(full.includes(changed) && full.includes(second) && full.includes(overall));
  assert.doesNotMatch(full, /第一幅|问答回复1/);
  await versions.selectOption('1');
  const archived = await exportText();
  assert.ok(archived.includes(first) && archived.includes('问答回复1') && archived.includes('已过期'));
  assert.doesNotMatch(archived, /第二幅|修改后留待下次发送|【AI 初稿】/);
  await button('返回阅片助手').click();
  assert.equal(await button('加入报告草稿').count(), 0, 'An archived regional answer must stay read-only');
});

test('image-only skips draft comparison and keeps the AI original exportable after clearing the revision', async t => {
  const { page, panel, button, feed, analyses, completed, exportText } = await workbench(t);
  for (const label of ['图 1 草稿', '图 2 草稿', '综合稿', '病史']) await button('取消随发' + label).click();
  await button('分析全片').click();
  await completed(1);
  assert.equal(analyses[0].images.length, 2);
  assert.equal(analyses[0].physicianDrafts, undefined);
  assert.equal(analyses[0].clinicalContext, '');
  assert.equal(await feed.locator('.physician-sent').count(), 0);
  await button('查看完整分析').click();
  assert.equal(await page.locator('#findings-panel .draft-comparison').count(), 0);
  await button('查看并编辑报告草稿').click();
  assert.equal(await panel.getByText('医师原稿', { exact: true }).count(), 0);
  await button('编辑草稿').click();
  await page.waitForFunction(() => document.activeElement?.id === 'draft-findings');
  await page.locator('#draft-findings').fill('');
  await page.locator('#draft-impression').fill('');
  assert.deepEqual(await panel.locator('textarea').evaluateAll(fields => fields.map(field => field.value)), ['', '', '']);
  await button('完成编辑').click();
  assert.ok(await button('导出报告 PDF').isDisabled());
  const txt = await exportText();
  assert.ok(txt.includes(aiText(1)) && txt.includes('正文已清空'));
  assert.doesNotMatch(txt, /医师原稿|第一幅|第二幅|综合原稿|测试的病史/);
});
