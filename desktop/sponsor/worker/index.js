const VENDORS = {
  vision: {endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', key:'VISION_API_KEY', provider:'阿里云百炼（通义千问）', model:'qwen3.8-max', label:'首轮观察'},
  review: {endpoint:'https://api.deepseek.com/chat/completions', key:'REVIEW_API_KEY', provider:'DeepSeek', model:'deepseek-flash', label:'第二轮复核'},
};

// SQLite serializes this single write statement. The device increment happens
// exactly once and only while BOTH daily limits still have capacity.
export const RESERVE = `INSERT INTO daily_usage(day, device, calls)
SELECT ?1, ?2, 1 WHERE COALESCE((SELECT SUM(calls) FROM daily_usage WHERE day = ?1), 0) < 120
ON CONFLICT(day, device) DO UPDATE SET calls = daily_usage.calls + 1 WHERE daily_usage.calls < 30
RETURNING calls`;

function reply(body, status=200, extra={}) {
  return Response.json(body, {status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
}
const errorReply = (status, message, headers) => reply({error:message},status,headers);
function hasKey(env, key) { return typeof env[key] === 'string' && env[key].trim().length > 0; }

async function statusResponse(env) {
  let ledgerReady = false;
  try { await env.DB.prepare('SELECT calls FROM daily_usage LIMIT 1').first(); ledgerReady=true; } catch {}
  const models=Object.entries(VENDORS).map(([role, v])=>({role,label:v.label,provider:v.provider,model:v.model,imageInput:true,configured:hasKey(env,v.key)}));
  const dataRecipients=models.map(m=>m.provider);
  const configured=ledgerReady && models.every(m=>m.configured);
  return reply({configured, pipeline:'dual',model:models.map(m=>m.model).join(' → '),provider:dataRecipients.join(' + '),dataRecipients,
    requiresAccessCode:false,models,...(configured ? {} : {reason:'团队赞助服务暂未就绪，请稍后重新检查。'})});
}

class ByteLimit extends Error {}
async function readBytes(message, limit) {
  if(Number(message.headers.get('content-length')) > limit || !message.body) throw new ByteLimit();
  const reader=message.body.getReader(), chunks=[];
  let total=0;
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      total+=value.byteLength;
      if(total>limit) { void reader.cancel().catch(()=>{}); throw new ByteLimit(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const all=new Uint8Array(total);
  let offset=0;
  for(const chunk of chunks) { all.set(chunk,offset); offset+=chunk.byteLength; }
  return all;
}

export async function handle(request, env, ctx, upstream = fetch) {
  const url=new URL(request.url);
  if(url.pathname==='/' && request.method==='GET') return reply({service:'阅片搭子桌面版模型服务'});
  if(url.pathname==='/v1/status' && request.method==='GET') return statusResponse(env);
  if(url.pathname!=='/v1/chat/completions') return errorReply(404,'接口不存在。');
  if(request.method!=='POST') return errorReply(405,'请使用 POST。',{Allow:'POST'});
  const role=url.searchParams.get('role');
  if((role!=='vision' && role!=='review') || [...url.searchParams.keys()].length!==1) return errorReply(400,'模型角色无效。');
  const device=request.headers.get('X-Install-ID');
  if(!device || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(device)) return errorReply(400,'安装标识无效。');
  if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json') return errorReply(415,'需要 JSON 格式。');
  if(!env.DB || !hasKey(env, 'VISION_API_KEY') || !hasKey(env, 'REVIEW_API_KEY')) return errorReply(503,'团队赞助服务暂未就绪。');
  let bytes;
  try {
    bytes=await readBytes(request,12_000_000);
    const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    await validateRequest(body,role);
    // Forward the validated representation. Duplicate raw JSON keys and
    // escaping variants should not reach a provider with a different parser.
    bytes=new TextEncoder().encode(JSON.stringify(body));
    if(bytes.byteLength>12_000_000) throw new ByteLimit();
  } catch(e) {
    return e instanceof ByteLimit ? errorReply(413,'提交材料超过大小限制。') : errorReply(400,'请求与当前阅片流程不匹配，请使用桌面版重新提交。');
  }
  if(request.signal.aborted) return errorReply(499,'本次请求已取消。');
  const now=new Date(), day=now.toISOString().slice(0,10);
  const key=await digest(day+':'+device.toLowerCase());
  try {
    const reserved=await env.DB.prepare(RESERVE).bind(day,key).first();
    if(!reserved) {
      const tomorrow=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()+1);
      return errorReply(429,'今日赞助额度已用完，UTC 次日恢复。',{'Retry-After':String(Math.max(1,Math.ceil((tomorrow-now.getTime())/1000)))});
    }
    if(reserved.calls===1 && ctx?.waitUntil) {
      ctx.waitUntil(env.DB.prepare("DELETE FROM daily_usage WHERE day < date(?1, '-1 day')").bind(day).run().catch(()=>{}));
    }
  } catch { return errorReply(503,'赞助额度服务暂时不可用，请稍后重试。'); }
  const controller=new AbortController();
  const abort=()=>controller.abort();
  request.signal.addEventListener('abort',abort,{once:true});
  if(request.signal.aborted) abort();
  const timeout=setTimeout(abort,150_000);
  try {
    const vendor=VENDORS[role];
    const result=await upstream(vendor.endpoint,{method:'POST',redirect:'manual',signal:controller.signal,
      headers:{'Content-Type':'application/json', Authorization:'Bearer '+env[vendor.key]},body:bytes});
    if(!result.ok) {
      await result.body?.cancel().catch(()=>{});
      const code=[400,401,402,403,429].includes(result.status)?result.status:502;
      return errorReply(code,'模型供应商暂未完成本次请求。');
    }
    const completion=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(result,512_000)));
    if(!Array.isArray(completion.choices) || !completion.choices[0]?.message) return errorReply(502,'模型回复格式有误，请重试。');
    const {message,finish_reason}=completion.choices[0];
    return reply({choices:[{message,finish_reason}]});
  } catch {
    if(request.signal.aborted) return errorReply(499,'本次请求已取消。');
    return controller.signal.aborted ? errorReply(504,'模型回复超时。') : errorReply(502,'模型服务连接失败，请稍后重试。');
  } finally {
    clearTimeout(timeout);request.signal.removeEventListener('abort',abort);
  }
}

export default { fetch(request,env,ctx) { return handle(request,env,ctx); } };
