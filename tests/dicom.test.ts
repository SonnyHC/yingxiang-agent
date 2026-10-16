import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDicom, dicomWindow, DicomError, DICOM_TRANSFER_SYNTAXES, MAX_DICOM_BYTES, type DicomErrorCode } from '../lib/dicom';
import { fixture, element, sequence, words, textBytes, syntheticIdentity, type DicomFixtureOptions } from './dicom-fixtures';

const gray=(options:DicomFixtureOptions={})=>Array.from(decodeDicom(fixture(options)).rgba).filter((_,i)=>i%4===0);
const rejects=(options:DicomFixtureOptions,code:DicomErrorCode)=>assert.throws(()=>decodeDicom(fixture(options)),(error:unknown)=>error instanceof DicomError&&error.code===code);
const crStudy={sop:'1.2.840.10008.5.1.4.1.1.1',modality:'CR'};
const lutExtras=(depth:number,values:number[],packed=false)=>(little:boolean,explicit:boolean)=>{
  let data=packed?new Uint8Array([...values,...(values.length%2?[0]:[])]):words(values,little);
  if(packed&&!little){data=data.slice();for(let i=0;i<data.length;i+=2){const value=data[i];data[i]=data[i+1];data[i+1]=value;}}
  return [sequence(0x00283010,[new Uint8Array([
    ...element(0x00283002,'US',words([values.length,0,depth],little),little,explicit),
    ...element(0x00283006,'OW',data,little,explicit),
  ])],little,explicit)];
};

