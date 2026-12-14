// TEST_BASE_URL=http://127.0.0.1:5173 node scripts/test-physician-films-browser.mjs
// Local workbench, synthetic pixels, intercepted model requests.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
assert.match(baseURL, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/, 'Use a local preview.');
const { chromium } = process.env.PLAYWRIGHT_MODULE
  ? await import(process.env.PLAYWRIGHT_MODULE)
  : createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
after(() => browser.close());

const first = '甲片记录，检查标记 A。';
const second = '乙片记录，检查标记 B。';
const combined = '结合甲乙两片核对标记。';
const summary = '合成影像分析已完成。';
const reply = '合成局部问题已回复。';

function analysis(input) {
  return {
    mode: 'live', model: 'fixture', generatedAt: '2026-12-10T08:00:00Z', steps: [], outputStyle: 'concise',
    study: {
      bodyPart: '胸部', anatomy: '胸部', laterality: '不适用', projection: '体位不明', source: 'model',
      images: input.images.map(({ id, projection }) => ({ id, projection })),
    },
    report: {
      summary, quality: [], findings: [], differentials: [], references: [], questions: [],
      priorityReview: ['核实标记'], limitations: ['合成影像'],
      draft: '【影像所见】合成标记。\n【提示】核实标记。\n【必要局限】合成影像。',
      draftComparison: input.physicianDrafts?.map(({ imageId }) => ({
        imageId, agreements: ['标记相符'], discrepancies: [], omissions: [],
      })),
    },
  };
}

async function workbench(t, { width = 1366, height = 850, count = 2 } = {}) {
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: width < 700, hasTouch: width < 700,
    locale: 'zh-CN', reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  page.setDefaultTimeout(10_000);
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, [], 'No uncaught UI errors');
  });
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/status') {
      return route.fulfill({ json: { configured: true, model: 'fixture', provider: 'local', pipeline: 'single' } });
    }
    if (url.pathname === '/api/analyze' || url.pathname === '/api/chat') {
      const input = request.postDataJSON();
      requests.push({ path: url.pathname, input });
      if (url.pathname === '/api/chat') {
        return route.fulfill({ json: { mode: 'live', model: 'fixture', usesImage: true, reply } });
      }
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: JSON.stringify({ type: 'result', analysis: analysis(input) }) + '\n',
      });
    }
    return request.method() === 'GET' ? route.continue() : route.abort();
  });
  const status = page.waitForResponse('**/api/status');
  await page.goto(baseURL + '/workbench');
  await status;
  const files = (await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 640;
    const ctx = canvas.getContext('2d');
    return ['#666', '#888', '#aaa', '#ccc'].map((color, index) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 640, 640);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(80 + index * 30, 80, 300, 350);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  })).map((data, i) => ({ name: 'synthetic-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }));
  const button = name => page.getByRole('button', { name, exact: true });
  const thumbs = page.locator('.ru-thumbnail');
  const draft = page.locator('#physician-note');
  const attachments = page.getByRole('group', { name: '本次随发资料' });
  const films = () => page.locator('[data-radiograph-id]').evaluateAll(items => items.map(item => ({
    id: item.dataset.radiographId, data: item.querySelector('img').src,
  })));
  async function upload(n) {
    await page.locator('.ru-file-input').setInputFiles(files.slice(0, n));
    await thumbs.nth(n - 1).waitFor({ state: 'attached' });
  }
  async function checkAccess(hasImages) {
    for (const label of ['病例资料', '写草稿']) {
      const action = button(label);
      await action.waitFor();
      assert.equal(await action.evaluate(el => el.disabled), !hasImages, label);
    }
    const actions = page.locator('.case-actions:visible');
    assert.equal(await actions.getByText('请先导入影像', { exact: true }).isVisible(), !hasImages);
    assert.equal(await actions.locator('.case-import').isVisible(), !hasImages);
    if (!hasImages) assert.ok(await actions.locator('.case-import').isEnabled());
    assert.equal(await page.locator('#details-panel:visible, #physician-note:visible').count(), 0);
  }
  async function edit() {
    await button('写草稿').click();
    await draft.fill(first);
    await button('图 2').click();
    assert.equal(await draft.inputValue(), '');
    await draft.fill(second);
    await button('综合稿').click();
    await draft.fill(combined);
    await button('完成').click();
    assert.equal(requests.length, 0, 'Editing stays local until submission');
  }
  async function replace(file, name = '替换此图') {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), button(name).click()]);
    assert.equal(picker.isMultiple(), false);
    await picker.setFiles(file);
  }
  async function submit() {
    const current = await films();
    await button('分析全片').click();
    await page.locator('.reading-chat-feed').getByText(summary, { exact: true }).waitFor();
    const { input, path } = requests.at(-1);
    assert.equal(path, '/api/analyze');
    assert.deepEqual(input.images.map(({ id, data }) => ({ id, data })), current);
    assert.equal(input.observations, '');
    assert.equal(await page.locator('.ru-undo').count(), 0, 'A submission expires undo');
    return input;
  }
  if (count) await upload(count);
  return { page, button, files, draft, attachments, requests, thumbs, films, upload, edit, replace, submit, checkAccess };
}

