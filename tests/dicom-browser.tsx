import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import RadiographUploader, { type UploadedRadiograph } from '../components/radiograph-uploader';
import { renderDicom, isDicomFile } from '../lib/dicom-browser';
import { fixture, syntheticIdentity } from './dicom-fixtures';

const style = document.createElement('style');
style.textContent = `:root { --color-glass-edge:#ccc;--color-glass-chrome:#f6f8fa;--color-ink:#18222b;--color-ink-secondary:#4a5967;--color-glass-reading:white;--color-accent:#176c82;--color-viewer:#12202a;--color-viewer-ink:#fff;--color-viewer-muted:#b8c9d4;--color-input-rule:#b0bfcc;--color-error:#a12424;--color-error-soft:#fff0ed;--color-focus:#00a0bc;--color-accent-soft:#e7f4f8;--color-image-overlay:#132632dd;--color-viewer-rule:#435969;--font-body:system-ui;}body{font:14px system-ui;margin:24px;background:#edf3f6;color:#18222b}main{max-width:760px;margin:auto}button{padding:10px;margin:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere}`;
document.head.appendChild(style);

function TestPage() {
  const [value,setValue]=useState<UploadedRadiograph[]>([]), [status,setStatus]=useState('Ready'), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  async function tests() {
    const results:string[]=[];
    setStatus('Running');
    const check=(truth:boolean,label:string)=>{if(!truth)throw new Error(label);results.push(label);};
    try {
      const bytes=fixture({rows:32,cols:32,pixels:Array.from({length:1024},(_,i)=>i%32<16?0:255),body:'CHEST',projection:'PA',laterality:'R',center:'128',width:'256'});
      check(await isDicomFile(new File([bytes],'no-extension',{type:'application/octet-stream'})),'sniff Part 10 without extension');
      const rendered=await renderDicom(new File([bytes],'PRIVATE_PATIENT_NAME.dcm'),new AbortController().signal);
      check(rendered.data.startsWith('data:image/jpeg;base64,'),'worker returns JPEG');
      check(rendered.width===32&&rendered.height===32,'rendered dimensions');
      check(!JSON.stringify(rendered).includes(syntheticIdentity)&&!JSON.stringify(rendered).includes('PRIVATE_PATIENT_NAME'),'no original tags or filename');
      check(rendered.studyHints.bodyPart==='胸部'&&rendered.studyHints.projection==='PA','closed-code hints');
      const image=new Image();image.src=rendered.data;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0);
      check(ctx.getImageData(2,2,1,1).data[0]<10&&ctx.getImageData(29,2,1,1).data[0]>245,'JPEG pixel orientation and gray levels');
      const pixels=Array.from({length:1024*1024},(_,i)=>i%4096);
      const abort=new AbortController();
      const pending=renderDicom(new File([fixture({rows:1024,cols:1024,pixels})],'synthetic.dcm'),abort.signal);
      abort.abort();
      try{await pending;throw new Error('cancellation did not reject');}catch(cause){check(cause instanceof DOMException&&cause.name==='AbortError','file reading cancellation');}
      const OriginalWorker=globalThis.Worker;
      let terminated=false;
      const controller=new AbortController();
      class CancelWorker extends OriginalWorker {
        constructor(url:URL|string,options?:WorkerOptions){super(url,options);setTimeout(()=>controller.abort(),0);}
        terminate(){terminated=true;super.terminate();}
      }
      globalThis.Worker=CancelWorker;
      try {
        const running=renderDicom(new File([fixture({rows:1024,cols:1024,pixels})],'synthetic.dcm'),controller.signal);
        try{await running;throw new Error('worker cancellation did not reject');}catch(cause){check(cause instanceof DOMException&&cause.name==='AbortError','worker cancellation rejects');}
        check(terminated,'worker terminated on cancel');
      } finally {globalThis.Worker=OriginalWorker;}
      try {await renderDicom(new File([fixture({modality:'CT'})],'synthetic-ct.dcm'),new AbortController().signal);throw new Error('CT accepted');}
      catch(cause){check(cause instanceof Error&&cause.message.includes('仅支持普通 CR/DX'),'browser CT rejection');}
      // Reuse exact rendered data in the production uploader and simulated API projection.
      const uploaded:UploadedRadiograph={...rendered,id:'image-1',name:'本地 DICOM 影像',originalSize:bytes.byteLength,projection:'体位不明'};
      setValue([uploaded]);
      const payload={images:[{id:uploaded.id,data:uploaded.data,projection:uploaded.projection}]};
      check(payload.images[0].data===rendered.data,'preview uses exactly the projected API image');
      check(!JSON.stringify(payload).includes(syntheticIdentity)&&!JSON.stringify(payload).includes('DICM'),'projected API data has no raw DICOM');
      setStatus('PASS\n'+results.join('\n'));
    }catch(cause){setStatus('FAIL: '+(cause instanceof Error?cause.message:'unknown'));}
  }
  async function uploadSynthetic(kind:'valid'|'invalid'|'large') {
    const input=document.querySelector<HTMLInputElement>('input[type=file]')!;
    const files=new DataTransfer();
    const options=kind==='invalid'?{modality:'CT'}:kind==='large'?{rows:4096,cols:4096,pixels:Array.from({length:4096*4096},(_,i)=>i%4096)}:{rows:64,cols:64,pixels:Array.from({length:4096},(_,i)=>i%64<32?0:255),body:'CHEST',projection:'AP'};
    files.items.add(new File([fixture(options)],'SYNTHETIC_PRIVATE_FILENAME.dcm',{type:'application/dicom'}));
    input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  }
  return <main><h1>合成 DICOM 浏览器测试</h1><p>本页面只使用合成灰度图，不调用服务端或模型。</p>
    <button onClick={()=>void tests()}>运行浏览器测试</button><button onClick={()=>void uploadSynthetic('valid')}>添加合成 DICOM</button><button onClick={()=>void uploadSynthetic('invalid')}>添加合成 CT</button><button onClick={()=>void uploadSynthetic('large')}>添加大图并测试取消</button>
    <pre id="test-status">{status}</pre><p id="uploader-status">{busy?'processing':'idle'} / {value.length} images</p><p id="external-error">{error}</p>
    <RadiographUploader value={value} onChange={setValue} projections={['PA','AP','体位不明']} onError={setError} onProcessingChange={setBusy}/>
  </main>;
}
createRoot(document.getElementById('root')!).render(<TestPage/>);
