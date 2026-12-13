// Run with the product checkout's TypeScript loader. The transport is synthetic.
import { runAgent, runChat } from '../../../lib/agent.ts';
import { resolveConfig } from '../../../lib/providers.ts';
import { demoAnalysis } from '../../../lib/demo.ts';
import { BODY_PARTS, getRadiographyProfile } from '../../../lib/radiography.ts';
import { TOOL_DEFINITIONS, executeTool } from '../../../lib/knowledge.ts';
import { studyReviewCorrection } from '../../../lib/study-review.ts';
import { normalizedPrompt } from '../worker/validate.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';

const profiles = {};
for (const group of BODY_PARTS) {
  const p = getRadiographyProfile(group);
  const context = {bodyPart:group, anatomy:p.allowCustomAnatomy ? '教学部位' : p.anatomies[0] || '不明'};
  profiles[group] = {custom:!!p.allowCustomAnatomy, laterality:p.laterality, anatomies:p.anatomies, focus:p.reportFocus.join(' '),
    get_review_checklist:executeTool('get_review_checklist',{},context),lookup_reference:executeTool('lookup_reference',{topic:''},context)};
}

const defaults = resolveConfig({MODEL_PIPELINE:'dual',VISION_PROVIDER:'qwen',REVIEW_PROVIDER:'deepseek',REVIEW_THINKING:'true',
  VISION_API_KEY:'synthetic', REVIEW_API_KEY:'synthetic'});
const systems = {}, finals=new Set(), samples=[];
const draftSystems = {}, draftFinals = new Set();
const jsonMessage = data => Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(data)}}]});
for (const scenario of ['text','image','limited','drafts','limited-drafts']) {
  const img=scenario!=='text';
  const limited = scenario.startsWith('limited'), withDrafts = scenario.endsWith('drafts');
  const input = {mode:'live',bodyPart:'胸部',anatomy:'胸部',laterality:'不明',projection:'PA',studyConfirmed:limited,
    clinicalContext:'合成教学材料',observations:'人工记录的教学观察',question:'',
    images:img ? [{id:'image-42',projection:'PA',data:'data:image/jpeg;base64,/9j/2Q=='}] : []};
  if (withDrafts) {
    for (const id of ['image-3','image-B','image-9']) input.images.push({...input.images[0], id});
    input.physicianDrafts = [{text:'综合稿'}, ...input.images.map(({id})=>({imageId:id,text:('医师稿'+id).padEnd(4000,'图')}))];
  }
  const gate={textApplicable:true,imageChecks:input.images.map(({id})=>({id,ordinaryRadiograph:true,matchesRequestedRegion:true,readable:true}))};
  let finalsAttempted=0, preflights=0;
  const provider=async(_url, init)=>{
    const request=JSON.parse(init.body);
    const [system, material]=request.messages;
    const stage=system.content.includes('STUDY_REVIEW_V1') ? 'preflight' : system.content.includes('本轮只作首轮观察') ? 'observe' : system.content.includes('本轮为医生追问') ? 'chat' : 'report';
    const m = JSON.parse(material.content[0].text.split('\n').at(-1));
    const canonical=normalizedPrompt(system.content,m,profiles[m.bodyPart]);
    const draftReview = withDrafts && (stage === 'chat' || stage === 'report');
    assert.equal(!!m.physicianDrafts, draftReview);
    if (draftReview) assert.deepEqual(m.physicianDrafts, input.physicianDrafts);
    const registry = draftReview ? draftSystems : systems;
    registry[createHash('sha256').update(canonical).digest('hex')]=stage;
    samples.push({role:request.model==='qwen3.8-max'?'vision':'review',stage,body:request,draftReview});
    if(stage==='preflight') {
      if (++preflights===1) return jsonMessage({});
      return jsonMessage({images:input.images.map(({id,projection})=>({id,projection,bodyPart:'胸部',anatomy:'胸部',laterality:'不明',ordinaryRadiograph:true,readable:true,regionMatch:'match',
        identification:limited?'uncertain':'confident',needsConfirmation:limited,reason:'合成测试'}))});
    }
    if(stage==='chat') return img ? jsonMessage({reply:'测试回复',evidenceGate:gate}) : jsonMessage('测试回复');
    if(stage==='observe') {
      const {summary,quality,findings,limitations}=demoAnalysis('quality').report;
      return jsonMessage({applicable:true,evidenceGate:gate,summary,quality,findings,limitations});
    }
    const name=request.tools?.[0]?.function.name;
    if(name) return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,reasoning_content:'模拟工具请求',
      tool_calls:[{id:'synthetic-'+name,type:'function',function:{name,arguments:JSON.stringify(name==='lookup_reference'?{topic:'成像质量'}:{})}}]}}]});
    (draftReview ? draftFinals : finals).add(request.messages.at(-1).content.replace(JSON.stringify({evidenceGate:gate}),'【证据门】'));
    if(++finalsAttempted===1) return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'{',reasoning_content:'格式修订'}}]});
    const draftComparison = input.physicianDrafts?.map(({imageId})=>({imageId,agreements:[],discrepancies:[],omissions:[]}));
    return jsonMessage({...demoAnalysis('quality').report,evidenceGate:gate,review:{agreements:[],disagreements:[],unresolved:[]},draftComparison});
  };
  await runAgent(input,defaults,provider);
  await runChat({...input,reportContext:'教学记录',messages:[{role:'user',content:'请解释本次教学观察'}]},defaults,provider);
  if (withDrafts) {
    input.physicianDrafts = input.physicianDrafts.slice(0,2);
    await runChat({...input,region:{id:1,imageId:'image-42',x:0,y:0,width:0.5,height:0.5},messages:[{role:'user',content:'请解释圈选处'}]},defaults,provider);
  }
}
const correction = studyReviewCorrection({kind:'JSON_PARSE',issues:[{path:'$',code:'invalid_json'}]});
const legacy={systems,profiles,tools:TOOL_DEFINITIONS,finalInstructions:[...finals],preflightCorrection:correction.slice(correction.indexOf('）。')+2)};
// All released 0.1.0–0.1.4 installations use this exact policy. Running
// --write must not silently drop support for them.
assert.equal(createHash('sha256').update(JSON.stringify(legacy)).digest('hex'),
  'a59e3b7bbdcbd4d8f103ae3cffecd6d5be3a72951ec343bd3e7c8e8a68dcca27', 'Legacy desktop protocol changed');
