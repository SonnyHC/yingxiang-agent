/** Entirely synthetic pixel patterns and identifiers; never patient data. */
export type FixtureElement = { tag: number; vr: string; value: Uint8Array };
export type DicomFixtureOptions = {
  syntax?: string; sop?: string; metaSop?: string; modality?: string; photo?: string;
  rows?: number; cols?: number; bits?: number; stored?: number; high?: number; signed?: number;
  samples?: number; frames?: string; pixels?: number[]; pixelVR?: string;
  center?: string; width?: string; slope?: string; intercept?: string; voiFunction?: string;
  body?: string; projection?: string; laterality?: string; imageLaterality?: string;
  shape?: string; intent?: string; padding?: number; paddingLimit?: number;
  extras?: (little: boolean, explicit: boolean) => FixtureElement[];
};
const LONG = new Set(['OB','OW','SQ','UN','UT']);
export const syntheticIdentity = 'SYNTHETIC_ONLY^DO_NOT_TRANSMIT';
export function textBytes(value: string, pad = 32) { const bytes = new Uint8Array(value.length + value.length % 2); for (let i=0;i<value.length;i++) bytes[i]=value.charCodeAt(i); if (value.length%2) bytes[bytes.length-1]=pad; return bytes; }
export function words(values: number[], little = true) { const bytes = new Uint8Array(values.length*2), view = new DataView(bytes.buffer); values.forEach((value,i)=>view.setUint16(i*2,value&65535,little)); return bytes; }
export function concatenate(...chunks: Uint8Array[]) { const bytes = new Uint8Array(chunks.reduce((sum,c)=>sum+c.length,0)); let at=0; for(const c of chunks){bytes.set(c,at);at+=c.length;} return bytes; }
export function element(tag: number, vr: string, value: Uint8Array, little = true, explicit = true, undefinedLength = false) {
  const item = Math.floor(tag/65536)===0xfffe;
  const header = new Uint8Array(explicit && !item && LONG.has(vr) ? 12 : 8), view = new DataView(header.buffer);
  view.setUint16(0,Math.floor(tag/65536),little);view.setUint16(2,tag%65536,little);
  const length=undefinedLength?0xffffffff:value.length;
  if(explicit&&!item){header[4]=vr.charCodeAt(0);header[5]=vr.charCodeAt(1);if(LONG.has(vr))view.setUint32(8,length,little);else view.setUint16(6,length,little);}
  else view.setUint32(4,length,little);
  return concatenate(header,value);
}
export function sequence(tag: number, items: Uint8Array[], little=true, explicit=true, undefinedLength=false): FixtureElement {
  void explicit; // Item headers always use the implicit tag/length encoding.
  const values = items.map(item => concatenate(element(0xfffee000,'',item,little,false,undefinedLength),...(undefinedLength?[element(0xfffee00d,'',new Uint8Array(),little,false)]:[])));
  // Outer undefined lengths can be created by the caller using element(..., true).
  return {tag,vr:'SQ',value:concatenate(...values)};
}
export function fixture(options: DicomFixtureOptions = {}): ArrayBuffer {
  const syntax=options.syntax??'1.2.840.10008.1.2.1', little=syntax!=='1.2.840.10008.1.2.2', explicit=syntax!=='1.2.840.10008.1.2';
  const sop=options.sop??'1.2.840.10008.5.1.4.1.1.1.1', bits=options.bits??16, signed=options.signed??0;
  const entries:FixtureElement[]=[];
  const str=(tag:number,vr:string,value:string|undefined)=>{if(value!==undefined)entries.push({tag,vr,value:textBytes(value,vr==='UI'?0:32)});};
  const us=(tag:number,value:number,vr='US')=>entries.push({tag,vr,value:words([value],little)});
  str(0x00080016,'UI',sop);str(0x00080060,'CS',options.modality??'DX');str(0x00080068,'CS',options.intent);
  str(0x00100010,'PN',syntheticIdentity);str(0x00100020,'LO','SYNTHETIC_PRIVATE_ID');
  str(0x00180015,'CS',options.body);str(0x00185101,'CS',options.projection);
  str(0x00200060,'CS',options.laterality);str(0x00200062,'CS',options.imageLaterality);
  str(0x00280008,'IS',options.frames);str(0x00280004,'CS',options.photo??'MONOCHROME2');
  us(0x00280002,options.samples??1);us(0x00280010,options.rows??2);us(0x00280011,options.cols??2);
  us(0x00280100,bits);us(0x00280101,options.stored??bits);us(0x00280102,options.high??(options.stored??bits)-1);us(0x00280103,signed);
  if(options.padding!==undefined)us(0x00280120,options.padding,signed?'SS':'US');
  if(options.paddingLimit!==undefined)us(0x00280121,options.paddingLimit,signed?'SS':'US');
  str(0x00281050,'DS',options.center);str(0x00281051,'DS',options.width);str(0x00281052,'DS',options.intercept);str(0x00281053,'DS',options.slope);str(0x00281056,'CS',options.voiFunction);str(0x20500020,'CS',options.shape);
  entries.push(...(options.extras?.(little,explicit)??[]));
  const pixelValues=options.pixels??[0,85,170,255];
  const pixelVR=options.pixelVR??(bits===8?'OB':'OW');
  const data=bits===8?new Uint8Array([...pixelValues,...(pixelValues.length%2?[0]:[])]):words(pixelValues,little);
  if(bits===8&&pixelVR==='OW'&&!little)for(let i=0;i<data.length;i+=2){const v=data[i];data[i]=data[i+1];data[i+1]=v;}
  entries.push({tag:0x7fe00010,vr:pixelVR,value:data});
  const prefix=new Uint8Array(132);prefix.set([68,73,67,77],128);
  const meta=concatenate(element(0x00020002,'UI',textBytes(options.metaSop??sop,0)),element(0x00020010,'UI',textBytes(syntax,0)));
  return concatenate(prefix,meta,...entries.sort((a,b)=>a.tag-b.tag).map(e=>element(e.tag,e.vr,e.value,little,explicit))).buffer as ArrayBuffer;
}
