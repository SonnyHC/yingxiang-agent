// Start a local web build, then run TEST_BASE_URL=http://127.0.0.1:5173 node scripts/test-workbench-feedback-browser.mjs.
// Each test gets its own browser context. Only synthetic image pixels and built-in examples are used.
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

const PA = 'PA（后前位）';
const AP = 'AP（前后位）';
const patientHistory = '教学病例甲的输入记录。';
const manualEdit = '人工补写的所见。';
const model = { configured: true, model: 'test', provider: 'fixture', pipeline: 'single' };

function study(input) {
  const projection = input.projection === AP ? AP : PA;
  return {
    bodyPart: '胸部', anatomy: '胸部', laterality: '不适用', projection,
    source: input.studyConfirmed ? 'user' : 'model',
    images: input.images.map(({ id, projection: view }) => ({ id, projection: view === AP ? AP : projection })),
  };
}

function result(input, version) {
  const mark = '批次' + version;
  return {
    mode: 'live', model: mark + '模型', generatedAt: '2026-12-12T0' + version + ':00:00Z',
    steps: [], outputStyle: 'concise', study: input.images?.length ? study(input) : undefined,
    report: {
      summary: mark + '摘要', quality: [], findings: [], differentials: [], references: [],
      priorityReview: [mark + '要点甲', mark + '要点乙'], questions: [], limitations: [mark + '局限'],
      draft: '【影像所见】' + mark + '所见。\n【提示】' + mark + '提示。\n【必要局限】' + mark + '局限。',
    },
  };
}

function confirmation(input) {
  return {
    status: 409,
    json: {
      code: 'STUDY_CONFIRMATION_REQUIRED', error: '请核对体位。',
      studyReview: {
        status: 'needs_confirmation', reason: '体位需核实。',
        suggestedStudy: { bodyPart: '胸部', anatomy: '胸部', laterality: '不适用' },
        images: input.images.map(({ id }) => ({
          id, bodyPart: '胸部', anatomy: '胸部', laterality: '不适用', projection: '体位不明',
          ordinaryRadiograph: true, readable: true, needsConfirmation: true, reason: '体位需核实。',
        })),
      },
    },
  };
}