for(const syntax of DICOM_TRANSFER_SYNTAXES)for(const bits of [8,16])for(const signed of [0,1]){
  test(`${syntax}: actual ${bits}-bit ${signed?'signed':'unsigned'} decode preserves stored pixel order`,()=>{
    const pixels=signed?[-128,-1,0,127]:[0,85,170,255];
    assert.deepEqual(gray({syntax,bits,signed,pixels,center:signed?'0':'128',width:'256'}),signed?[0,127,128,255]:pixels);
  });
}
test('stored bit mask and sign extension handle unsigned/signed 12-bit pixels inside 16-bit words',()=>{
  assert.deepEqual(gray({stored:12,pixels:[0,1365,2730,4095],center:'2048',width:'4096'}),[0,85,170,255]);
  assert.deepEqual(gray({stored:12,signed:1,pixels:[-2048,-1,0,2047],center:'0',width:'4096'}),[0,127,128,255]);
  assert.deepEqual(gray({stored:12,pixels:[0xf000,0xf555,0xfaaa,0xffff],center:'2048',width:'4096'}),[0,85,170,255]);
});
test('8-bit OW big endian swaps storage bytes without mirroring image pixels',()=>{
  assert.deepEqual(gray({bits:8,pixelVR:'OW',syntax:DICOM_TRANSFER_SYNTAXES[2],center:'128',width:'256'}),[0,85,170,255]);
});
test('rescale happens before standard linear windowing',()=>{
  assert.deepEqual(gray({pixels:[0,25,50,100],slope:'2',intercept:'-100',center:'0.5',width:'201'}),[0,64,128,255]);
  assert.deepEqual(gray({pixels:[0,25,50,100],slope:'-2',intercept:'100',center:'0.5',width:'201'}),[255,191,128,0]);
});
test('linear width one is a threshold and linear exact/sigmoid use their defined functions',()=>{
  assert.deepEqual(gray({pixels:[0,1,2,3],center:'2',width:'1'}),[0,0,255,255]);
  assert.deepEqual(gray({pixels:[0,1,2,3],center:'1.5',width:'3',voiFunction:'LINEAR_EXACT'}),[0,85,170,255]);
  assert.equal(dicomWindow(0,0,4,'SIGMOID'),127.5);
  assert.ok(dicomWindow(-4,0,4,'SIGMOID')<5);
  assert.ok(dicomWindow(4,0,4,'SIGMOID')>250);
  assert.deepEqual(gray({pixels:[0,1,2,3],center:'0\\128',width:'1\\256'}),[255,255,255,255]);
});
test('MONOCHROME1 reverses luminance once, never pixel direction',()=>{
  assert.deepEqual(gray({photo:'MONOCHROME1',shape:'INVERSE',center:'128',width:'256'}),[255,170,85,0]);
  rejects({photo:'MONOCHROME1',shape:'IDENTITY'},'transform');
});
test('missing window uses non-padding data range and uniform images remain defined',()=>{
  assert.deepEqual(gray({pixels:[0,100,200,300],padding:0}),[0,0,128,255]);
  assert.deepEqual(gray({pixels:[-2,-1,100,200],signed:1,padding:-2,paddingLimit:-1}),[0,0,0,255]);
  assert.deepEqual(gray({pixels:[7,7,7,7]}),[127,127,127,127]);
  assert.match(decodeDicom(fixture()).processingNotes.join(' '),/没有窗宽窗位/);
  rejects({pixels:[0,0,0,0],padding:0},'pixels');
});
for(const syntax of DICOM_TRANSFER_SYNTAXES)test(`${syntax}: actual VOI LUT sequence maps and clamps input`,()=>{
  const extras=(little:boolean,explicit:boolean)=>[sequence(0x00283010,[new Uint8Array([
    ...element(0x00283002,'US',words([3,1,16],little),little,explicit),
    ...element(0x00283006,'OW',words([0,32768,65535],little),little,explicit),
  ])],little,explicit,true)];
  assert.deepEqual(gray({syntax,pixels:[0,1,2,4],extras}),[0,0,128,255]);
});
test('CR packed 8-bit and word-padded VOI LUTs work, signed descriptor first value is respected',()=>{
  for(const syntax of DICOM_TRANSFER_SYNTAXES)for(const packed of [true,false]){
    assert.deepEqual(gray({...crStudy,syntax,signed:1,pixels:[-2,-1,0,1],extras:(little,explicit)=>{
      let data=packed?new Uint8Array([0,85,170,255]):words([0,85,170,255],little);
      if(packed&&!little)data=new Uint8Array([85,0,255,170]);
      return [sequence(0x00283010,[new Uint8Array([...element(0x00283002,'SS',words([4,-2,8],little),little,explicit),...element(0x00283006,'OW',data,little,explicit)])],little,explicit)];
    }}),[0,85,170,255]);
  }
});
for(const depth of [10,12,15])test(`DX ${depth}-bit VOI LUTs use 16-bit words and scale their full range`,()=>{
  const maximum=2**depth-1;
  for(const syntax of DICOM_TRANSFER_SYNTAXES){
    assert.deepEqual(gray({syntax,bits:16,stored:12,pixels:[0,1,2,3],intent:'FOR PRESENTATION',shape:'IDENTITY',slope:'1',intercept:'0',extras:lutExtras(depth,[0,Math.round(maximum/3),Math.round(2*maximum/3),maximum])}),[0,85,170,255]);
  }
});
test('DX VOI LUT rejects output depths outside 10–16',()=>{
  for(const syntax of DICOM_TRANSFER_SYNTAXES)for(const depth of [0,8,9,17,65535]){
    rejects({syntax,extras:lutExtras(depth,[0,1,2,3])},'transform');
  }
});
test('DX VOI LUT rejects packed bytes and values above its declared bit range',()=>{
  for(const syntax of DICOM_TRANSFER_SYNTAXES)for(const depth of [10,12,15]){
    rejects({syntax,extras:lutExtras(depth,[0,1,2,3],true)},'transform');
    rejects({syntax,extras:lutExtras(depth,[0,1,2,2**depth])},'transform');
  }
});
test('CR VOI LUT retains 8/16-bit support and rejects DX-only depths',()=>{
  for(const syntax of DICOM_TRANSFER_SYNTAXES){
    for(const depth of [8,16]){
      const maximum=2**depth-1;
      assert.deepEqual(gray({...crStudy,syntax,pixels:[0,1,2,3],extras:lutExtras(depth,[0,maximum/3,2*maximum/3,maximum])}),[0,85,170,255]);
    }
    for(const depth of [0,9,10,12,15,17])rejects({...crStudy,syntax,extras:lutExtras(depth,[0,1,2,3])},'transform');
  }
});
test('window and VOI sequence are alternative views, never applied successively',()=>{
  assert.deepEqual(gray({...crStudy,center:'128',width:'256',extras:(little,explicit)=>[sequence(0x00283010,[new Uint8Array([...element(0x00283002,'US',words([2,0,8],little),little,explicit),...element(0x00283006,'OW',words([255,255],little),little,explicit)])],little,explicit)]}),[0,85,170,255]);
});
test('CR and DX for-presentation allowed; restricted SOP/modality combinations rejected',()=>{
  assert.deepEqual(gray({sop:'1.2.840.10008.5.1.4.1.1.1',modality:'CR'}),[0,85,170,255]);
  for(const modality of ['CT','MR','MG','IO','PX','RF','XA','US','SC',''])rejects({modality},'modality');
  for(const suffix of ['1.1.1','1.2','1.2.1','1.3','1.3.1','2','4','7','12.1','12.2'])rejects({sop:`1.2.840.10008.5.1.4.1.1.${suffix}`},'modality');
  rejects({metaSop:'1.2.3.4'},'modality');
  for(const body of ['BREAST','TOOTH','TEETH','DENTAL'])rejects({body},'modality');
  rejects({intent:'FOR PROCESSING'},'transform');
});
test('unsupported compression, multi-frame, color, malformed pixels and transforms fail explicitly',()=>{
  for(const syntax of ['1.2.840.10008.1.2.4.50','1.2.840.10008.1.2.4.70','1.2.840.10008.1.2.4.90','1.2.840.10008.1.2.5','1.2.840.10008.1.2.1.99','1.2.3'])rejects({syntax},'syntax');
  for(const frames of ['2','0','-1','1.5'])rejects({frames},'frames');
  for(const options of [{photo:'RGB'},{samples:3},{bits:32},{stored:17},{high:15,stored:12},{signed:2},{pixels:[1,2]},{bits:16,pixelVR:'OB'}])rejects(options,'pixels');
  for(const options of [{center:'1'},{width:'2'},{center:'1',width:'0'},{center:'NaN',width:'2'},{center:'1',width:'2',voiFunction:'OTHER'},{voiFunction:'OTHER'},{slope:'0',intercept:'0'},{slope:'1'},{intercept:'0'},{shape:'OTHER'}])rejects(options,'transform');
  for(const tag of [0x00283000,0x20500010])rejects({extras:()=>[{tag,vr:'SQ',value:new Uint8Array()}]},'transform');
});
test('only closed-code hints leave decoder, patient/private/orientation fields do not leak or flip pixels',()=>{
  const options={body:'CHEST',projection:'AP',laterality:'R',extras:(little:boolean,explicit:boolean)=>[
    {tag:0x00110010,vr:'LO',value:textBytes('PRIVATE_SECRET')},
    {tag:0x00200020,vr:'CS',value:textBytes('R\\F')},
    sequence(0x00081110,[element(0x00100010,'PN',textBytes(syntheticIdentity),little,explicit)],little,explicit,true),
  ]};
  const result=decodeDicom(fixture(options));
  assert.deepEqual(result.studyHints,{source:'dicom',bodyPart:'胸部',anatomy:'胸部',laterality:'右侧',projection:'AP'});
  const json=JSON.stringify(result);
  for(const secret of [syntheticIdentity,'SYNTHETIC_PRIVATE_ID','PRIVATE_SECRET','R\\F','1.2.840'])assert.ok(!json.includes(secret));
  assert.deepEqual(gray(options),[0,85,170,255]);
  assert.deepEqual(decodeDicom(fixture({body:'__proto__',projection:'PATIENT_TEXT',laterality:'X'})).studyHints,{source:'dicom'});
  assert.deepEqual(decodeDicom(fixture({laterality:'L',imageLaterality:'R'})).studyHints,{source:'dicom'});
});
test('bounds reject oversized headers and complex/malformed containers without echoing input',()=>{
  rejects({rows:65535,cols:65535},'size');
  assert.throws(()=>decodeDicom(new ArrayBuffer(MAX_DICOM_BYTES+1)),(e:unknown)=>e instanceof DicomError&&e.code==='size');
  const source=fixture();
  for(const end of [0,128,131,140,source.byteLength-1,source.byteLength-8])assert.throws(()=>decodeDicom(source.slice(0,end)),DicomError);
  const invalid=new Uint8Array(source.slice(0));invalid[128]=0;assert.throws(()=>decodeDicom(invalid.buffer),DicomError);
  assert.throws(()=>decodeDicom(fixture({extras:()=>[{tag:0x00280010,vr:'US',value:words([9])}]})),DicomError);
});
test('large rectangular input is reduced within 2000px preserving orientation and output memory bounds',()=>{
  const pixels=Array.from({length:4000*4},(_,i)=>i%4000<2000?0:255);
  const result=decodeDicom(fixture({rows:4,cols:4000,bits:8,pixels}));
  assert.equal(result.width,2000);assert.equal(result.height,2);assert.equal(result.rgba.byteLength,16000);
  assert.equal(result.rgba[0],0);assert.equal(result.rgba[(result.width-1)*4],255);
});
