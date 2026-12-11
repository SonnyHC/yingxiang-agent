// Local acceptance test: synthetic pixels and mocked model responses only.
// Uses local auth bindings in memory; never prints or writes them or session tokens.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createHmac, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_MODULE ? await import(process.env.PLAYWRIGHT_MODULE) : require('playwright');
const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:5173';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(baseURL)) throw new Error('Only a local preview can be tested.');
const bindings = parseEnv(readFileSync('.dev.vars', 'utf8'));
const config = { username:bindings.APP_LOGIN_USERNAME,passwordHash:bindings.APP_LOGIN_PASSWORD_HASH,sessionSecret:bindings.APP_SESSION_SECRET };
if (!config.username || !config.passwordHash || !config.sessionSecret) throw new Error('Configure local test login first.');
const now=Date.now(), payload=Buffer.from(JSON.stringify({v:1,iat:now,exp:now+8*3600_000,nonce:randomBytes(16).toString('base64url')})).toString('base64url');
const cookie=payload+'.'+createHmac('sha256',JSON.stringify(config)).update(payload).digest('base64url');
const output=process.env.TEST_OUTPUT_DIR || 'outputs/workbench-tools';mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
await context.addCookies([{name:'yuepian_session',value:cookie,url:baseURL,httpOnly:true,sameSite:'Lax'}]);
const probe=await context.request.get(baseURL+'/api/auth/session');console.log('Local session check:',probe.status());
const page=await context.newPage();const errors=[],submitted=[],chatRequests=[],checks=[];
page.on('pageerror',error=>errors.push(error.message));
const check=(name,value)=>{assert.ok(value,name);checks.push(name);console.log("PASS: "+name);};
const status={configured:true,model:'synthetic',provider:'test',pipeline:'dual',dataRecipients:['本地测试夹具'],models:[{role:'vision',label:'初读',provider:'test',model:'synthetic-vision',configured:true,imageInput:true},{role:'review',label:'复核',provider:'test',model:'synthetic-review',configured:true,imageInput:true}]};
await page.route('**/api/status',route=>route.fulfill({json:status}));
const studyFor=body=>({bodyPart:'胸部',anatomy:'胸部',laterality:'不明',projection:'体位不明',source:'model',images:body.images.map(({id})=>({id,projection:'体位不明'}))});
const report={summary:'合成测试所见，需核实。',quality:['仅用于软件测试。'],findings:[{region:'胸部',observation:'合成区域',basis:'软件夹具',uncertainty:'未作临床判读'}],differentials:[],priorityReview:['核实侧别和原始影像。'],questions:[],limitations:['仅为软件测试；不构成诊断。'],draft:'【AI 辅助草稿｜待医师复核】\n【影像所见】合成测试右侧区域，性质待核实。\n【提示】不能确诊，需医师核实。\n【必要局限】单一视图，不能排除重叠影。',references:[]};
let analysisFault;
let holdAnalysis;
await page.route('**/api/analyze',async route=>{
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
  await page.goto(baseURL+'/workbench',{waitUntil:'networkidle'});
  console.log('Preview path:',new URL(page.url()).pathname); await page.locator('input[type=file]').waitFor({state:'attached',timeout:15000});
  const inspector=page.locator('#studio-inspector');
  await page.getByRole('button',{name:'收起侧栏'}).click();
  check('inspector collapses',!await inspector.isVisible());
  await page.getByRole('button',{name:'展开侧栏'}).click();
  const button=name=>page.getByRole('button',{name,exact:true});
  const back=()=>button('返回阅片助手').click();
  const chat=page.locator('.reading-chat');
  const feed=chat.locator('.reading-chat-feed');
  const composer=chat.locator('textarea');
  const sentCase=feed.getByRole('group',{name:'已发送病例资料'});
  const sentQuestion=text=>feed.getByRole('group',{name:'已发送提问'}).filter({has:page.getByText(text,{exact:true})});
  const retryChat=button('重试本次提问');
  const reportButton=button('报告');
  const detailsButton=button('病例资料');
  await composer.waitFor();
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
  check('the initial composer asks for clinical history',await composer.getAttribute('placeholder')==='请医生补充患者情况、病史、主诉等信息。');
  for (const action of ['发送并分析全片','局部分析']) {
    await button(action).click();
    await chat.getByText('请先上传影像',{exact:true}).waitFor();
    check(action+' shows an actionable upload prompt on an empty case',
      await chat.getByRole('button',{name:'上传影像',exact:true}).isVisible() && submitted.length===0);
  }
  await button('教学引导').click();
  check('teaching opens an actionable first step before import',await chat.getByRole('status').filter({hasText:'教学引导'}).isVisible());
  await button('教学引导').click();
  check('the composer has one send control and no full-film action button',
    await chat.locator('button[type=submit]').count()===1 && await button('全片分析').count()===0);
  await reportButton.focus();await page.keyboard.press('Enter');
  await page.locator('#draft-panel').waitFor();
  check('report opens from the keyboard',await button('返回阅片助手').isVisible());
  await button('编辑草稿').click();
  await page.getByLabel('影像所见',{exact:true}).fill('合成资料：人工所见。');
  check('manual editing stays open while typing',await button('完成编辑').isVisible());
  await button('完成编辑').click();
  await back();await detailsButton.click();
  check('manual observations stay in the case before analysis',await page.locator('#observations').inputValue()==='合成资料：人工所见。');
  const bytes=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=640;const ctx=canvas.getContext('2d');ctx.fillStyle='#777';ctx.fillRect(0,0,640,640);ctx.fillStyle='white';ctx.fillRect(20,20,250,90);ctx.fillStyle='black';ctx.font='24px sans-serif';ctx.fillText('SYNTHETIC ID 123',30,65);ctx.strokeStyle='#ddd';ctx.strokeRect(120,160,400,400);return canvas.toDataURL('image/png').split(',')[1];});
  await page.locator('input[type=file]').setInputFiles({name:'SYNTHETIC_FILENAME.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});
  await page.locator('.ru-preview img').waitFor();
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
  const consent=page.locator('#details-panel .consent-box input');
  await consent.check();await page.getByRole('button',{name:'开始 AI 辅助分析'}).click();
  await button('查看完整分析').waitFor();
  await reportButton.click();
  await page.getByRole('button',{name:'编辑草稿'}).click();
  check('draft split preserves sections',await page.locator('#draft-findings').inputValue()==='合成测试右侧区域，性质待核实。' && await page.locator('#draft-impression').inputValue()==='不能确诊，需医师核实。');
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
  check('privacy editing invalidates old report',await page.locator('#draft-findings').count()===0);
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
  check('privacy editing revokes previous consent',!await consent.isChecked());
  await back();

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
  await button('教学引导').click();
  check('teaching mode is active',await button('教学引导').getAttribute('aria-pressed')==='true');
  const question='请引导我观察圈选区域。';
  await composer.fill(question);
  await composer.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});
  check('IME composition does not submit',!await page.locator('.reading-consent input').isVisible() && chatRequests.length===0);
  await button('发送提问').click();
  const chatConsent=page.locator('.reading-consent input');
  await chatConsent.waitFor();
  check('chat requests authorization before sending',chatRequests.length===0 && submitted.length===1 && await composer.inputValue()===question);
  // The inline prompt unmounts immediately when the user checks it.
  await chatConsent.click();
  await chatConsent.waitFor({state:'detached'});
  const heldRegion=Promise.withResolvers();
  holdChat=heldRegion.promise;
  chatFault=true;
  const regionSubmitted=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/chat');
  await button('发送提问').click();await regionSubmitted;
  await sentQuestion(question).waitFor();
  check('a submitted teaching question clears the composer and shows its crop while awaiting a reply',
    await composer.inputValue()==='' && await sentQuestion(question).locator('.reading-chat-preview').count()===1);
  heldRegion.resolve();holdChat=undefined;
  await retryChat.waitFor();
  check('a failed teaching question keeps one sent bubble and waits for manual retry',
    chatRequests.length===1 && await sentQuestion(question).count()===1 && await composer.inputValue()==='');
  chatFault=false;
  await retryChat.click();
  const review=chat.locator('.reading-chat-review');
  await review.waitFor();
  const request=chatRequests[0], box=request.region;
  check('local question bypasses full analysis and carries the teaching intent',submitted.length===1 && chatRequests.length===2 && request.intent==='teach' && request.messages.at(-1).content.includes(question));
  check('retry sends the original region and teaching question once in context and once on screen',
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
  await button('教学引导').click();
  await button('发送并分析全片').click();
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
  if (await button('教学引导').getAttribute('aria-pressed')==='true') await button('教学引导').click();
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
  await page.screenshot({path:output+'/workbench-empty.png'});
  check('the teaching examples appear next to the file chooser',await page.locator('.ru-empty-actions').getByRole('button',{name:'教学示例'}).isVisible());
  await button('教学引导').click();
  await button('选择教学示例').click();
  await button('载入胸部平片示例').click();
  await page.locator('.ru-preview img').waitFor();
  await button('先观察哪里？').waitFor();
  check('loading a first example keeps the teaching guide open',await button('教学引导').getAttribute('aria-pressed')==='true');
  await page.screenshot({path:output+'/workbench-teaching.png'});
  check('example, append and inline removal are visible with a film loaded',
    await button('本例补片').isVisible() && await button('教学示例').isVisible() && await button('删除第 1 张影像').isVisible());
  await detailsButton.click();
  const history = page.locator('#clinical-context');
  const observation = page.locator('#observations');
  const questionField = page.locator('.clinical-fields input');
  await history.fill('CASE_A_HISTORY');
  await observation.fill('CASE_A_FINDING');
  await questionField.fill('CASE_A_QUESTION');
  const addFilm = () => page.locator('input[type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64')});
  await addFilm();
  await button('删除第 2 张影像').waitFor();
  await button('删除第 2 张影像').click();
  check('adding and removing a supplemental view keep this case history',
    await history.inputValue()==='CASE_A_HISTORY' && await observation.inputValue()==='CASE_A_FINDING');
  await button('删除第 1 张影像').click();
  await button('删除并清空病例').click();
  await page.locator('.ru-empty-actions').waitFor();
  await addFilm();
  await page.locator('.ru-preview img').waitFor();
  await detailsButton.click();
  check('removing the final film clears case A clinical fields and consent',
    !await history.inputValue() && !await observation.inputValue() && !await questionField.inputValue() && !await consent.isChecked());
  await consent.check();await back();
  check('a film can be submitted without clinical text',await button('发送并分析全片').isEnabled() && await composer.inputValue()==='');
  await button('发送并分析全片').click();
  await button('查看完整分析').waitFor();
  const caseB = submitted.at(-1);
  check('an image-only submission has one visible sent message',await sentCase.count()===1 && await sentCase.locator('p').innerText()==='已提交影像。');
  check('case B request starts with automatic study detection and no case A text',
    caseB.autoDetectStudy && caseB.images.length===1 && caseB.clinicalContext==='' && caseB.observations==='' && caseB.question==='');
  await button('教学引导').click();
  await button('如何判断体位？').waitFor();
  await button('如何判断体位？').click();
  await chat.getByText('合成追问回复，未调用模型。',{exact:true}).waitFor();
  check('a teaching starter sends a guided reading question',chatRequests.at(-1).intent==='teach' &&
    chatRequests.at(-1).messages.at(-1).content.includes('投照体位'));

  const beforeExample = submitted.length;
  await button('新建病例').click();await button('确认新建').click();
  await button('教学示例').click();await button('载入胸部平片示例').click();
  await page.locator('.ru-preview img').waitFor();
  const exampleHistory = await composer.inputValue();
  check('loading an example prefills source-labelled editable history without sending',
    exampleHistory.includes('【模拟病史】') && exampleHistory.includes('【公开影像资料】') && submitted.length===beforeExample);
  const editedHistory='【模拟病史】医生修改后的测试主诉，咳嗽两天。';
  await composer.fill(editedHistory);
  await composer.press('Enter');
  await chatConsent.waitFor();
  check('authorization waits for an explicit send and preserves edits',submitted.length===beforeExample && await composer.inputValue()===editedHistory && !await sentCase.count());
  await chatConsent.click();
  analysisFault='network';
  const heldAnalysis=Promise.withResolvers();
  holdAnalysis=heldAnalysis.promise;
  const caseSubmitted=page.waitForRequest(r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/analyze');
  await button('发送并分析全片').click();await caseSubmitted;
  await sentCase.waitFor();
  check('a submitted history appears in the conversation and clears the composer before any response',
    await composer.inputValue()==='' && await sentCase.locator('p').innerText()===editedHistory && await sentCase.count()===1);
  heldAnalysis.resolve();holdAnalysis=undefined;
  const retry=button('重试本次分析');
  await retry.waitFor();
  check('a network failure keeps the film and edited history and offers manual retry',
    submitted.length===beforeExample+1 && submitted.at(-1).clinicalContext===editedHistory && await composer.inputValue()==='' &&
    await sentCase.locator('p').innerText()===editedHistory && await button('发送并分析全片').isDisabled() &&
    await page.locator('.ru-preview img').isVisible() && !/load failed|failed to fetch/i.test(await feed.innerText()));
  analysisFault='interrupted';
  await retry.click();
  await feed.getByText(/影像初读/).first().waitFor();
  await retry.waitFor();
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
  await back();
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
  check('after the report the same send arrow starts a follow-up',submitted.length===successfulRuns && chatRequests.length===previousChats+2);
  const retriedFollowup=chatRequests.at(-1);
  check('follow-up retry retains one question and sends the case history only through its own field',
    JSON.stringify(retriedFollowup)===JSON.stringify(chatRequests.at(-2)) && retriedFollowup.clinicalContext===editedHistory &&
    !retriedFollowup.messages.some(m=>m.content===editedHistory) && retriedFollowup.messages.filter(m=>m.content===followupQuestion).length===1 &&
    await sentQuestion(followupQuestion).count()===1 && !await retryChat.count());
  await button('新建病例').click();await button('确认新建').click();
  await button('教学示例').click();await button('载入膝关节平片示例').click();
  await page.locator('.ru-preview img').waitFor();
  check('a different example replaces the first history',/右膝/.test(await composer.inputValue()) && !(await composer.inputValue()).includes(editedHistory));
  await composer.fill('');
  await button('发送并分析全片').click();await chatConsent.click();
  analysisFault=413;
  await button('发送并分析全片').click();
  await feed.getByRole('alert').waitFor();
  check('oversized requests prompt a size correction and preserve an explicitly cleared history',
    submitted.at(-1).clinicalContext==='' && /过大|过长|大小|体积|限制|减小/.test(await feed.getByRole('alert').innerText()) && !await retry.count());
  const beforeRevision=submitted.length;
  const originalHistory='模拟病史：运动后右膝疼痛一天。';
  const revisedHistory='模拟病史：医生复核后更正为右膝疼痛三天。';
  await sentCase.getByRole('button',{name:'编辑病史'}).click();
  await history.fill(originalHistory);await back();
  await button('发送并分析全片').click();
  await chatConsent.click();
  analysisFault='network';
  await button('发送并分析全片').click();
  await retry.waitFor();
  check('the retryable request contains the original history',submitted.length===beforeRevision+1 && submitted.at(-1).clinicalContext===originalHistory);
  await sentCase.getByRole('button',{name:'编辑病史'}).click();
  check('editing a failed submission opens the actual case history',await history.inputValue()===originalHistory);
  await history.fill(revisedHistory);await back();
  await retry.waitFor({state:'detached'});
  await button('发送并分析全片').click();
  await chatConsent.waitFor();
  check('editing after failure removes the previous retry and requests authorization again',
    submitted.length===beforeRevision+1 && !await chatConsent.isChecked() && await composer.inputValue()===revisedHistory);
  await chatConsent.click();
  check('authorizing the revised history waits for an explicit send',submitted.length===beforeRevision+1);
  analysisFault=undefined;
  await button('发送并分析全片').click();
  await button('查看完整分析').waitFor();
  check('the new authorized submission uses the revised history',submitted.length===beforeRevision+2 &&
    submitted.at(-1).consent===true && submitted.at(-1).clinicalContext===revisedHistory);
  check('no browser runtime errors',errors.length===0);
  writeFileSync(output+'/browser-checks.json',JSON.stringify({checks,errors},null,2));
  console.log(JSON.stringify({passed:checks.length,checks},null,2));
} catch (error) { await page.screenshot({path:output+'/browser-failure.png',fullPage:true}).catch(()=>{}); console.error('Browser stage failed:', error.message, errors); throw error; } finally { await browser.close(); }