async function openWorkbench(t, { viewport = { width: 1366, height: 850 }, holdStatus = false } = {}) {
  const page = await browser.newPage({
    viewport, hasTouch: viewport.width < 700, isMobile: viewport.width < 700,
    locale: 'zh-CN', reducedMotion: 'reduce', acceptDownloads: true, serviceWorkers: 'block',
  });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = { analyses: [], chats: [], status: 0 };
  const statusGate = Promise.withResolvers();
  const analysisGate = Promise.withResolvers();
  const mock = { failStatus: holdStatus, failExample: false, pauseAnalysis: false, confirmChat: 0 };
  t.after(async () => {
    statusGate.resolve();
    analysisGate.resolve();
    try {
      if ((!t.passed || errors.length) && process.env.TEST_OUTPUT_DIR) {
        mkdirSync(process.env.TEST_OUTPUT_DIR, { recursive: true });
        const filename = 'feedback-' + t.name.split(' ')[0] + '.png';
        await page.screenshot({ path: path.join(process.env.TEST_OUTPUT_DIR, filename) });
      }
      assert.deepEqual(errors, [], 'No uncaught UI errors');
    } finally {
      await page.close();
    }
  });

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/status') {
      requests.status++;
      if (mock.failStatus) {
        await statusGate.promise;
        return route.fulfill({ status: 503, json: {} });
      }
      return route.fulfill({ json: model });
    }
    if (mock.failExample && url.pathname.startsWith('/examples/prepared/')) {
      return route.fulfill({ status: 503, json: {} });
    }
    if (url.pathname === '/api/analyze') {
      const input = request.postDataJSON();
      const n = requests.analyses.push(input);
      if (mock.pauseAnalysis) {
        await analysisGate.promise;
        return route.fulfill({ status: 503, json: { error: '服务暂时繁忙，请稍后重试。' } });
      }
      const event = { type: 'result', analysis: result(input, n) };
      return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify(event) + '\n' });
    }
    if (url.pathname === '/api/chat') {
      const input = request.postDataJSON();
      const n = requests.chats.push(input);
      if (mock.confirmChat === n) return route.fulfill(confirmation(input));
      return route.fulfill({ json: {
        mode: 'live', model: 'test', usesImage: Boolean(input.images?.length),
        reply: '测试回答' + n, study: input.images?.length ? study(input) : undefined,
      } });
    }
    return request.method() === 'GET' ? route.continue() : route.abort();
  });

  const statusStarted = page.waitForRequest('**/api/status');
  await page.goto(baseURL + '/workbench');
  await statusStarted;
  const button = name => page.getByRole('button', { name, exact: true });
  const composer = page.locator('.reading-chat textarea');
  const feed = page.locator('.reading-chat-feed');
  const draft = page.locator('#draft-panel');
  const fileInput = page.locator('.ru-file-input');
  const preview = page.locator('.ru-preview img');

  async function upload(count = 1) {
    const bytes = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 640;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#777';
      ctx.fillRect(0, 0, 640, 640);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(80, 90, 320, 350);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await fileInput.setInputFiles(Array.from({ length: count }, (_, i) => ({
      name: 'synthetic-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64'),
    })));
    await page.locator('.ru-thumbnail').nth(count - 1).waitFor({ state: 'attached' });
    await preview.waitFor({ state: 'attached' });
  }

  async function sample() {
    await button('教学示例').click();
    await button('载入胸部平片示例').click();
    await preview.waitFor();
  }

  async function analyze() {
    await button('分析全片').click();
    await feed.getByText('批次1摘要', { exact: true }).waitFor();
  }

  async function editReport() {
    await sample();
    await button('病例资料').click();
    await page.locator('#clinical-context').fill(patientHistory);
    await button('完成').click();
    await analyze();
    await button('报告').click();
    await button('编辑草稿').click();
    await page.locator('#draft-findings').fill(manualEdit);
    await button('完成编辑').click();
    await draft.getByText(manualEdit, { exact: true }).waitFor();
  }

  async function focusRegion() {
    await button('局部分析').click();
    await page.locator('.rv-embedded .rv-region-tool[aria-pressed=true]').waitFor();
    const image = page.locator('.ru-preview');
    await image.waitFor();
    await preview.evaluate(img => img.decode());
    const box = await image.boundingBox();
    assert.ok(box && box.height >= 90 && box.width >= 90, 'Region selection needs a usable image');
    await page.mouse.move(box.x + box.width * 0.24, box.y + box.height * 0.35);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.62, { steps: 8 });
    await page.mouse.up();
    await page.locator('.reading-chat-chip').waitFor();
  }

  async function ask(question) {
    await composer.fill(question);
    await button('发送').click();
  }

  async function exportText() {
    const download = page.waitForEvent('download');
    await button('完整记录 TXT').click();
    const file = await download;
    await page.getByText(/已发起 TXT 下载/).first().waitFor();
    return readFileSync(await file.path(), 'utf8');
  }

  return { page, button, composer, feed, draft, fileInput, preview, mock, requests, statusGate, analysisGate,
    upload, sample, analyze, editReport, focusRegion, ask, exportText };
}

test('example-failure keeps the next local image independent', async t => {
  const { page, button, mock, composer, upload, analyze, requests } = await openWorkbench(t);
  mock.failExample = true;
  await button('教学示例').click();
  await button('载入膝关节平片示例').click();
  await page.locator('.studio-image-notice').getByText(/重新载入/).first().waitFor();
  assert.ok(await button('病例资料').isDisabled());
  assert.ok(await button('写草稿').isDisabled());
  assert.ok(await page.locator('.case-actions .case-import').isEnabled());
  assert.equal(await composer.inputValue(), '');
  await upload();
  assert.ok(await button('病例资料').isEnabled());
  assert.ok(await button('写草稿').isEnabled());
  await analyze();
  const [input] = requests.analyses;
  assert.equal(input.clinicalContext, '');
  assert.equal(input.autoDetectStudy, true);
  assert.equal(input.bodyPart, '部位不明');
  assert.equal(input.images.length, 1);
  assert.ok(input.images[0].data.startsWith('data:image/'));
  assert.doesNotMatch([input.anatomy, input.observations, input.question].join(' '), /膝关节|右膝|模拟病史/);
});

