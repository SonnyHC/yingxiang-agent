"use client";

import { useRef, useState } from "react";
import { ArrowRight, Check, Download, LoaderCircle, Pencil } from "lucide-react";
import ReportDraftEditor from "@/components/report-draft-editor";
import type { UploadedRadiograph } from "@/components/radiograph-uploader";
import type { ReadingMessage } from "@/components/reading-chat";
import type { AnalyzeInput, ResolvedStudy } from "@/lib/contracts";
import type { SaveReportFile } from "@/lib/report-file";
import { DRAFT_LABELS, joinDraft, type DraftSections } from "@/lib/report-draft";
import type { Analysis } from "./workbench-client";
import { DraftComparisonPanel } from "./draft-comparison";
import {
  addResponse, analysisVersion, displayTime, draftRows, editSections, findAddition, reportDocument,
  reportText, versionCaption, versionLabel, type ReportVersion,
} from "./report-version";
import "./report-panel.css";

type Format = "PDF" | "TXT";
type Options = { host: "web" | "desktop"; images: UploadedRadiograph[]; saveFile: SaveReportFile };
type Feedback = { message: string; error?: boolean };

function hasRecord(version: ReportVersion) {
  return Boolean(version.analysis || version.input.physicianDrafts?.length || joinDraft(version.sections));
}

export function useReportVersions({ host, images, saveFile }: Options) {
  const [versions, setVersions] = useState<ReportVersion[]>([]);
  const [view, setView] = useState<number>();
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [exporting, setExporting] = useState<Format>();
  const exportTask = useRef<symbol | null>(null);
  const latest = versions.at(-1);
  const active = latest?.stale ? undefined : latest;
  const selected = view === undefined ? latest : versions[view - 1];
  const draft = active ? joinDraft(active.sections) : "";
  const hasContent = versions.some(hasRecord);
  const unsaved = versions.some(version => !version.exported &&
    (version === active || version.modified || version.reviewed || version.checked.length > 0) && hasRecord(version));

  function select(number?: number) {
    setView(number);
    setEditing(false);
    setFeedback(undefined);
  }

  function cancelExport() {
    exportTask.current = null;
    setExporting(undefined);
  }

  function reset() {
    cancelExport();
    setVersions([]);
    select();
  }

  function invalidate() {
    if (!active) return;
    cancelExport();
    setVersions(previous => previous.map(version => version.stale ? version : {
      ...version, stale: true, reviewed: false, checked: [],
    }));
    select();
  }

  function finish(result: Analysis, input: AnalyzeInput, priorities: string[]) {
    cancelExport();
    setVersions(previous => {
      const last = previous.at(-1);
      // A local question before the first run is part of the first draft, not a prior analysis round.
      const merge = last && !last.analysis && !last.stale;
      const keep = merge ? previous.slice(0, -1) : previous;
      const next = analysisVersion(keep.length + 1, input, images, result, priorities, last);
      return [...keep, next];
    });
    select();
  }

  function add(reply: ReadingMessage | undefined, input: AnalyzeInput, study?: ResolvedStudy) {
    if (!reply || reply.role !== "assistant" || reply.archived || reply.analysisSummary || exporting || findAddition(active, reply)) return;
    const timestamp = new Date().toISOString();
    setVersions(previous => {
      const last = previous.at(-1);
      const current = last?.stale ? undefined : last;
      const next = addResponse(current, previous.length + 1, input, images, reply, timestamp, study);
      return current ? [...previous.slice(0, -1), next] : [...previous, next];
    });
    select();
  }

  function update(next: ReportVersion, message?: string) {
    if (exporting || !active || selected !== active) return;
    setVersions(previous => previous.map(version => version === active ? { ...next, exported: undefined } : version));
    setFeedback(message ? { message } : undefined);
  }

  async function download(format: Format) {
    if (exportTask.current || !selected || !hasRecord(selected) || (format === "PDF" && !joinDraft(selected.sections))) return;
    const task = Symbol();
    exportTask.current = task;
    const isCurrent = () => exportTask.current === task;
    setFeedback(undefined);
    setExporting(format);
    try {
      let saved: boolean;
      if (format === "PDF") {
        const { downloadReportPdf } = await import("@/lib/report-pdf");
        if (!isCurrent()) return;
        saved = await downloadReportPdf(reportDocument(selected), isCurrent,
          (name, bytes) => saveFile(name.replace(".pdf", `_第${selected.number}版.pdf`), bytes));
      } else {
        const filename = `阅片搭子_辅助报告_第${selected.number}版_${new Date().toISOString().slice(0, 10)}.txt`;
        saved = await saveFile(filename, new TextEncoder().encode("\ufeff" + reportText(selected)));
      }
      if (!isCurrent()) return;
      if (saved) {
        setVersions(previous => previous.map(version => version === selected ? { ...version, exported: format } : version));
      }
      const message = !saved ? "已取消保存" : host === "desktop" ? `已保存 ${format}` : `已发起 ${format} 下载`;
      setFeedback({ message: `${message} · 第 ${selected.number} 版` });
    } catch (error) {
      if (isCurrent()) setFeedback({ error: true, message: error instanceof Error ? error.message : `${format} 导出失败，请重试。` });
    } finally {
      if (isCurrent()) cancelExport();
    }
  }

  return {
    versions, selected, active, latest, draft, editing, exporting, feedback, hasContent, unsaved, host,
    hasDraft: Boolean(active), hasHistory: versions.length > 0,
    versionNotice: active && active.number > 1
      ? `已生成第 ${active.number} 版，旧稿已保留。可在报告中对照。` : "",
    contains: (reply: ReadingMessage) => Boolean(findAddition(active, reply)),
    replyEdited: (reply: ReadingMessage) => Boolean(findAddition(active, reply)?.edited),
    stopEditing: () => setEditing(false),
    reset, invalidate, finish, add, select, setEditing, update, download,
  };
}

