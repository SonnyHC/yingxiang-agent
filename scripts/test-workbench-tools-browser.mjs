// Local acceptance test: synthetic pixels and mocked model responses only.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_MODULE ? await import(process.env.PLAYWRIGHT_MODULE) : require('playwright');
const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(baseURL)) throw new Error('Only a local preview can be tested.');
const output=process.env.TEST_OUTPUT_DIR || 'outputs/workbench-tools';mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const page=await context.newPage();const errors=[],submitted=[],chatRequests=[],checks=[];
page.on('pageerror',error=>errors.push(error.message));
const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log("PASS: "+name);};
const status={configured:true,model:'synthetic',provider:'test',pipeline:'dual',dataRecipients:['本地测试夹具'],models:[{role:'vision',label:'初读',provider:'test',model:'synthetic-vision',configured:true,imageInput:true},{role:'review',label:'复核',provider:'test',model:'synthetic-review',configured:true,imageInput:true}]};
await page.route('**/api/status',route=>route.fulfill({json:status}));
const studyFor=body=>({bodyPart:'胸部',anatomy:'胸部',laterality:'不明',projection:'体位不明',source:'model',images:body.images.map(({id})=>({id,projection:'体位不明'}))});
const report={summary:'合成测试所见，需核实。',quality:['仅用于软件测试。'],findings:[{region:'胸部',observation:'合成区域',basis:'软件夹具',uncertainty:'未作临床判读'}],differentials:[],priorityReview:['核实侧别和原始影像。'],questions:[],limitations:['仅为软件测试；不构成诊断。'],draft:'【AI 辅助草稿｜待医师复核】\n【影像所见】合成测试右侧区域，性质待核实。\n【提示】不能确诊，需医师核实。\n【必要局限】单一视图，不能排除重叠影。',references:[]};
let analysisFault;
let lastAnalysisId;
let holdAnalysis;
await page.route('**/api/analyze',async route=>{
  lastAnalysisId = route.request().headers()['x-analysis-id'];
  const body=route.request().postDataJSON();submitted.push(body);
  if (holdAnalysis) await holdAnalysis;
  if (analysisFault==='network') return route.abort('connectionreset');
  if (analysisFault==='interrupted') return route.fulfill({
    contentType:'application/x-ndjson',
    body:JSON.stringify({type:'progress',progress:{stage:'vision',status:'running',label:'影像初读',detail:'正在检查图像。',elapsedMs:300}})+'\n',
  });
  if (analysisFault===413 || analysisFault===504) return route.fulfill({status:analysisFault,contentType:'text/plain',body:'Gateway error'});
  const analysis={mode:'live',model:'synthetic-test',generatedAt:'2026-10-23T03:00:00Z',outputStyle:'concise',steps:[],report,study:studyFor(body)};
  await route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'result',analysis})+'\n'});
});
const regionReply='合成圈选回复，已核对标记位置。';
const initial={model:'synthetic-vision',usesImage:true,summary:'合成初读记录。',quality:report.quality,findings:report.findings,limitations:report.limitations};
let holdChat;
let chatFault;
await page.route('**/api/chat',async route=>{
  const body=route.request().postDataJSON();
  chatRequests.push(body);
  if (holdChat) await holdChat;
  if (chatFault) return route.fulfill({status:503,json:{error:'合成测试：服务暂时繁忙，请稍后重试。'}});
  await route.fulfill({json:{
    mode:'live',model:'synthetic-review',usesImage:true,study:studyFor(body),
    reply:body.region ? regionReply : '合成追问回复，未调用模型。',
    ...(body.region ? {initial} : {}),
  }});
});
try {
  check('anonymous local status endpoint works in a fresh browser context',
    !(await context.cookies()).length && (await context.request.get(baseURL+'/api/status',{maxRedirects:0})).status()===200);
  // APIRequestContext reaches the actual server independently of the page's model-response mocks.
  const demoResponse=await context.request.post(baseURL+'/api/analyze',{data:{mode:'demo',caseId:'quality',bodyPart:'胸部'},maxRedirects:0});
  const demo=await demoResponse.json();
  check('real analysis endpoint accepts an anonymous demo without a consent field',demoResponse.status()===200 && demo.mode==='demo' && demo.report.draft);
  const direct=await page.goto(baseURL+'/workbench',{waitUntil:'networkidle'});
  await page.locator('input[type=file]').waitFor({state:'attached',timeout:15000});
  check('an anonymous direct visit opens the workbench',direct.status()===200 && new URL(page.url()).pathname==='/workbench');
  const accountControls=page.getByRole('button',{name:/登录|退出登录/}).or(page.getByRole('link',{name:/登录|退出登录/})).or(page.locator('input[type=password]'));
  await page.goto(baseURL+'/',{waitUntil:'networkidle'});
  const entry=page.locator('a[href="/workbench"]').filter({hasText:'进入阅片工作台'});
  check('homepage offers a workbench entry without account controls',await entry.isVisible() && !await accountControls.count());
  await entry.click();
  await page.waitForURL(url=>url.pathname==='/workbench');
  await page.locator('input[type=file]').waitFor({state:'attached'});
  await page.locator('.reading-chat-tools button:enabled').first().waitFor();
  check('the homepage entry opens the workbench without a login cookie',!(await context.cookies()).some(c=>c.name==='yuepian_session'));
  const inspector=page.locator('#studio-inspector');
  await page.getByRole('button',{name:'收起侧栏'}).click();
  await inspector.waitFor({state:'hidden'});
  check('inspector collapses',!await inspector.isVisible());
  await page.getByRole('button',{name:'展开侧栏'}).click();
  const button=name=>page.getByRole('button',{name,exact:true});
  const back=()=>button('返回阅片助手').click();
  const done=()=>button('完成').click();
  const chat=page.locator('.reading-chat');
  const feed=chat.locator('.reading-chat-feed');
  const composer=chat.locator('textarea');
  const sentCase=feed.getByRole('group',{name:'已发送病例资料'});
  const sentQuestion=text=>feed.getByRole('group',{name:'已发送提问'}).filter({has:page.getByText(text,{exact:true})});
  const retryChat=button('重试本次提问');
  const reportButton=button('报告');
  const detailsButton=button('病例资料');
  const writeButton=button('写草稿');
  const importHint=page.locator('.case-actions:visible').getByText('请先导入影像',{exact:true});
  await composer.waitFor();
  const consentControls=page.locator('.reading-consent input, .consent-box input').or(page.getByRole('checkbox',{name:/同意|授权/}));
  for(const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:width<500?844:1000});
    check('case and draft are visible but disabled until import, and help stays accessible at '+width+' px',
      !await page.locator('[aria-label="更多操作"]').count() && await button('使用说明').isVisible() &&
      await detailsButton.isVisible() && await writeButton.isVisible() &&
      await detailsButton.isDisabled() && await writeButton.isDisabled() && await importHint.isVisible());
    await button('使用说明').click();
    await button('返回工作台').click();
    check('no account, upload authorization or teaching-mode control at '+width+' px',!await accountControls.count() &&
      !await consentControls.count() && !await button('教学引导').count() && await button('局部分析').isVisible());
  }
  const workbench = page.locator('.studio-workbench');
  const palette = async () => workbench.evaluate(el => ({
    scheme: getComputedStyle(el).colorScheme,
    background: getComputedStyle(el).backgroundColor,
    panel: getComputedStyle(document.querySelector('#studio-inspector')).backgroundColor,
  }));
  await page.emulateMedia({colorScheme:'light'});
  const lightSystem = await palette();
  await page.emulateMedia({colorScheme:'dark'});
  assert.deepEqual(await palette(), lightSystem);
  check('both system themes show the same dark reading surface',
    lightSystem.scheme==='dark' && Number(lightSystem.background.match(/\d+/)?.[0])<65);
  await page.emulateMedia({colorScheme:'light'});
  check('the initial composer accepts a question, with history kept separate',
    await composer.getAttribute('aria-label')==='输入问题' && !/主诉|病史/.test(await composer.getAttribute('placeholder')));
  for (const action of ['分析全片','局部分析']) {
    await button(action).click();
    await chat.getByText('请先上传影像',{exact:true}).waitFor();
    check(action+' shows an actionable upload prompt on an empty case',
      await chat.getByRole('button',{name:'上传影像',exact:true}).isVisible() && submitted.length===0);
  }
  check('the composer has one clearly labelled full-film submit control',
    await chat.locator('button[type=submit]').count()===1 && (await button('分析全片').innerText()).includes('分析全片'));
  await reportButton.focus();await page.keyboard.press('Enter');
  await page.locator('#draft-panel').waitFor();
  check('report opens from the keyboard',await button('返回阅片助手').isVisible());
  check('an empty report contains no editable film draft', !await page.locator('#physician-note').count() && !await button('编辑草稿').count());
  await button('仅整理文字').click();
  await page.locator('#body-part').selectOption('胸部');
  await page.locator('#observations').fill('合成资料：人工所见。');
  await button('返回报告').click();
  await button('仅整理文字').click();
  check('unsent text and its body part survive a round trip to the report',
    await page.locator('#observations').inputValue()==='合成资料：人工所见。' && await page.locator('#body-part').inputValue()==='胸部');
  await button('返回报告').click();await back();
  const bytes=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=640;const ctx=canvas.getContext('2d');ctx.fillStyle='#777';ctx.fillRect(0,0,640,640);ctx.fillStyle='white';ctx.fillRect(20,20,250,90);ctx.fillStyle='black';ctx.font='24px sans-serif';ctx.fillText('SYNTHETIC ID 123',30,65);ctx.strokeStyle='#ddd';ctx.strokeRect(120,160,400,400);return canvas.toDataURL('image/png').split(',')[1];});
  await page.locator('input[type=file]').setInputFiles({name:'SYNTHETIC_FILENAME.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});
  await page.locator('.ru-preview img').waitFor();
  check('a local film unlocks both actions and leaves the conversation open',
    await composer.isVisible() && await detailsButton.isEnabled() && await writeButton.isEnabled() && !await importHint.isVisible());
  await detailsButton.click();
  check('a new film gets automatic detection and text-only findings wait for explicit transfer',
    await page.locator('#body-part').inputValue()==='部位不明' && !await page.locator('#observations').count() &&
    await button('查看导入影像前的文字记录').isVisible());
  const original=await page.locator('.ru-preview img').getAttribute('src');
  await page.getByRole('button',{name:/放大预览第/}).click();
  await page.getByRole('button',{name:'放大影像',exact:true}).click();
  await page.getByRole('button',{name:'反色',exact:true}).click();
  check('viewer zoom and invert',await page.getByRole('button',{name:'反色',exact:true}).getAttribute('aria-pressed')==='true' && await page.getByLabel('影像缩放比例').textContent()==='150%');
  const view=page.locator('.rv-viewport');await view.focus();await page.keyboard.press('ArrowDown');
  check('keyboard panning works',await view.evaluate(el=>el.scrollTop>0));
  await page.getByRole('button',{name:'复位',exact:true}).click();
  check('reset restores fit and color',await page.getByLabel('影像缩放比例').textContent()==='100%' && await page.getByRole('button',{name:'反色',exact:true}).getAttribute('aria-pressed')==='false');
  await page.getByRole('button',{name:'关闭放大预览'}).click();
  check('display controls preserve model input',await page.locator('.ru-preview img').getAttribute('src')===original);
  const manualHistory='合成测试：手动导入影像并编辑病史。';
  await page.locator('#clinical-context').fill(manualHistory);
  check('a manually imported image and its history stay local until send',await page.locator('.ru-preview img').isVisible() && submitted.length===0);
  await done();
  check('completing a form returns to the composer without a request',submitted.length===0 && await button('病史').isVisible());
  await button('分析全片').click();
  await button('查看完整分析').waitFor();
  check('one click analyzes a manually imported image with its edited history',submitted.length===1 &&
    submitted[0].clinicalContext===manualHistory && submitted[0].autoDetectStudy && submitted[0].bodyPart==='部位不明' &&
    !submitted[0].observations && !submitted[0].physicianDrafts && !('consent' in submitted[0]));
  await reportButton.click();
  await page.getByRole('button',{name:'编辑草稿'}).click();
  check('draft split preserves sections',await page.locator('#draft-findings').inputValue()==='合成测试右侧区域，性质待核实。' && await page.locator('#draft-impression').inputValue()==='不能确诊，需医师核实。');
  for (const item of await page.locator('.studio-review-list input').all()) await item.check();
  await page.locator('.review-checkbox input').check();
  await page.locator('#draft-impression').fill('修改后的意见：仍需核实，不能排除异常。');
  check('editing revokes review',!await page.locator('.review-checkbox input').isChecked());
  const pdfDownload=page.waitForEvent('download',{timeout:90000});await page.getByRole('button',{name:'导出报告 PDF',exact:true}).click();
  const pdf=await pdfDownload;await pdf.saveAs(output+'/browser-report.pdf');
  check('PDF downloads real bytes',readFileSync(output+'/browser-report.pdf').subarray(0,5).toString()==='%PDF-');
  const txtDownload=page.waitForEvent('download');await page.getByRole('button',{name:'完整记录 TXT'}).click();
  const txt=await txtDownload;await txt.saveAs(output+'/browser-report.txt');
  check('TXT uses edited sections',readFileSync(output+'/browser-report.txt','utf8').includes('修改后的意见：仍需核实，不能排除异常。'));
  await page.locator('#draft-panel').screenshot({path:output+'/draft-desktop.png'});
  await page.getByRole('button',{name:'隐私遮盖',exact:true}).click();
  await button('关闭放大预览').click();
  check('dismissing privacy controls preserves the edited report',await page.locator('#draft-impression').inputValue()==='修改后的意见：仍需核实，不能排除异常。');
  await button('隐私遮盖').click();
  await page.locator('.rv-image-layer').click({position:{x:20,y:20}});
  await page.locator('.rv-image-layer').click({position:{x:110,y:60}});
  check('two-corner selection creates a region',await page.getByText('已选 1 处',{exact:true}).isVisible());
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  check('unsaved selection can be undone',await page.getByRole('button',{name:'保存遮盖',exact:true}).isDisabled());
  await page.getByText('输入遮盖坐标（无需点选）',{exact:true}).click();
  for(const [label,value] of [['左边距','15'],['上边距','15'],['宽度','260'],['高度','100']])await page.getByLabel('遮盖'+label,{exact:true}).fill(value);
  await page.getByRole('button',{name:'添加区域',exact:true}).click();
  await page.getByRole('button',{name:'保存遮盖',exact:true}).click();
  await page.getByRole('button',{name:'继续隐私遮盖',exact:true}).waitFor();
  const redacted=await page.locator('.ru-preview img').getAttribute('src');
  check('saved redaction replaces preview data',redacted!==original);
  const pixels=await page.evaluate(async src=>{const img=new Image();img.src=src;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const x=c.getContext('2d');x.drawImage(img,0,0);return {masked:Array.from(x.getImageData(30,30,200,50).data).filter((_,i)=>i%4!==3).every(v=>v<8),outside:x.getImageData(400,400,1,1).data[0]};},redacted);
  check('redaction is baked into pixels with other anatomy preserved',pixels.masked && pixels.outside>90);
  await page.getByRole('button',{name:'继续隐私遮盖',exact:true}).click();await page.getByRole('button',{name:'关闭放大预览'}).click();
  check('cancel leaves saved pixels unchanged',await page.locator('.ru-preview img').getAttribute('src')===redacted);
  if (!await chat.isVisible()) await back();
  await detailsButton.click();
  check('redaction keeps the editable case history',await page.locator('#clinical-context').inputValue()===manualHistory);
  await done();

  // The first turn can anchor a question to the image without first running a full report.
  await button('局部分析').click();
  await page.locator('.rv-embedded .rv-region-tool[aria-pressed=true]').waitFor();
  const layer=page.locator('.ru-preview');
  const film=await layer.boundingBox();
  assert.ok(film);
  await page.mouse.move(film.x+film.width*.25,film.y+film.height*.35);
  await page.mouse.down();
  await page.mouse.move(film.x+film.width*.55,film.y+film.height*.60,{steps:8});
  await page.mouse.up();
  await chat.locator('.reading-chat-chip').waitFor();
  check('drawing a region links the image and composer',await layer.locator('.rv-region span').innerText()==='1');
  const question='请核对这个圈选区域。';
  await composer.fill(question);
  await composer.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});
  check('IME composition does not submit',chatRequests.length===0 && await composer.inputValue()===question);
  const heldRegion=Promise.withResolvers();
  holdChat=heldRegion.promise;
  chatFault=true;
  const regionSubmitted=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/chat');
  await button('发送').click();await regionSubmitted;
  await sentQuestion(question).waitFor();
  check('a submitted region question clears the composer and shows its crop while awaiting a reply',
    await composer.inputValue()==='' && await sentQuestion(question).locator('.reading-chat-preview').count()===1);
  heldRegion.resolve();holdChat=undefined;
  await retryChat.waitFor();
  check('a failed region question keeps one sent bubble and waits for manual retry',
    chatRequests.length===1 && await sentQuestion(question).count()===1 && await composer.inputValue()==='');
  chatFault=false;
  await retryChat.click();
  const review=chat.locator('.reading-chat-review');
  await review.waitFor();
  const request=chatRequests[0], box=request.region;
  check('local question bypasses full analysis and carries the regular ask intent',submitted.length===1 && chatRequests.length===2 && request.intent==='ask' && request.messages.at(-1).content.includes(question));
  check('retry sends the original region and question once in context and once on screen',
    JSON.stringify(chatRequests[0])===JSON.stringify(chatRequests[1]) && chatRequests[1].messages.filter(m=>m.content===question).length===1 &&
    await sentQuestion(question).count()===1 && !await retryChat.count());
  check('region coordinates match the drag and identify the redacted source image',
    box?.imageId===request.images[0].id && box.id===1 && !('thumbnail' in box) &&
    [box.x-.25,box.y-.35,box.width-.30,box.height-.25].every(v=>Math.abs(v)<.01) &&
    request.images[0].data===redacted && !JSON.stringify(request).includes('SYNTHETIC_FILENAME'));
  check('user bubble includes a local cropped preview',await chat.locator('.reading-chat-preview img').evaluate(el=>el.complete && el.naturalWidth>0 && el.naturalWidth<640));
  check('dual review displays the two returned records',await review.locator('dd').count()===2 && (await review.innerText()).includes(initial.summary) && (await review.innerText()).includes('synthetic-review') && await feed.getByText(regionReply,{exact:true}).isVisible());
  await review.locator('summary').click();
  check('dual review collapses',!await review.locator('dl').isVisible());
  await review.locator('summary').click();
  await button('移除圈选区域').click();
  check('removing the selection keeps its chat history',await layer.locator('.rv-region').count()===0 && await chat.locator('.reading-chat-preview').count()===1);
  await chat.locator('.reading-chat-heading button').click();
  await layer.locator('.rv-region span').waitFor();
  check('locating a reply restores its image annotation and region chip',await layer.locator('.rv-region span').innerText()==='1' && await chat.locator('.reading-chat-chip').isVisible());
  await chat.screenshot({path:output+'/chat-desktop.png'});
  await button('加入报告草稿').click();
  check('an accepted answer cannot be appended twice',await button('已加入报告草稿').isDisabled());
  await reportButton.click();
  await page.locator('#draft-panel').waitFor();
  check('region answer appears in the draft before full analysis',(await page.locator('#draft-panel').innerText()).includes(regionReply));
  await back();
  await button('移除圈选区域').click();
  await button('分析全片').click();
  await button('查看完整分析').waitFor();
  check('analysis sends redacted pixels only',submitted.length===2 && submitted[1].images[0].data===redacted && !JSON.stringify(submitted[1]).includes('SYNTHETIC_FILENAME'));
  await button('查看完整分析').click();
  await page.getByText(report.summary,{exact:true}).first().waitFor();
  await back();await reportButton.click();
  await button('编辑草稿').click();
  const findings=await page.locator('#draft-findings').inputValue();
  check('full analysis preserves the accepted region findings exactly once',findings.includes('合成测试右侧区域') && findings.split(regionReply).length===2);
  await button('完成编辑').click();await back();
  if (await button('移除圈选区域').isVisible()) await button('移除圈选区域').click();
  await composer.fill('请解释待核实事项');await composer.press('Enter');
  await chat.getByText('合成追问回复，未调用模型。',{exact:true}).waitFor();
  const followUp=chatRequests.at(-1);
  check('follow-up uses redacted pixels and no stale selection',followUp.images[0].data===redacted && !followUp.region && followUp.intent==='ask');
  check('single response has no invented dual review',await chat.locator('.reading-chat-answer').last().locator('details').count()===0);
  await page.setViewportSize({width:390,height:844});
  await composer.scrollIntoViewIfNeeded();
  const sentBeforeTyping=chatRequests.length;
  await composer.fill('移动端第一行');await composer.press('Shift+Enter');await composer.pressSequentially('test');
  check('mobile composer keeps multiline text without a request',(await composer.inputValue()).includes('\ntest') && chatRequests.length===sentBeforeTyping);
  check('mobile feed overflows independently of the controls',await feed.evaluate(el=>el.scrollHeight>el.clientHeight));
  const composerTop=await composer.evaluate(el=>el.getBoundingClientRect().top);
  await feed.evaluate(el=>{el.scrollTop=0;});
  check('mobile composer remains visible while chat scrolls',await composer.evaluate((el,top)=>{
    const rect=el.getBoundingClientRect();
    return Math.abs(rect.top-top)<1 && rect.bottom<=innerHeight && rect.top>=0 && rect.right<=innerWidth;
  },composerTop));
  await chat.screenshot({path:output+'/chat-mobile.png'});
  await reportButton.click();
  check('mobile page has no horizontal overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.locator('#draft-panel').screenshot({path:output+'/draft-mobile.png'});
  await page.getByRole('button',{name:/放大预览第/}).click();await page.locator('.ru-modal').screenshot({path:output+'/viewer-mobile.png'});
  check('mobile dialog fits viewport',await page.locator('.ru-modal').evaluate(el=>el.getBoundingClientRect().right<=innerWidth && el.getBoundingClientRect().bottom<=innerHeight));
  await page.locator('.rv-toolbar').getByRole('button',{name:'隐私遮盖',exact:true}).click();
  await page.locator('.ru-modal').screenshot({path:output+'/privacy-mobile.png'});
  check('mobile privacy tools have no horizontal overflow',await page.locator('.ru-modal').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.keyboard.press('Escape');
  check('escape closes viewer',await page.locator('.ru-modal').count()===0);
  await page.setViewportSize({width:1366,height:768});
  const beforeNewCase = await page.locator('.ru-preview img').getAttribute('src');
  await button('新建病例').click();
  await button('保留当前病例').click();
  check('cancelling a new case keeps the current film',await page.locator('.ru-preview img').getAttribute('src')===beforeNewCase);
  await button('新建病例').click();
  await button('确认新建').click();
  await page.locator('.ru-empty-actions').waitFor();
  check('new case clears the film, report, chat and selection',
    !await page.locator('.ru-preview img').count() && !await chat.locator('.reading-chat-answer,.reading-chat-chip').count() && !await page.locator('.reading-draft-dot').count());
  check('new case restores the import hint and disables both actions',
    await detailsButton.isDisabled() && await writeButton.isDisabled() && await importHint.isVisible());
  await page.screenshot({path:output+'/workbench-empty.png'});
  check('the teaching examples appear next to the file chooser',await page.locator('.ru-empty-actions').getByRole('button',{name:'教学示例'}).isVisible());
  await button('教学示例').click();
  await button('载入胸部平片示例').click();
  await page.locator('.ru-preview img').waitFor();
  check('a teaching example unlocks both actions in conversation',
    await detailsButton.isEnabled() && await writeButton.isEnabled() && !await importHint.isVisible() && await composer.isVisible());
  check('a loaded teaching example exposes the attached history and keeps the question empty',
    await button('分析全片').isEnabled() && await button('病史').isVisible() && await composer.inputValue()==='');
  await page.screenshot({path:output+'/workbench-example.png'});
  check('example, append and inline removal are visible with a film loaded',
    await button('本例补片').isVisible() && await button('教学示例').isVisible() && await button('删除第 1 张影像').isVisible());
  await detailsButton.click();
  const history = page.locator('#clinical-context');
  const observation = page.locator('#physician-note');
  check('the clinical history is prefilled separately from the question',(await history.inputValue()).includes('【模拟病史】'));
  await history.fill('CASE_A_HISTORY');
  await done();
  await composer.fill('CASE_A_QUESTION');
  await button('写草稿').click();
  await button('综合稿').click();
  await observation.fill('CASE_A_FINDING');
  await done();
  check('finishing a draft leaves the unsent question intact',await composer.inputValue()==='CASE_A_QUESTION');
  const addFilm = () => page.locator('input[type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});
  await addFilm();
  await button('删除第 2 张影像').waitFor();
  await button('删除第 2 张影像').click();
  await detailsButton.click();
  check('adding and removing a supplemental view keep this case history',await history.inputValue()==='CASE_A_HISTORY');
  await done();
  await button('综合稿 · 待核对').click();
  check('adding and removing a supplemental view preserve the paused draft',await observation.inputValue()==='CASE_A_FINDING');
  await done();
  await button('删除第 1 张影像').click();
  await button('删除并清空病例').click();
  await page.locator('.ru-empty-actions').waitFor();
  check('removing the final film disables both actions and restores text-only access from the empty report',
    await detailsButton.isDisabled() && await writeButton.isDisabled() && await importHint.isVisible());
  await reportButton.click();
  check('text-only access is available again',await button('仅整理文字').isVisible());
  await back();
  await addFilm();
  await page.locator('.ru-preview img').waitFor();
  await detailsButton.click();
  check('removing the final film clears case A history',!await history.inputValue());
  await done();
  await button('写草稿').click();
  await button('综合稿').click();
  check('removing the final film clears case A draft',!await observation.inputValue());
  await done();
  check('a film can be submitted without clinical text',await button('分析全片').isEnabled() && await composer.inputValue()==='');
  await button('分析全片').click();
  await button('查看完整分析').waitFor();
  const caseB = submitted.at(-1);
  check('an image-only submission has one visible sent message',await sentCase.count()===1 && await sentCase.locator('p').innerText()==='已提交影像。');
  check('case B request starts with automatic study detection and no case A text',
    caseB.autoDetectStudy && caseB.images.length===1 && caseB.clinicalContext==='' && caseB.observations==='' && caseB.question==='');
  await composer.fill('如何判断这次检查的投照体位？');
  await composer.press('Enter');
  await chat.getByText('合成追问回复，未调用模型。',{exact:true}).waitFor();
  check('an image-only report accepts a regular follow-up',chatRequests.at(-1).intent==='ask' &&
    chatRequests.at(-1).messages.at(-1).content.includes('投照体位'));

  const beforeExample = submitted.length;
  await button('新建病例').click();await button('确认新建').click();
  await button('教学示例').click();await button('载入胸部平片示例').click();
  await page.locator('.ru-preview img').waitFor();
  await button('病史').click();
  const exampleHistory = await history.inputValue();
  check('loading an example prefills source-labelled editable history without sending',
    exampleHistory.includes('【模拟病史】') && exampleHistory.includes('【公开影像资料】') && submitted.length===beforeExample);
  const editedHistory='【模拟病史】医生修改后的测试主诉，咳嗽两天。';
  await history.fill(editedHistory);
  await done();
  check('editing an example preserves its history locally until send',submitted.length===beforeExample &&
    await button('病史').isVisible() && await composer.inputValue()==='' && !await sentCase.count());
  analysisFault='network';
  const heldAnalysis=Promise.withResolvers();
  holdAnalysis=heldAnalysis.promise;
  const caseSubmitted=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/analyze');
  await composer.press('Enter');await caseSubmitted;
  await sentCase.waitFor();
  check('a submitted history appears in the conversation and clears the composer before any response',
    await composer.inputValue()==='' && await sentCase.locator('p').innerText()===editedHistory && await sentCase.count()===1);
  heldAnalysis.resolve();holdAnalysis=undefined;
  const retry=button('重试本次分析');
  await retry.waitFor();
  const firstAttemptId = lastAnalysisId;
  check('the failure shows the same request ID that the browser sent', /^[0-9a-f]{16}$/.test(firstAttemptId) &&
    await feed.getByText(firstAttemptId, {exact:true}).isVisible());
  check('a network failure keeps the film and edited history and offers manual retry',
    submitted.length===beforeExample+1 && submitted.at(-1).clinicalContext===editedHistory && await composer.inputValue()==='' &&
    await sentCase.locator('p').innerText()===editedHistory && await retry.isEnabled() &&
    await page.locator('.ru-preview img').isVisible() && !/load failed|failed to fetch/i.test(await feed.innerText()));
  analysisFault='interrupted';
  await retry.click();
  await feed.getByText(/影像初读/).first().waitFor();
  await retry.waitFor();
  check('manual retry has its own request ID', lastAnalysisId !== firstAttemptId &&
    await feed.getByText(lastAnalysisId, {exact:true}).isVisible());
  check('truncated stream preserves progress and retries exactly the same request',
    submitted.length===beforeExample+2 && JSON.stringify(submitted.at(-1))===JSON.stringify(submitted.at(-2)) && await sentCase.count()===1);
  await page.screenshot({path:output+'/interrupted-analysis.png'});
  analysisFault=504;
  await retry.click();
  await feed.getByText(/超时/).first().waitFor();
  await retry.waitFor();
  check('an HTML or plain-text gateway timeout has a readable recovery action',submitted.length===beforeExample+3);
  analysisFault=undefined;
  await retry.click();
  await button('查看完整分析').waitFor();
  check('a successful manual retry clears the recovery action without repeating the history',!await retry.count() && submitted.length===beforeExample+4 && await sentCase.count()===1);
  await detailsButton.click();
  check('case details reflect the history actually analyzed',await history.inputValue()===editedHistory);
  await done();
  const successfulRuns=submitted.length;
  const previousChats=chatRequests.length;
  const followupQuestion='这次判读有哪些待核实之处？';
  chatFault=true;
  await composer.fill(followupQuestion);await composer.press('Enter');
  await retryChat.waitFor();
  check('a failed follow-up remains visible with an empty composer',await composer.inputValue()==='' && await sentQuestion(followupQuestion).count()===1);
  chatFault=false;
  await retryChat.click();
  await chat.getByText('合成追问回复，未调用模型。',{exact:true}).waitFor();
  check('after the report the same composer starts a follow-up',submitted.length===successfulRuns && chatRequests.length===previousChats+2);
  const retriedFollowup=chatRequests.at(-1);
  check('follow-up retry retains one question and sends the case history only through its own field',
    JSON.stringify(retriedFollowup)===JSON.stringify(chatRequests.at(-2)) && retriedFollowup.clinicalContext===editedHistory &&
    !retriedFollowup.messages.some(m=>m.content===editedHistory) && retriedFollowup.messages.filter(m=>m.content===followupQuestion).length===1 &&
    await sentQuestion(followupQuestion).count()===1 && !await retryChat.count());
  await button('新建病例').click();await button('确认新建').click();
  await button('教学示例').click();await button('载入膝关节平片示例').click();
  await page.locator('.ru-preview img').waitFor();
  await detailsButton.click();
  check('a different example replaces the first history',/右膝/.test(await history.inputValue()) && !(await history.inputValue()).includes(editedHistory));
  await history.fill('');
  await done();
  analysisFault=413;
  await button('分析全片').click();
  await feed.getByRole('alert').waitFor();
  check('oversized requests prompt a size correction and preserve an explicitly cleared history',
    submitted.at(-1).clinicalContext==='' && /过大|过长|大小|体积|限制|减小/.test(await feed.getByRole('alert').innerText()) && !await retry.count());
  const beforeRevision=submitted.length;
  const originalHistory='模拟病史：运动后右膝疼痛一天。';
  const revisedHistory='模拟病史：医生复核后更正为右膝疼痛三天。';
  await sentCase.getByRole('button',{name:'编辑病史'}).click();
  await history.fill(originalHistory);await done();
  analysisFault='network';
  await button('分析全片').click();
  await retry.waitFor();
  check('the retryable request contains the original history',submitted.length===beforeRevision+1 && submitted.at(-1).clinicalContext===originalHistory);
  await sentCase.getByRole('button',{name:'编辑病史'}).click();
  check('editing a failed submission opens the actual case history',await history.inputValue()===originalHistory);
  await history.fill(revisedHistory);await done();
  await retry.waitFor({state:'detached'});
  check('editing after failure removes the old retry and keeps the new history ready to send',
    submitted.length===beforeRevision+1 && !await consentControls.count() && await composer.inputValue()==='' && await button('病史').isVisible());
  analysisFault=undefined;
  await button('分析全片').click();
  await button('查看完整分析').waitFor();
  check('one click after correction sends the revised history',submitted.length===beforeRevision+2 && submitted.at(-1).clinicalContext===revisedHistory);
  check('analysis, local questions, follow-ups and retries omit the obsolete consent field',
    [...submitted,...chatRequests].every(body=>!Object.hasOwn(body,'consent')));
  check('no browser runtime errors',errors.length===0);
  writeFileSync(output+'/browser-checks.json',JSON.stringify({checks,errors},null,2));
  console.log(JSON.stringify({passed:checks.length,checks},null,2));
} catch (error) { await page.screenshot({path:output+'/browser-failure.png',fullPage:true}).catch(()=>{}); console.error('Browser stage failed:', error.message, errors); throw error; } finally { await browser.close(); }