test('case-preservation keeps edits and original pixels on cancellation and failed replacements', async t => {
  const { page, draft, preview, button, mock, fileInput, editReport, feed } = await openWorkbench(t);
  await editReport();
  const src = await preview.getAttribute('src');
  await button('隐私遮盖').click();
  await button('关闭放大预览').click();
  await draft.getByText(manualEdit, { exact: true }).waitFor();
  assert.ok(await preview.getAttribute('src') === src);
  await fileInput.setInputFiles({ name: 'damaged.png', mimeType: 'image/png', buffer: Buffer.from('broken') });
  await page.locator('.ru-error').getByText(/补片失败/).waitFor();
  assert.equal(await page.getByRole('alert').filter({ hasText: /补片失败/ }).count(), 1);
  assert.ok(await preview.getAttribute('src') === src);
  assert.match(await draft.innerText(), /人工补写/);
  await button('关闭图片错误提示').click();
  await button('返回阅片助手').click();
  mock.failExample = true;
  await button('教学示例').click();
  await button('载入膝关节平片示例').click();
  await button('载入新病例').click();
  await page.locator('.studio-image-notice').getByText(/重新载入/).first().waitFor();
  assert.ok(await preview.getAttribute('src') === src);
  assert.match(await feed.innerText(), /教学病例甲的输入记录/);
  assert.match(await feed.innerText(), /批次1摘要/);
  await button('报告').click();
  assert.match(await draft.innerText(), /人工补写/);
});

test('projection corrections survive the confirmation request and later questions', async t => {
  const { page, button, sample, analyze, mock, ask, feed, requests, exportText } = await openWorkbench(t);
  mock.confirmChat = 1;
  await sample();
  await analyze();
  await ask('请核对本次体位。');
  await page.locator('.srp-projection select').selectOption(AP);
  await button('确认资料并重新核对').click();
  await feed.getByText('测试回答2', { exact: true }).waitFor();
  await button('病例资料').click();
  assert.equal(await page.locator('#exam-projection').inputValue(), AP);
  await button('完成').click();
  await ask('请继续。');
  await feed.getByText('测试回答3', { exact: true }).waitFor();
  const views = requests.chats.map(input => [input.projection, input.images[0].projection, input.studyConfirmed]);
  assert.deepEqual(views, [[PA, PA, false], [AP, AP, true], [AP, AP, true]]);
  await button('报告').click();
  const original = await exportText();
  assert.match(original, /已过期/);
  assert.match(original, /检查整体体位：PA/);
  assert.doesNotMatch(original, /用户已核对并确认此版本检查资料/);
});

test('prior answers stay read-only after a correction and a new analysis', async t => {
  const { page, button, sample, analyze, mock, ask, feed, requests, exportText } = await openWorkbench(t);
  await sample();
  await analyze();
  await ask('第一次提问。');
  await feed.getByText('测试回答1', { exact: true }).waitFor();
  mock.confirmChat = 2;
  await ask('请更正体位。');
  await page.locator('.srp-projection select').selectOption(AP);
  await button('确认资料并重新核对').click();
  await feed.getByText('测试回答3', { exact: true }).waitFor();
  const old = feed.locator('.reading-chat-answer').filter({ hasText: '测试回答1' });
  assert.match(await old.innerText(), /历史回复/);
  await button('查看上次分析').click();
  assert.match(await page.locator('#findings-panel').innerText(), /下方为上次分析/);
  await button('返回阅片助手').click();
  assert.equal(await button('加入报告草稿').count(), 1);
  assert.doesNotMatch(JSON.stringify(requests.chats.at(-1).messages), /第一次提问|测试回答1/);
  await button('加入报告草稿').click();
  await button('报告').click();
  const corrected = await exportText();
  assert.match(corrected, /检查整体体位：AP/);
  assert.match(corrected, /测试回答3/);
  assert.doesNotMatch(corrected, /测试回答1/);
  await button('返回阅片助手').click();
  await button('重新分析').click();
  await feed.getByText('批次2摘要', { exact: true }).waitFor();
  assert.equal(await button('加入报告草稿').count(), 0);
  await ask('新报告的问题。');
  await feed.getByText('测试回答4', { exact: true }).waitFor();
  assert.doesNotMatch(JSON.stringify(requests.chats.at(-1).messages), /测试回答[13]/);
  assert.equal(await button('加入报告草稿').count(), 1);
});