test('thumbnails follow the editor and a region question sends only its own note plus the combined draft', async t => {
  const { page, button, draft, thumbs, films, edit, requests, attachments } = await workbench(t);
  await edit();
  assert.equal(await thumbs.locator('.ru-thumb-draft').count(), 2);
  assert.equal(await thumbs.nth(1).getAttribute('aria-pressed'), 'true');
  await button('写草稿').click();
  assert.equal(await draft.inputValue(), second);
  await thumbs.first().click();
  assert.equal(await draft.inputValue(), first);
  await thumbs.nth(1).click();
  await button('完成').click();
  await button('局部分析').click();
  await page.locator('.rv-region-tool[aria-pressed="true"]').waitFor();
  const preview = page.locator('.ru-preview');
  await preview.locator('img').evaluate(image => image.decode());
  const box = await preview.boundingBox();
  await page.mouse.move(box.x + box.width * .25, box.y + box.height * .25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .65, { steps: 6 });
  await page.mouse.up();
  await page.locator('.reading-chat-chip').waitFor();
  assert.doesNotMatch(await attachments.innerText(), /图 1 草稿/);
  await page.locator('.reading-chat textarea').fill('请核对所选标记。');
  await button('发送').click();
  await page.getByText(reply, { exact: true }).waitFor();
  assert.equal(requests.length, 1);
  const [{ path, input }] = requests;
  const [, target] = await films();
  assert.equal(path, '/api/chat');
  assert.equal(input.region.imageId, target.id);
  assert.deepEqual(input.physicianDrafts, [{ imageId: target.id, text: second }, { text: combined }]);
  assert.ok(!JSON.stringify(input).includes(first));
});

test('deleting and undoing restores image order, the deleted draft and the combined draft', async t => {
  const { page, button, draft, films, edit, submit } = await workbench(t);
  await edit();
  const initial = await films();
  await button('删除第 1 张影像').click();
  assert.deepEqual(await films(), [initial[1]]);
  await button('综合稿 · 待核对').waitFor();
  await button('图 1 草稿').click();
  assert.equal(await draft.inputValue(), second);
  const edited = second + '补录。';
  await draft.fill(edited);
  await button('完成').click();
  await button('撤销').click();
  assert.deepEqual(await films(), initial);
  const input = await submit();
  assert.deepEqual(input.physicianDrafts, [
    { imageId: initial[0].id, text: first }, { imageId: initial[1].id, text: edited }, { text: combined },
  ]);
  await page.locator('.physician-sent summary').click();
  for (const text of [first, edited, combined]) await page.locator('.physician-sent').getByText(text, { exact: true }).waitFor();
});

test('undo expires after ten seconds and deleting the final film still asks to clear the case', async t => {
  const { page, button, films, edit, replace, files, submit, checkAccess } = await workbench(t);
  await edit();
  const [, remaining] = await films();
  await page.clock.install();
  await button('删除第 1 张影像').click();
  await page.clock.fastForward(8_000);
  assert.ok(await button('撤销').isVisible());
  await page.clock.fastForward(2_100);
  await page.locator('.ru-undo').waitFor({ state: 'detached' });
  await button('删除第 1 张影像').click();
  await button('保留当前病例').click();
  assert.deepEqual(await films(), [remaining]);
  await checkAccess(true);
  await replace(files[2]);
  await button('撤销').click();
  assert.deepEqual(await films(), [remaining]);
  assert.deepEqual((await submit()).physicianDrafts, [{ imageId: remaining.id, text: second }]);
  await button('删除第 1 张影像').click();
  await button('删除并清空病例').click();
  await page.locator('.ru-empty').waitFor();
  await checkAccess(false);
});

