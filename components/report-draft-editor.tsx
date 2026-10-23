"use client";
import { ArrowDownToLine, FileText, LoaderCircle } from 'lucide-react';
import { DRAFT_LABELS, joinDraft, type DraftSections } from '@/lib/report-draft';
import './report-draft-editor.css';

type Props = {
  value: DraftSections; onChange: (value: DraftSections) => void;
  reviewed: boolean; onReviewedChange: (value: boolean) => void;
  exporting: boolean; exportError: string; onPdf: () => void; onText: () => void;
};
export default function ReportDraftEditor({ value, onChange, reviewed, onReviewedChange, exporting, exportError, onPdf, onText }: Props) {
  const empty = !joinDraft(value);
  return <>
    <div className="draft-notice"><FileText size={18}/><div><strong>编辑与复核报告</strong><p>AI 辅助草稿。请对照原始资料编辑，修改后需重新勾选复核。</p></div></div>
    <div className="draft-sections">
      {(Object.keys(DRAFT_LABELS) as (keyof DraftSections)[]).map((key, index) => <label key={key} className={`draft-section draft-section-${key}`} htmlFor={`draft-${key}`}><span><small>0{index + 1}</small>{DRAFT_LABELS[key]}</span><textarea id={`draft-${key}`} value={value[key]} rows={key === 'findings' ? 9 : 6} maxLength={12000} disabled={exporting} placeholder="未填写；请依据实际材料补充，不自动补写正常。" onChange={e => onChange({ ...value, [key]: e.target.value })}/></label>)}
    </div>
    <label className={`review-checkbox ${reviewed ? 'is-reviewed' : ''}`}><input type="checkbox" checked={reviewed} disabled={exporting || empty} onChange={e => onReviewedChange(e.target.checked)}/><span>我已对照原始资料复核本草稿，并理解其仅供教学科研使用，不代表正式医师签署。</span></label>
    <div className="draft-export-actions"><button type="button" className="export-button" disabled={exporting || empty} onClick={onPdf}>{exporting ? <LoaderCircle size={17} className="draft-export-spinner"/> : <ArrowDownToLine size={17}/>}<span>{exporting ? '正在生成 PDF…' : '导出报告 PDF'}</span></button><button type="button" className="draft-export-text" disabled={exporting || empty} onClick={onText}>完整记录 TXT</button></div>
    <p className="export-note">PDF 包含当前草稿、核实事项、分析边界和复核状态；完整模型过程保留在 TXT 中。文件在本机生成。</p>
    {exporting && <p className="export-note" role="status">首次导出需要载入中文字体，请稍候。</p>}
    {exportError && <p className="draft-export-error" role="alert">{exportError}</p>}
  </>;
}