type PanelProps = {
  reports: ReturnType<typeof useReportVersions>;
  hidden: boolean;
  busy: boolean;
  studyCaption?: string;
  hasImages: boolean;
  onWriteDraft: () => void;
  onTextOnly: () => void;
};

function CompareVersions({ selected, versions, onSelect }: {
  selected: ReportVersion;
  versions: ReportVersion[];
  onSelect: (number: number) => void;
}) {
  const others = versions.filter(item => item !== selected).reverse();
  const [id, setId] = useState(others[0].number);
  const other = others.find(v => v.number === id) ?? others[0];
  const keys = (Object.keys(DRAFT_LABELS) as (keyof DraftSections)[])
    .filter(key => selected.sections[key] !== other.sections[key]);
  return <details className="report-compare">
    <summary>对照第 {other.number} 版</summary>
    {others.length > 1 && <select aria-label="选择对照版本" value={other.number} onChange={event => setId(Number(event.target.value))}>
      {others.map(v => <option key={v.number} value={v.number}>{versionLabel(v)}</option>)}
    </select>}
    <p>{versionCaption(other)} · {displayTime(other.generatedAt)}</p>
    {keys.length ? keys.map(key => <div key={key}>
      <strong>{DRAFT_LABELS[key]}</strong>
      {[other, selected].map(v => <div key={v.number}><small>第 {v.number} 版</small><p>{v.sections[key] || "未填写"}</p></div>)}
    </div>) : <p>两个版本的正文相同。</p>}
    <button type="button" className="secondary-button" onClick={() => onSelect(other.number)}>查看第 {other.number} 版</button>
  </details>;
}

function OriginalDrafts({ version }: { version: ReportVersion }) {
  const { input, images, analysis } = version;
  const drafts = draftRows(images, input.physicianDrafts);
  const textOnly = !images.length && input.observations;
  return <>
    {Boolean(drafts.length || textOnly) && <details className="report-original">
      <summary>医师原稿</summary>
      {drafts.map(({ label, text }) => <div key={label}><strong>{label}</strong><p>{text}</p></div>)}
      {textOnly && <p>{textOnly}</p>}
    </details>}
    {analysis && <>
      <details className="report-original">
        <summary>AI 初稿</summary>
        <p>{analysis.report.draft}</p>
      </details>
      <DraftComparisonPanel drafts={input.physicianDrafts} comparisons={analysis.report.draftComparison} images={images}/>
    </>}
  </>;
}