test('regional-chat reports that the local film was submitted and allows re-adding deleted replies', async t => {
  const { page, button, upload, focusRegion, ask, requests, feed } = await openWorkbench(t);
  await upload();
  await focusRegion();
  await ask('核对圈选区域。');
  await feed.getByText('测试回答1', { exact: true }).waitFor();
  assert.equal(requests.analyses.length, 0);
  assert.ok(requests.chats[0].region && requests.chats[0].images[0].data);
  await page.locator('summary.model-workflow-summary').click();
  const workflow = await page.locator('.workflow-popover').innerText();
  assert.doesNotMatch(workflow, /尚未提交|图片仍在本地/);
  assert.match(workflow, /局部|提问|圈选/);
  await page.keyboard.press('Escape');
  await button('加入报告草稿').click();
  await button('报告').click();
  await button('编辑草稿').click();
  const findings = page.locator('#draft-findings');
  assert.match(await findings.inputValue(), /测试回答1/);
  await findings.fill('');
  await button('完成编辑').click();
  await button('返回阅片助手').click();
  await button('加入报告草稿').click();
  await button('报告').click();
  assert.match(await page.locator('#draft-panel').innerText(), /测试回答1/);
});

test('text-only supports follow-ups, revisions and both exports without activating film actions', async t => {
  const { page, button, feed, ask, requests, draft, exportText } = await openWorkbench(t);
  const written = '用于文字整理的手写记录。';
  await button('报告').click();
  await button('仅整理文字').click();
  await page.locator('#body-part').selectOption('胸部');
  const form = page.locator('#text-only-panel');
  assert.deepEqual(await form.locator('select, textarea, input').evaluateAll(fields => fields.map(field => field.id)),
    ['body-part', 'observations']);
  assert.equal(await page.locator('#details-panel, #physician-note').count(), 0);
  await page.locator('#observations').fill(written);
  await button('整理医师所见').click();
  await feed.getByText('批次1摘要', { exact: true }).waitFor();
  const [input] = requests.analyses;
  assert.equal(input.bodyPart, '胸部');
  assert.equal(input.observations, written);
  assert.equal(input.images?.length ?? 0, 0);
  assert.ok(!input.clinicalContext && !input.physicianDrafts);
  assert.ok(await button('病例资料').isDisabled());
  assert.ok(await button('写草稿').isDisabled());
  assert.match(await feed.innerText(), /医师所见整理/);
  assert.doesNotMatch(await feed.innerText(), /全片分析/);
  await ask('精简一下这些文字。');
  await feed.getByText('测试回答1', { exact: true }).waitFor();
  assert.equal(requests.chats.length, 1);
  assert.equal(requests.chats[0].images?.length ?? 0, 0);
  assert.equal(requests.chats[0].observations, written);
  await button('报告').click();
  await button('编辑草稿').click();
  await page.locator('#draft-findings').fill(manualEdit);
  await button('完成编辑').click();
  await draft.getByText(manualEdit, { exact: true }).waitFor();
  assert.ok((await exportText()).includes(manualEdit));
  const [pdf] = await Promise.all([
    page.waitForEvent('download', { timeout: 90_000 }), button('导出报告 PDF').click(),
  ]);
  assert.equal(readFileSync(await pdf.path()).subarray(0, 5).toString(), '%PDF-');
});

test('mobile text-only keeps validation in the report and clears custom anatomy on import', async t => {
  const { page, button, requests, upload, analyze } = await openWorkbench(t, { viewport: { width: 320, height: 568 } });
  await button('报告').click();
  await button('仅整理文字').click();
  const observations = page.locator('#observations');
  await observations.fill('暂存文字。');
  await button('整理医师所见').click();
  await page.locator('#text-only-panel').getByRole('status').filter({ hasText: /选择检查部位/ }).first().waitFor();
  assert.equal(requests.analyses.length, 0);
  await page.locator('#body-part').selectOption('其他部位');
  await page.locator('#anatomy').fill('文字自定义部位');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('返回报告').click();
  await button('影像').click();
  await upload();
  await button('对话').click();
  await button('文字待转入').waitFor();
  await analyze();
  assert.equal(requests.analyses[0].bodyPart, '部位不明');
  assert.equal(requests.analyses[0].autoDetectStudy, true);
  assert.doesNotMatch(JSON.stringify(requests.analyses[0]), /文字自定义部位|暂存文字/);
});

