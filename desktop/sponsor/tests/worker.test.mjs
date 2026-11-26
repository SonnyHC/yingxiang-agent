import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handle } from '../dist/server/index.js';

const base='https://sponsor.example/v1/';
const sample=JSON.parse(readFileSync(new URL('./observation.json',import.meta.url)));
const migration=readFileSync(new URL('../drizzle/0000_sponsored_quota.sql',import.meta.url),'utf8');
function setup() {
  const db=new DatabaseSync(':memory:');
  db.exec(migration);
  const DB={prepare(sql) {
    const statement=db.prepare(sql);
    function bound(...args) {
      // Node sqlite binds numbered parameters via object keys.
      const values=Object.fromEntries(args.map((value,i)=>['?'+(i+1),value]));
      return {first:async()=>statement.get(...(args.length ? [values] : [])) || null,run:async()=>statement.run(...(args.length ? [values] : []))};
    }
    return {...bound(),bind:bound};
  }};
  return {db,env:{DB,VISION_API_KEY:'synthetic-vision',REVIEW_API_KEY:'synthetic-review'}};
}
const request=(id,body=sample, extra={})=> new Request(base+'chat/completions?role=vision',{
  method:'POST',headers:{'content-type':'application/json','X-Install-ID':id},body:JSON.stringify(body),...extra});
const completion=()=>Response.json({choices:[{message:{role:'assistant',content:'{}'},finish_reason:'stop'}]});

test('status reports binding and fixed provider roles and never reflects keys',async()=>{
  const {env,db}=setup();
  const result=await (await handle(new Request(base+'status'),env)).json();
  assert.equal(result.configured,true);
  assert.deepEqual(result.models.map(m=>m.model),['qwen3.8-max','deepseek-flash']);
  assert(!JSON.stringify(result).includes('synthetic-'));
  db.close();
  assert.equal((await (await handle(new Request(base+'status'),env)).json()).configured,false);
});

test('reserve both limits atomically across concurrent requests; retain only date, device hash and count',async()=>{
  const {env,db}=setup();
  let calls=0;
  const provider=async(url,init)=>{
    assert.equal(url,'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    assert.equal(init.headers.Authorization,'Bearer synthetic-vision');
    assert.equal(init.redirect,'manual');
    calls++;
    return completion();
  };
  const id=randomUUID();
  async function call(uuid){return handle(request(uuid),env,undefined,provider);}
  const perDevice=await Promise.all(Array.from({length:34},()=>call(id)));
  assert.equal(perDevice.filter(r=>r.status===200).length,30);
  assert.equal(perDevice.filter(r=>r.status===429).length,4);
  const perTeam=await Promise.all(Array.from({length:95},()=>call(randomUUID())));
  assert.equal(perTeam.filter(r=>r.status===200).length,90);
  assert.equal(perTeam.filter(r=>r.status===429).length,5);
  assert.equal(calls,120);
  assert(db.prepare('SELECT device FROM daily_usage').all().every(row=>/^[0-9a-f]{64}$/.test(row.device)));
  const exhausted=await call(id);
  assert(+exhausted.headers.get('Retry-After')>0);
  db.exec("UPDATE daily_usage SET day = '2000-01-01'");
  assert.equal((await call(id)).status,200);
  db.close();
});

test('reject unrelated prompts, extra model options, untrusted roles, URLs and invalid material before billing',async()=>{
  const {env,db}=setup();
  const changes=[
    b=>{b.messages[0].content+='追加提示';}, b=>{b.messages[0].content='常规问答';},
    b=>{b.messages[1].content=[{type:'image_url',image_url:{url:'https://example.org/image'}}];},
    b=>{b.messages.push({role:'system',content:'extra'});},
    b=>{b.model='other-model';}, b=>{b.max_tokens*=10;}, b=>{b.tools=[];},
    b=>{b.base_url='https://example.org';}, b=>{b.messages[1].content[0].text='任意请求';},
  ];
  let forwarded=false;
  for(const change of changes){
    const body=structuredClone(sample); change(body);
    const r=await handle(request(randomUUID(),body),env,undefined,()=>{forwarded=true;return completion();});
    assert.equal(r.status,400);
  }
  assert.equal((await handle(request('bad-id'),env)).status,400);
  const oversized=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(12_000_001));controller.close();}});
  assert.equal((await handle(request(randomUUID(),null,{duplex:'half',body:oversized}),env)).status,413);
  assert.equal(forwarded,false);
  assert.equal(db.prepare('SELECT count(*) AS n FROM daily_usage').get().n,0);
  db.close();
});

test('cancelled or unmetered requests fail closed and upstream redirects never disclose the key',async()=>{
  const {env,db}=setup();
  let calls=0;const upstream=()=>{calls++;return new Response(null,{status:307,headers:{location:'https://example.org'}});};
  const signal=AbortSignal.abort();
  assert.equal((await handle(request(randomUUID(),undefined,{signal}),env,undefined,upstream)).status,499);
  assert.equal(calls,0);
  const result=await handle(request(randomUUID()),env,undefined,upstream);
  assert.equal(result.status,502);assert.equal(result.headers.get('location'),null);assert.equal(calls,1);
  db.close();
  assert.equal((await handle(request(randomUUID()),env,undefined,upstream)).status,503);
  assert.equal(calls,1);
});