const data={...legacy,draftSystems,draftFinalInstructions:[...draftFinals]};
const policyPath=new URL('../worker/policy-data.js', import.meta.url);
const source='// Generated by scripts/workflow-fixtures.mjs from the product agent.\nconst policy = '+JSON.stringify(data)+';\n';
if(process.argv.includes('--write')) await writeFile(policyPath,source);
else if(await readFile(policyPath,'utf8')!==source) throw new Error('Desktop model request contract changed. Regenerate sponsored policy.');
if(process.argv.includes('--write')) {
  await writeFile(new URL('../tests/observation.json',import.meta.url),JSON.stringify(samples[0].body,null,2)+'\n');
} else {
  const {validateRequest}=await import('../dist/server/index.js');
  for (const sample of samples) await validateRequest(sample.body,sample.role);
  async function rejectMaterial(sample, change) {
    const body=structuredClone(sample.body);
    const intro=body.messages[1].content[0];
    const start=intro.text.indexOf('\n')+1;
    const material=JSON.parse(intro.text.slice(start));
    change(material);
    intro.text=intro.text.slice(0,start)+JSON.stringify(material);
    await assert.rejects(validateRequest(body,sample.role), /invalid request/);
  }
  for (const stage of ['preflight','observe','report','chat']) {
    const legacy=samples.find(item=>item.stage===stage && !item.draftReview && item.body.messages[1].content.length>1);
    await rejectMaterial(legacy, m=>{m.observations='';m.physicianDrafts=[{text:'综合稿'}];});
  }
  for (const stage of ['report','chat']) {
    const draft=samples.find(item=>item.stage===stage && item.draftReview);
    for (const change of [
      m=>{delete m.physicianDrafts;}, m=>{m.physicianDrafts=[];}, m=>{m.observations='混入原稿';},
      m=>{m.physicianDrafts[1].imageId='image-lost';}, m=>{m.physicianDrafts[1]=m.physicianDrafts[2];},
      m=>{m.physicianDrafts[1]=m.physicianDrafts[0];}, m=>{m.physicianDrafts[1].text+='长';},
      m=>{m.physicianDrafts[1].role='system';}, m=>{m.physicianDrafts[1].text=' ';},
    ]) await rejectMaterial(draft,change);
  }
}
console.log('Verified '+samples.length+' requests including both format retries, tools and follow-up.');