test('removed, excluded and paused drafts stay out of the request after renumbering', async t => {
  const { button, draft, films, edit, submit } = await workbench(t, { count: 3 });
  await edit();
  const [, retained] = await films();
  await button('写草稿').click();
  await button('图 3').click();
  const excluded = '丙片记录，暂不随发。';
  await draft.fill(excluded);
  await button('完成').click();
  await button('取消随发图 3 草稿').click();
  await button('删除第 1 张影像').click();
  await button('图 2 草稿 · 不随发').waitFor();
  const input = await submit();
  assert.deepEqual(input.physicianDrafts, [{ imageId: retained.id, text: second }]);
  for (const text of [first, combined, excluded]) assert.ok(!JSON.stringify(input).includes(text));
});

test('a failed replacement keeps the original, retry changes just one film and undo restores the note', async t => {
  const { page, button, draft, thumbs, files, films, edit, replace, submit } = await workbench(t, { count: 4 });
  await edit();
  const initial = await films();
  assert.ok(await button('本例补片').isDisabled());
  await replace({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('broken') });
  await page.locator('.ru-error').getByText(/原片已保留/).waitFor();
  assert.deepEqual(await films(), initial);
  assert.equal(await thumbs.locator('.ru-thumb-draft').count(), 2);
  await replace(files[2], '重新选择');
  await button('撤销').waitFor();
  const next = await films();
  assert.notEqual(next[1].id, initial[1].id);
  assert.notEqual(next[1].data, initial[1].data);
  assert.deepEqual(next.filter((_, i) => i !== 1), initial.filter((_, i) => i !== 1));
  assert.equal(await thumbs.nth(1).locator('.ru-thumb-draft').count(), 0);
  await button('撤销').click();
  assert.deepEqual(await films(), initial);
  await button('写草稿').click();
  assert.equal(await draft.inputValue(), second);
  await button('完成').click();
  await replace(files[3]);
  await button('撤销').waitFor();
  await button('写草稿').click();
  assert.equal(await draft.inputValue(), '');
  await button('完成').click();
  const input = await submit();
  assert.deepEqual(input.physicianDrafts, [{ imageId: initial[0].id, text: first }]);
  for (const text of [second, combined]) assert.ok(!JSON.stringify(input).includes(text));
});

test('masking pauses the migrated draft until confirmed and submits the new image ID and pixels', async t => {
  const { page, button, draft, films, edit, submit } = await workbench(t);
  await edit();
  const [a, b] = await films();
  await button('隐私遮盖').click();
  await page.getByText('输入遮盖坐标（无需点选）', { exact: true }).click();
  await button('添加区域').click();
  await button('保存遮盖').click();
  await button('继续隐私遮盖').waitFor();
  const [, masked] = await films();
  assert.notEqual(masked.id, b.id);
  assert.notEqual(masked.data, b.data);
  await button('图 2 草稿 · 待核对').click();
  assert.equal(await draft.inputValue(), second);
  assert.ok(await page.getByRole('checkbox', { name: '随影像发送' }).isDisabled());
  await button('继续使用').click();
  await button('完成').click();
  await button('综合稿 · 待核对').waitFor();
  const input = await submit();
  assert.deepEqual(input.physicianDrafts, [{ imageId: a.id, text: first }, { imageId: masked.id, text: second }]);
  assert.ok(!JSON.stringify(input).includes(combined));
});