test('completed text stays available after import but neither the prior selection nor the text enters film analysis', async t => {
  const { page, button, feed, upload, requests } = await openWorkbench(t);
  const written = '只属于文字整理的人工所见。';
  await button('报告').click();
  await button('仅整理文字').click();
  await page.locator('#body-part').selectOption('胸部');
  await page.locator('#observations').fill(written);
  await button('整理医师所见').click();
  await feed.getByText('批次1摘要', { exact: true }).waitFor();
  await upload();
  await button('文字待转入').waitFor();
  await button('分析全片').click();
  await feed.getByText('批次2摘要', { exact: true }).waitFor();
  assert.equal(requests.analyses.length, 2);
  const film = requests.analyses[1];
  assert.equal(film.bodyPart, '部位不明');
  assert.equal(film.autoDetectStudy, true);
  assert.equal(film.images.length, 1);
  assert.ok(!film.observations && !film.physicianDrafts);
  assert.ok(!JSON.stringify(film).includes(written));
  await button('文字待转入').click();
  const draft = page.locator('#physician-note');
  assert.equal(await draft.inputValue(), '');
  await button('转为综合稿').click();
  assert.equal(await draft.inputValue(), written);
  await button('完成').click();
  assert.equal(await button('文字待转入').count(), 0);
  assert.equal(requests.analyses.length, 2);
  await button('重新分析').click();
  await feed.getByText('批次3摘要', { exact: true }).waitFor();
  assert.deepEqual(requests.analyses[2].physicianDrafts, [{ text: written }]);
});

test('long-history keeps all input editable and prevents sending truncated text', async t => {
  const { page, composer, button, upload, requests, analyze } = await openWorkbench(t);
  await upload();
  const long = '试'.repeat(3042) + '末句';
  await button('病例资料').click();
  const history = page.locator('#clinical-context');
  await history.focus();
  await page.keyboard.insertText(long);
  await page.locator('#details-panel .reading-length').filter({ hasText: /超出\s*44\s*字/ }).waitFor();
  assert.equal(await history.inputValue(), long);
  await button('完成').click();
  assert.ok(await button('分析全片').isDisabled());
  await composer.press('Enter');
  assert.equal(requests.analyses.length, 0);
  const corrected = long.slice(44);
  await button('病史').click();
  assert.equal(await history.inputValue(), long);
  await history.fill(corrected);
  await button('完成').click();
  assert.equal(await composer.inputValue(), '');
  await analyze();
  assert.ok(requests.analyses[0].clinicalContext === corrected);
});

test('long-question keeps the original text and sends only after correction', async t => {
  const { page, composer, button, upload, requests, analyze } = await openWorkbench(t);
  await upload();
  const tooLong = '试'.repeat(2000) + '末句';
  await composer.fill(tooLong);
  await page.locator('.reading-chat .reading-length').filter({ hasText: /超出\s*2\s*字/ }).waitFor();
  assert.equal(await composer.inputValue(), tooLong);
  assert.ok(await button('分析全片').isDisabled());
  await composer.press('Enter');
  assert.equal(requests.analyses.length, 0);
  const corrected = tooLong.slice(2);
  await composer.fill(corrected);
  await analyze();
  assert.equal(requests.analyses[0].question, corrected);
  assert.equal(requests.analyses[0].clinicalContext, '');
});

test('connection shows progress, retries in place and keeps an editable history', async t => {
  const { page, button, composer, upload, statusGate, requests, mock } = await openWorkbench(t, { holdStatus: true });
  const connection = page.locator('.reading-connection');
  await connection.waitFor();
  await upload();
  await button('病例资料').click();
  await page.locator('#clinical-context').fill(patientHistory);
  await button('完成').click();
  await composer.fill('检查连接时保留问题。');
  assert.ok(await button('分析全片').isDisabled());
  statusGate.resolve();
  await button('重新连接').waitFor();
  assert.ok(await button('分析全片').isDisabled());
  const initialRequests = requests.status;
  mock.failStatus = false;
  await button('重新连接').click();
  await connection.waitFor({ state: 'hidden' });
  assert.equal(requests.status, initialRequests + 1);
  assert.equal(await composer.inputValue(), '检查连接时保留问题。');
  await button('病史').click();
  assert.equal(await page.locator('#clinical-context').inputValue(), patientHistory);
  await button('完成').click();
  assert.ok(await button('分析全片').isEnabled());
});

