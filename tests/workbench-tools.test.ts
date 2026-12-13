import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { splitDraft, joinDraft, type ReportDocument } from '../lib/report-draft';
import { redactionRect } from '../lib/image-redaction';
import { createReportPdf } from '../lib/report-pdf';
import type { Analysis, AnalyzeInput } from '../lib/contracts';
import { addResponse, analysisVersion, draftRows, editSections, reportDocument, reportText } from '../app/workbench/report-version';

test('explicit headings preserve clinical uncertainty, repeated sections and unknown text', () => {
  const draft = splitDraft('【AI 辅助草稿｜待医师复核】\n【影像所见】右侧局部线影，不能确定。\n【提示】待排骨折，不能确诊。\n【必要局限】单一体位。\n【部位核对局限】侧别待核实。\n【附注】保留原文。');
  assert.equal(draft.findings, '右侧局部线影，不能确定。');
  assert.equal(draft.impression, '待排骨折，不能确诊。');
  assert.match(draft.limitations, /单一体位[\s\S]*侧别待核实[\s\S]*保留原文/);
  assert.doesNotMatch(joinDraft(draft), /未见异常/);
  assert.deepEqual(splitDraft(joinDraft(draft)), draft);
});
test('unstructured legacy draft is never discarded or promoted to a diagnosis', () => {
  const source = '未读取影像，只整理人工观察。\n不能确定侧别。';
  assert.deepEqual(splitDraft(source), { findings: source, impression: '', limitations: '' });
  assert.deepEqual(splitDraft(''), { findings: '', impression: '', limitations: '' });
});

const views = ['first', 'second'].map(id => ({
  id, projection: '体位不明', width: 640, height: 640, name: 'excluded.png', data: 'excluded-pixels',
  originalSize: 1, processedSize: 1,
}));
const material: AnalyzeInput = {
  mode: 'live', bodyPart: '胸部', projection: '体位不明', clinicalContext: '', observations: '', question: '',
  images: views.map(({id, projection, data}) => ({id, projection, data})),
};
const result: Analysis = {
  mode: 'live', model: 'test', generatedAt: '2026-11-01T00:00:00Z', steps: [],
  report: {
    summary: '', quality: [], findings: [], differentials: [], priorityReview: [], questions: [], limitations: [],
    draft: '【影像所见】原始 AI 所见。\n【提示】原始提示。', references: [],
  },
};

test('report keeps both originals, binds comparisons by submitted image ID and exports revisions separately', () => {
  const physicianDrafts = [{text:'综合原文'}, {imageId:'second',text:'第二张原文'}, {imageId:'first',text:'第一张原文\n  保留缩进'}];
  const draftComparison = [
    {imageId:'second',agreements:['第二张一致项'],discrepancies:[],omissions:[]},
    {imageId:'first',agreements:[],discrepancies:['第一张分歧'],omissions:['第一张遗漏']},
    {agreements:[],discrepancies:[],omissions:[]},
  ];
  const analysis = {...result, report: {...result.report, draftComparison}};
  const version = analysisVersion(1, {...material, physicianDrafts}, views, analysis, []);
  physicianDrafts[1].text = '后续输入';
  draftComparison[0].agreements[0] = '后续对照';
  analysis.report.draft = '后续初稿';
  const revision = editSections(version, {...version.sections, findings:'人工修订'});
  const txt = reportText(revision);
  assert.ok(txt.includes('【医师原稿】\n图 1\n第一张原文\n  保留缩进\n图 2\n第二张原文\n综合稿\n综合原文'));
  assert.ok(txt.includes('【AI 初稿】\n' + result.report.draft));
  assert.match(txt, /图 1\n分歧\n· 第一张分歧\n可能遗漏\n· 第一张遗漏\n图 2\n一致\n· 第二张一致项/);
  assert.match(txt, /综合稿\n未列出分歧或可能遗漏/);
  assert.match(txt, /【医师修订稿】\n【影像所见】\n人工修订/);
  assert.doesNotMatch(txt, /后续|excluded/);
  assert.equal(reportDocument(revision).draft.findings, '人工修订');
  assert.doesNotMatch(JSON.stringify(reportDocument(revision)), /原文|原始 AI 所见|第一张分歧/);
  const next = analysisVersion(2, material, views, result, [], revision);
  assert.doesNotMatch(reportText(next), /人工修订|原文|第一张分歧|医师原稿/);
  assert.equal(reportText(revision), txt);
});

