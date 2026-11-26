import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { handle } from '../dist/server/index.js';

const base='https://sponsor.example/v1/';
const sample=JSON.parse(readFileSync(new URL('./observation.json',import.meta.url)));
const env={VISION_API_KEY:'synthetic-vision',REVIEW_API_KEY:'synthetic-review'};
const request=(body=sample, extra={})=>new Request(base+'chat/completions?role=vision',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),...extra});
const completion=()=>Response.json({choices:[{message:{role:'assistant',content:'{}'},finish_reason:'stop'}]});

test('status uses the two provider bindings, reports individual roles and keeps credentials private',async()=>{
  const result=await (await handle(new Request(base+'status'),env)).json();
  assert.equal(result.configured,true);
  assert.deepEqual(result.models.map(m=>m.model),['qwen3.8-max','deepseek-flash']);
  assert(!JSON.stringify(result).includes('synthetic-'));
  for(const key of Object.keys(env)){
    const settings={...env,[key]:' '};
    const partial=await (await handle(new Request(base+'status'),settings)).json();
    assert.equal(partial.configured,false);
    assert.equal(partial.models.filter(m=>m.configured).length,1);
    assert.equal((await handle(request(),settings)).status,503);
  }
});

test('valid desktop calls forward only the fixed model endpoint, required upstream headers and validated payload',async()=>{
  let calls=0;
  const provider=async(url,init)=>{
    assert.equal(url,'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    assert.deepEqual(init.headers,{'Content-Type':'application/json', Authorization:'Bearer synthetic-vision'});
    assert.equal(init.redirect,'manual');
    assert.deepEqual(JSON.parse(new TextDecoder().decode(init.body)),sample);
    calls++;
    return completion();
  };
  const results=await Promise.all(Array.from({length:125},()=>handle(request(),env,provider)));
  assert(results.every(r=>r.status===200));
  assert.equal(calls,125);
});

test('invalid workflows and large requests are rejected before the provider call',async()=>{
  const changes=[
    b=>{b.messages[0].content+='追加提示';}, b=>{b.messages[0].content='常规问答';},
    b=>{b.messages[1].content=[{type:'image_url',image_url:{url:'https://example.org/image'}}];},
    b=>{b.messages.push({role:'system',content:'extra'});},
    b=>{b.model='other-model';}, b=>{b.max_tokens*=10;}, b=>{b.tools=[];},
    b=>{b.base_url='https://example.org';}, b=>{b.messages[1].content[0].text='任意请求';},
  ];
  let forwarded=false;
  const send=()=>{forwarded=true;return completion();};
  for(const change of changes){
    const body=structuredClone(sample); change(body);
    assert.equal((await handle(request(body),env,send)).status,400);
  }
  const oversized=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(12_000_001));controller.close();}});
  assert.equal((await handle(request(null,{duplex:'half',body:oversized}),env,send)).status,413);
  assert.equal(forwarded,false);
});

test('respects cancellation and stops on provider redirects',async()=>{
  let calls=0;const upstream=()=>{calls++;return new Response(null,{status:307,headers:{location:'https://example.org'}});};
  assert.equal((await handle(request(undefined,{signal:AbortSignal.abort()}),env,upstream)).status,499);
  assert.equal(calls,0);
  const result=await handle(request(),env,upstream);
  assert.equal(result.status,502);assert.equal(result.headers.get('location'),null);assert.equal(calls,1);
});