test('background-task exposes failed analysis and retry without leaving the report', async t => {
  const { page, button, sample, mock, analysisGate, requests } = await openWorkbench(t);
  mock.pauseAnalysis = true;
  await sample();
  await button('分析全片').click();
  await button('取消分析').first().waitFor();
  await button('报告').click();
  const task = page.locator('.studio-task');
  await task.waitFor();
  mock.pauseAnalysis = false;
  analysisGate.resolve();
  await task.getByRole('button', { name: '重试本次分析' }).click();
  await page.waitForFunction(() => !document.querySelector('#draft-panel')?.hidden &&
    document.querySelector('#draft-panel')?.innerText.includes('批次2所见'));
  assert.equal(requests.analyses.length, 2);
  assert.deepEqual(requests.analyses[0], requests.analyses[1]);
});

test('report-versions isolates revisions, checks, generated notes and text exports', async t => {
  const { page, button, draft, editReport, exportText, feed } = await openWorkbench(t);
  await editReport();
  const checks = draft.locator('.studio-review-list input');
  const total = draft.locator('.review-checkbox input');
  await checks.nth(0).check();
  await checks.nth(1).check();
  await total.check();
  await checks.nth(0).uncheck();
  assert.ok(!await total.isChecked());
  await checks.nth(0).check();
  await total.check();
  await button('编辑草稿').click();
  await page.locator('#draft-findings').fill(manualEdit + '再次修改。');
  await button('完成编辑').click();
  assert.ok(!await total.isChecked());
  assert.equal(await draft.locator('.studio-review-list input:checked').count(), 0);
  assert.ok(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))));
  await button('返回阅片助手').click();
  await button('重新分析').click();
  await feed.getByText('批次2摘要', { exact: true }).waitFor();
  await button('报告').click();
  const versions = draft.locator('select[aria-label="报告版本"]');
  assert.equal(await versions.inputValue(), '2');
  const latest = await exportText();
  assert.match(latest, /批次2所见/);
  assert.match(latest, /批次2要点甲/);
  assert.ok(latest.includes(patientHistory));
  assert.doesNotMatch(latest, /批次1|人工补写/);
  await versions.selectOption('1');
  const original = await exportText();
  assert.match(original, /人工补写的所见。再次修改/);
  assert.match(original, /批次1要点甲/);
  assert.doesNotMatch(original, /批次2/);
});

test('display-tools retains zoom and inversion, enforces the four-film limit at both entry points', async t => {
  const { page, button, upload } = await openWorkbench(t);
  await upload(4);
  await page.locator('.ru-capacity').waitFor();
  assert.ok(await button('添加影像').isDisabled());
  assert.ok(await button('本例补片').isDisabled());
  await button('删除第 4 张影像').click();
  assert.ok(await button('添加影像').isEnabled());
  assert.ok(await button('本例补片').isEnabled());
  await button('缩放').click();
  await button('放大影像').click();
  const zoom = await page.getByLabel('影像缩放比例').textContent();
  assert.notEqual(zoom, '100%');
  await button('调窗').click();
  await button('反色').click();
  await page.getByRole('button', { name: /放大预览第/ }).click();
  assert.equal(await page.getByLabel('影像缩放比例').textContent(), zoom);
  assert.equal(await button('反色').getAttribute('aria-pressed'), 'true');
  await button('关闭放大预览').click();
  await button('缩放').click();
  assert.equal(await page.getByLabel('影像缩放比例').textContent(), zoom);
  await button('调窗').click();
  assert.equal(await button('反色').getAttribute('aria-pressed'), 'true');
});

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 450 }]) {
  test('short-' + viewport.width + ' supports region selection and returns to the composer', async t => {
    const { page, upload, focusRegion, composer } = await openWorkbench(t, { viewport });
    const tabs = page.locator('.studio-mobile-tabs');
    await tabs.waitFor();
    await upload();
    await tabs.getByRole('button', { name: '对话', exact: true }).click();
    await focusRegion();
    assert.ok(await composer.isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}