test('no comparisons for unsubmitted drafts and no inferred agreement for an absent result', () => {
  assert.deepEqual(draftRows(views, undefined), []);
  const rows = draftRows(views, [{imageId:'second',text:'单张原文'}]);
  assert.deepEqual(rows, [{label:'图 2',text:'单张原文',groups:[],note:'本次未返回对照结果。'}]);
});

test('accepted chat text stays in the revision only, scoped to its original submission', () => {
  const reply = {role:'assistant' as const,content:'区域回复'};
  const chat = addResponse(undefined, 1, material, views, reply, result.generatedAt);
  const first = analysisVersion(1, material, views, result, [], chat);
  assert.equal(first.analysis?.report.draft, result.report.draft);
  assert.equal(first.sections.findings, '原始 AI 所见。\n\n区域回复');
  assert.equal(reportText(first).split(reply.content).length, 2);
  assert.doesNotMatch(reportText(analysisVersion(2, material, views, result, [], first)), /区域回复/);
  assert.doesNotMatch(reportText(analysisVersion(2, material, views, result, [], {...chat,stale:true})), /区域回复/);
});
test('redaction bounds expand outward, clamp at edges and support reverse selection', () => {
  assert.deepEqual(redactionRect({x:120.7,y:90.2}, {x:10.4,y:20.7}, 100, 80), {x:10,y:20,width:90,height:60});
  assert.deepEqual(redactionRect({x:-10,y:-20}, {x:10,y:20}, 100, 80), {x:0,y:0,width:10,height:20});
  assert.equal(redactionRect({x:0,y:0}, {x:0,y:10}, 100, 80), null);
  assert.equal(redactionRect({x:NaN,y:0}, {x:10,y:10}, 100, 80), null);
});

const report: ReportDocument = {
  generatedAt: '2026-10-23 12:00:00', metadata: [{label:'检查部位',value:'胸部 · 侧别不明'}, {label:'输入',value:'软件测试合成文本，未读取患者影像'}],
  draft: { findings: '右下肺局部密度增高，边界欠清；该描述仅用于软件排版测试。\n其余区域未作评估，不能自动填写正常。', impression: '性质待核实，请结合原始影像与临床资料。', limitations: '单一体位、无既往片，不能排除重叠影。' },
  reviewed: false, priorities: ['核实病变位置与侧别，不确定性必须保留。'], limitations:['教学科研原型，未经临床性能验证。'], references:[],
};
test('PDF embeds Chinese text and produces bounded A4 pages for short and long reports', async () => {
  const font = readFileSync('public/fonts/noto-pdf/YuepianPDFSansSC-Regular.ttf');
  mkdirSync('outputs/workbench-tools', {recursive:true});
  const short = await createReportPdf(report, font);
  const doc = await PDFDocument.load(short);
  assert.equal(doc.getPageCount(), 1);
  assert.ok(Math.abs(doc.getPage(0).getWidth() - 595.28) < 1);
  writeFileSync('outputs/workbench-tools/report-short.pdf', short);
  const long = await createReportPdf({...report, reviewed:true, draft:{...report.draft, findings:Array.from({length:90},(_,i)=>`${i + 1}. 长报告排版测试：保留完整所见与必要局限，不因分页截断。`).join('\n')}, references:[{title:'长链接换行测试',url:'https://example.org/'+'longidentifier'.repeat(30),note:'不调用外部服务。'}]}, font);
  assert.ok((await PDFDocument.load(long)).getPageCount() >= 3);
  writeFileSync('outputs/workbench-tools/report-long.pdf',long);
  await assert.rejects(createReportPdf({...report,draft:{...report.draft,findings:'测试 🧪'}},font), /PDF 字体不支持/);
});