export function ReportPanel({ reports, hidden, busy, studyCaption, hasImages, onWriteDraft, onTextOnly }: PanelProps) {
  const { selected, active, versions, editing, exporting, feedback, latest } = reports;
  const historical = Boolean(selected && selected !== active);
  const locked = Boolean(busy || exporting);
  const textEntry = <button type="button" className="secondary-button report-text-entry" disabled={locked} onClick={onTextOnly}>
    仅整理文字<ArrowRight size={16} aria-hidden/>
  </button>;
  const hasText = selected && Boolean(joinDraft(selected.sections));
  const status = !selected ? "未生成" : selected.stale ? "已过期" : selected.reviewed ? "已复核" : "待复核";
  const title = selected ? versionCaption(selected) : studyCaption;
  const reviewComplete = selected && selected.priorities.every(text => selected.checked.includes(text));
  const saveHint = reports.host === "desktop" ? "草稿仅保留在本次会话，关闭前请导出。" : "草稿仅保留在本页，刷新前请导出。";
  const body = useRef<HTMLDivElement>(null);
  function select(number: number) {
    if (exporting) return;
    reports.select(number);
    body.current?.scrollTo(0, 0);
  }

  return <section id="draft-panel" aria-label="报告草稿" className="studio-panel" hidden={hidden}>
    <div className="studio-panel-heading">
      <div><h2>报告草稿</h2><p>{title || "当前检查"} · {status}</p></div>
      {selected && !historical && <button type="button" aria-label={editing ? "完成编辑" : "编辑草稿"} title={editing ? "完成编辑" : "编辑医师修订稿"}
        disabled={locked} onClick={() => {
          reports.setEditing(!editing);
          if (!editing) window.requestAnimationFrame(() => document.getElementById("draft-findings")?.focus());
        }}>{editing ? <Check size={17}/> : <Pencil size={16}/>}</button>}
    </div>
    <div className="studio-panel-content studio-draft-preview" ref={body}>
      {latest && (versions.length > 1 || latest.stale) && <div className="report-versions">
        <label>报告版本<select aria-label="报告版本" value={selected?.number ?? 0} disabled={Boolean(exporting)}
          onChange={event => select(Number(event.target.value))}>
          {!active && <option value={0}>当前资料 · 未生成</option>}
          {versions.slice().reverse().map(v => <option key={v.number} value={v.number}>
            {versionLabel(v)}{v === active ? " · 最新" : ""}
          </option>)}
        </select></label>
        {historical && <div className="report-history" role="status">
          {selected?.stale ? "资料已修改。此稿已过期，导出保留原检查资料。" : "正在查看历史版本，追问和编辑使用最新版。"}
          <button type="button" disabled={Boolean(exporting)} onClick={() => select(active?.number ?? 0)}>
            {active ? `返回最新第 ${active.number} 版` : "返回当前资料"}
          </button>
        </div>}
        {selected && versions.length > 1 && <CompareVersions key={selected.number} selected={selected} versions={versions} onSelect={select}/>}
      </div>}
      {selected ? <>
        <div className="report-time">{displayTime(selected.generatedAt)} · 第 {selected.number} 版</div>
        {!hasImages && !historical && textEntry}
        <OriginalDrafts key={selected.number} version={selected}/>
        <div className="report-revision">
          <strong>医师修订稿</strong>
          {selected.analysis && !selected.modified && <span>沿用 AI 初稿</span>}
        </div>
        <ReportDraftEditor value={selected.sections} editing={editing && !historical}
          onChange={sections => reports.update(editSections(selected, sections), "正文已修改，请重新核对。")} exporting={locked}/>
        {selected.priorities.length > 0 && <section className="studio-review-list">
          <h3>复核要点 <small>已核对 {selected.checked.length} / {selected.priorities.length} 项</small></h3>
          {selected.priorities.map(text => <label key={text}>
            <input type="checkbox" checked={selected.checked.includes(text)} disabled={historical || locked || !hasText}
              onChange={event => {
                const checked = event.target.checked ? [...selected.checked, text] : selected.checked.filter(item => item !== text);
                reports.update({ ...selected, checked, reviewed: false });
              }}/><span>{text}</span>
          </label>)}
        </section>}
        <label className="review-checkbox"><input type="checkbox" checked={selected.reviewed}
          disabled={historical || locked || !hasText || !reviewComplete}
          onChange={event => reports.update({ ...selected, reviewed: event.target.checked })}/>
          <span>我已对照原始资料复核本草稿。</span>
        </label>
        {!historical && !reviewComplete && <div className="report-time">逐项核对后可确认整份草稿。</div>}
      </> : <section className="studio-empty">
        <p>{hasImages ? "全片分析后，报告会显示在这里。也可以先写医师原稿，随影像一起提交。" :
          "导入影像后可分析全片。已有医师所见时，也可直接整理成报告。"}</p>
        {hasImages ? <button type="button" className="secondary-button" disabled={locked} onClick={onWriteDraft}>
          写草稿<ArrowRight size={14} aria-hidden/>
        </button> : textEntry}
      </section>}
    </div>
    {selected && <div className="studio-panel-footer">
      <div className={feedback?.error ? "draft-export-error" : "report-save-note"}
        role={feedback?.error ? "alert" : "status"}>
        {exporting ? `正在${reports.host === "desktop" ? "保存" : "生成"} ${exporting}…` : feedback?.message ||
          (selected.exported ? `此版已${reports.host === "desktop" ? "保存" : "发起下载"} · ${selected.exported}` : saveHint)}
      </div>
      <button type="button" disabled={locked || !hasRecord(selected)} onClick={() => void reports.download("TXT")}
        title="导出此版的病例资料、原稿、对照、修订稿和复核记录">{exporting === "TXT" ? "正在导出…" : "完整记录 TXT"}</button>
      <button type="button" disabled={locked || !hasText} title="导出修订稿 PDF"
        aria-label="导出报告 PDF" onClick={() => void reports.download("PDF")}>
        {exporting === "PDF" ? <LoaderCircle size={15} className="spin"/> : <Download size={15}/>}
        {exporting === "PDF" ? "正在生成…" : "导出草稿"}</button>
    </div>}
  </section>;
}