test('mobile draft selection changes films and a new case clears notes even when IDs repeat', async t => {
  const { page, button, draft, thumbs, films, upload, edit, submit, checkAccess } = await workbench(t, { width: 320, height: 568, count: 4 });
  const initial = await films();
  // The film view itself must expose the editor on a short screen.
  assert.ok(await button('写草稿').isVisible() && await button('病例资料').isVisible());
  await edit();
  await button('写草稿').click();
  assert.equal(await draft.inputValue(), second);
  assert.ok(await page.locator('.physician-tabs').evaluate(el => el.scrollWidth <= el.clientWidth));
  await button('完成').click();
  await button('影像').click();
  assert.equal(await thumbs.nth(1).getAttribute('aria-pressed'), 'true');
  await button('删除第 1 张影像').click();
  await button('撤销').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    document.querySelector('.ru-undo').getBoundingClientRect().top >= document.querySelector('.rv-film-tools').getBoundingClientRect().bottom));
  await button('新建病例').click();
  await button('确认新建').click();
  await page.locator('.ru-empty').waitFor();
  assert.equal(await page.locator('.ru-undo').count(), 0);
  await checkAccess(false);
  await upload(2);
  await checkAccess(true);
  assert.deepEqual(await films(), initial.slice(0, 2));
  assert.equal(await thumbs.locator('.ru-thumb-draft').count(), 0);
  await button('对话').click();
  const input = await submit();
  assert.equal(input.physicianDrafts, undefined);
  for (const text of [first, second, combined]) assert.ok(!JSON.stringify(input).includes(text));
});

test('a pre-film recording transfers only on request, then a shortcut opens the combined note and a projection change pauses it', async t => {
  const { page, button, draft, upload, submit, requests } = await workbench(t, { count: 0 });
  await button('报告').click();
  await button('仅整理文字').click();
  await page.locator('#body-part').selectOption('胸部');
  const findings = page.locator('#observations');
  await findings.fill(combined);
  await button('返回报告').click();
  await button('返回阅片助手').click();
  await upload(1);
  await button('病例资料').click();
  assert.equal(await page.locator('#body-part').inputValue(), '部位不明');
  await button('完成').click();
  await button('文字待转入').click();
  assert.equal(await draft.inputValue(), '');
  await button('转为综合稿').click();
  assert.equal(await draft.inputValue(), combined);
  await button('完成').click();
  await button('病例资料').click();
  assert.equal(await findings.count(), 0);
  assert.equal(await page.locator('#case-question').count(), 0);
  await button('编辑综合稿').click();
  assert.equal(await draft.inputValue(), combined);
  await draft.fill(combined + '补充');
  await button('完成').click();
  await button('病例资料').click();
  await page.locator('#body-part').selectOption({label:'胸部'});
  await page.locator('#exam-projection').selectOption({label:'PA（后前位）'});
  await button('完成').click();
  await button('综合稿 · 待核对').click();
  assert.equal(await draft.inputValue(), combined + '补充');
  await button('继续使用').click();
  await button('完成').click();
  assert.equal(requests.length, 0);
  const input = await submit();
  assert.deepEqual(input.physicianDrafts,[{text:combined + '补充'}]);
});

for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
  test('guided import at ' + width + ' px unlocks both actions in place without submitting', async t => {
    const { page, button, files, draft, requests, thumbs, submit, checkAccess } = await workbench(t, { width, height, count: 0 });
    await checkAccess(false);
    const guide = page.locator('.case-actions:visible');
    const view = page.locator('.studio-workbench');
    const initialView = await view.getAttribute('data-mobile-view');
    for (const label of ['写草稿', '病例资料', '导入影像']) {
      const action = guide.getByRole('button', { name: label, exact: true });
      const rect = await action.boundingBox();
      assert.ok(rect && rect.height >= 44 && rect.width >= 44 && rect.y >= 0 &&
        rect.y + rect.height <= height && rect.x >= 0 && rect.x + rect.width <= width, label);
      assert.ok((await action.innerText()).includes(label));
    }
    assert.equal(await draft.count(), 0);
    const [picker] = await Promise.all([
      page.waitForEvent('filechooser'), guide.getByRole('button', {name:'导入影像', exact:true}).click(),
    ]);
    await picker.setFiles(files.slice(0, 2));
    await thumbs.nth(1).waitFor({ state: 'attached' });
    await checkAccess(true);
    assert.equal(await view.getAttribute('data-mobile-view'), initialView);
    assert.equal(requests.length, 0);
    await button('写草稿').click();
    await draft.waitFor();
    assert.equal(await button('图 1').getAttribute('aria-pressed'), 'true');
    assert.equal(await thumbs.first().getAttribute('aria-pressed'), 'true');
    await draft.fill(first);
    await draft.press('End');
    await draft.press('Enter');
    await page.keyboard.insertText(second);
    assert.equal(await draft.inputValue(), first + '\n' + second);
    if (width === 390) {
      const divider = page.getByRole('separator', { name:'调整影像和草稿区域高度' });
      const image = page.locator('.studio-imaging');
      const original = (await image.boundingBox()).height;
      await divider.press('ArrowUp');
      assert.ok((await image.boundingBox()).height < original);
      await divider.press('ArrowDown');
      assert.ok(Math.abs((await image.boundingBox()).height - original) < 1);
    }
    await button('完成').click();
    assert.equal(requests.length, 0);
    assert.ok((await button('病例资料').innerText()).includes('病例资料'));
    await button('病例资料').click();
    assert.ok(await button('编辑图 1 草稿').isVisible());
    assert.equal(await page.locator('#observations, #case-question, .completeness-chips').count(), 0);
    await button('完成').click();
    const input = await submit();
    assert.deepEqual(input.physicianDrafts, [{ imageId: input.images[0].id, text: first + '\n' + second }]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}

test('short phone shows the film and preserves the question after import from conversation', async t => {
  const { page, button, checkAccess, files, thumbs, requests } = await workbench(t, { width: 320, height: 568, count: 0 });
  await button('对话').click();
  const composer = page.locator('.reading-chat textarea');
  await composer.fill('保留对话中的待发问题。');
  await checkAccess(false);
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'), page.locator('.case-actions .case-import').click(),
  ]);
  await picker.setFiles(files[0]);
  await thumbs.first().waitFor({ state: 'attached' });
  await checkAccess(true);
  assert.equal(await button('影像').getAttribute('aria-pressed'), 'true');
  await button('对话').click();
  await checkAccess(true);
  assert.equal(await composer.inputValue(), '保留对话中的待发问题。');
  assert.equal(requests.length, 0);
});

test('cancelled and unreadable imports keep both actions disabled and preserve the unsent question', async t => {
  const { page, button, draft, files, requests, checkAccess } = await workbench(t, { count: 0 });
  const composer = page.locator('.reading-chat textarea');
  await composer.fill('尚未发送的全片问题。');
  const openPicker = () => Promise.all([
    page.waitForEvent('filechooser'), page.locator('.case-actions .case-import').click(),
  ]);
  const [cancelled] = await openPicker();
  await cancelled.element().dispatchEvent('cancel');
  await checkAccess(false);
  const [badFile] = await openPicker();
  await badFile.setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('broken') });
  await page.locator('.ru-error').getByText(/图片未添加/).waitFor();
  await checkAccess(false);
  assert.equal(await composer.inputValue(), '尚未发送的全片问题。');
  assert.equal(await draft.count(), 0);
  const [normalPicker] = await Promise.all([page.waitForEvent('filechooser'), button('添加影像').click()]);
  await normalPicker.setFiles(files[0]);
  await page.locator('.ru-thumbnail').waitFor();
  await checkAccess(true);
  assert.equal(await draft.count(), 0);
  assert.equal(await composer.inputValue(), '尚未发送的全片问题。');
  assert.equal(requests.length, 0);
});

test('individual projection changes hold only the matching view and the study draft', async t => {
  const { page, button, edit, submit } = await workbench(t);
  await button('病例资料').click();
  await page.locator('#body-part').selectOption('胸部');
  await page.locator('#exam-projection').selectOption('PA（后前位）');
  await button('完成').click();
  await edit();
  await button('病例资料').click();
  await page.locator('#exam-projection-2').selectOption('AP（前后位）');
  await button('完成').click();
  await button('图 2 草稿 · 待核对').waitFor();
  await button('综合稿 · 待核对').waitFor();
  const input = await submit();
  assert.deepEqual(input.images.map(film => film.projection), ['PA（后前位）', 'AP（前后位）']);
  assert.equal(input.projection, '多体位');
  assert.deepEqual(input.physicianDrafts, [{imageId: input.images[0].id, text: first}]);
});
