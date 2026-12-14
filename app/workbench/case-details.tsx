"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, ChevronsUpDown, FileText, X } from "lucide-react";
import type { UploadedRadiograph } from "@/components/radiograph-uploader";
import { LengthHint } from "@/components/reading-chat";
import type { ResolvedStudy } from "@/lib/contracts";
import { BODY_PARTS, LATERALITY_OPTIONS, RADIOGRAPHY_PROFILES, type BodyPart } from "@/lib/radiography";
import { draftItems, STUDY, type Notes } from "./physician-draft-state";
import "./case-details.css";

type Laterality = (typeof LATERALITY_OPTIONS)[number];
type BodyPartFields = {
  bodyPart: BodyPart;
  anatomy: string;
  processing: boolean;
  onBodyPart: (value: BodyPart) => void;
  onAnatomy: (value: string) => void;
};

type PanelProps = BodyPartFields & {
  hidden: boolean;
  textOnly: string;
  inputNotice: string;
  error: string;
  uploadError: string;
  connection: ReactNode;
};

type CaseDetailsProps = PanelProps & {
  images: UploadedRadiograph[];
  notes: Notes;
  resolvedStudy?: ResolvedStudy;
  clinicalContext: string;
  laterality: Laterality;
  onDone: () => void;
  onOpenNote: (id: string) => void;
  onHistory: (value: string) => void;
  onLaterality: (value: Laterality) => void;
  onProjection: (value: string, imageId?: string) => void;
};

type TextOnlyProps = PanelProps & {
  loading: boolean;
  busy: boolean;
  actionReadiness: string;
  onText: (value: string) => void;
  onAnalyze: () => void;
  onBack: () => void;
};

function Picker({ id, label, value, disabled, onChange, children }: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="case-row">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
        {children}
      </select>
      {!disabled && <ChevronsUpDown size={15} aria-hidden />}
    </div>
  );
}

// Keep automatic values as display hints until the doctor explicitly selects a value.
function detected(value?: string) {
  return value && !["不明", "未知", "体位不明", "部位不明"].includes(value)
    ? value + " · 自动识别" : "自动识别";
}

function BodyPartPicker({ bodyPart, anatomy, processing, onBodyPart, onAnatomy, hint }: BodyPartFields & { hint: string }) {
  return <>
    <Picker id="body-part" label="检查部位" value={bodyPart} disabled={processing}
      onChange={value => onBodyPart(value as BodyPart)}>
      {BODY_PARTS.map(part => <option key={part} value={part}>
        {part === "部位不明" ? hint : part}
      </option>)}
    </Picker>
    {RADIOGRAPHY_PROFILES[bodyPart].allowCustomAnatomy && (
      <div className="case-row">
        <label htmlFor="anatomy">具体部位</label>
        <input id="anatomy" value={anatomy} disabled={processing} maxLength={40}
          placeholder="填写具体解剖部位" onChange={event => onAnatomy(event.target.value)} />
      </div>
    )}
  </>;
}

function usePanelScroll(hidden: boolean) {
  const content = useRef<HTMLDivElement>(null);
  // Reset before paint, so a requested field can still be focused on the next frame.
  useLayoutEffect(() => {
    if (!hidden && content.current) content.current.scrollTop = 0;
  }, [hidden]);

  return content;
}

export function TextOnlyPanel({
  hidden, bodyPart, anatomy, textOnly, processing, loading, busy,
  actionReadiness, inputNotice, error, uploadError, connection,
  onBodyPart, onAnatomy, onText, onAnalyze, onBack,
}: TextOnlyProps) {
  const content = usePanelScroll(hidden);
  return (
    <section id="text-only-panel" aria-label="仅整理文字" className="studio-panel case-details text-only-panel" hidden={hidden}>
      <div className="studio-panel-heading editor-heading">
        <h2>仅整理文字</h2>
        <button type="button" onClick={onBack}><ChevronLeft size={17} aria-hidden />返回报告</button>
      </div>
      <div ref={content} className="studio-panel-content">
        {connection}
        <div className="case-group">
          <BodyPartPicker bodyPart={bodyPart} anatomy={anatomy} processing={processing} hint="请选择"
            onBodyPart={onBodyPart} onAnatomy={onAnatomy} />
        </div>
        <section className="case-section">
          <label className="case-label" htmlFor="observations">医师所见</label>
          <textarea id="observations" rows={5} value={textOnly} aria-invalid={textOnly.length > 4000}
            placeholder="输入或粘贴需要整理的文字记录…" onChange={event => onText(event.target.value)} />
          <LengthHint value={textOnly} limit={4000} />
        </section>
        <button type="button" className="case-submit" onClick={onAnalyze} disabled={!loading && busy}
          aria-describedby="analysis-readiness">
          {loading ? <X size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
          {loading ? "取消本次分析" : "整理医师所见"}
        </button>
        <p className="case-caption" id="analysis-readiness" role="status">{actionReadiness}</p>
        {inputNotice && <p role="status" className="case-caption">{inputNotice}</p>}
        {error && <p role="alert" className="case-caption">{error}</p>}
        {uploadError && <p role="alert" className="case-caption">{uploadError}</p>}
      </div>
    </section>
  );
}

export function CaseDetails({
  hidden, images, notes, resolvedStudy: study, clinicalContext, textOnly,
  bodyPart, anatomy, laterality, processing, inputNotice, error, uploadError, connection,
  onDone, onOpenNote, onHistory, onBodyPart, onAnatomy, onLaterality, onProjection,
}: CaseDetailsProps) {
  const content = usePanelScroll(hidden);
  const profile = RADIOGRAPHY_PROFILES[bodyPart];
  const lateralities = LATERALITY_OPTIONS.filter(item =>
    profile.laterality ? item !== "不适用" : item === "不适用" || item === "不明"
  );
  const drafts = draftItems(notes, images);
  const pending = Boolean(textOnly.trim());

  return (
    <section id="details-panel" aria-label="病例资料" className="studio-panel case-details" hidden={hidden}>
      <div className="studio-panel-heading editor-heading">
        <h2>病例资料</h2>
        <button type="button" onClick={onDone}><Check size={17} aria-hidden />完成</button>
      </div>
      <div ref={content} className="studio-panel-content">
        {connection}
        <section id="clinical-information" className="case-section">
          <div className="case-label">
            <label htmlFor="clinical-context">症状与病史</label>
            <small>选填</small>
          </div>
          <textarea id="clinical-context" rows={4} value={clinicalContext}
            placeholder="填写主要症状、病程和相关病史…"
            aria-invalid={clinicalContext.length > 3000} onChange={event => onHistory(event.target.value)} />
          <LengthHint value={clinicalContext} limit={3000} />
        </section>

        <section className="case-section" aria-labelledby="case-exam-title">
          <h3 id="case-exam-title">检查信息</h3>
          <div className="case-group">
            <BodyPartPicker bodyPart={bodyPart} anatomy={anatomy} processing={processing} hint={detected(study?.bodyPart)}
              onBodyPart={onBodyPart} onAnatomy={onAnatomy} />
            {!profile.allowCustomAnatomy && (
              <Picker id="anatomy" label="具体部位" value={anatomy} disabled={processing || !profile.anatomies.length}
                onChange={onAnatomy}>
                <option value="">{detected(study?.anatomy)}</option>
                {profile.anatomies.map(part => <option key={part}>{part}</option>)}
              </Picker>
            )}
            <Picker id="laterality" label="侧别" value={laterality} disabled={processing}
              onChange={value => onLaterality(value as Laterality)}>
              {lateralities.map(side => <option key={side} value={side}>
                {side === "不明" ? detected(study?.laterality) : side}
              </option>)}
            </Picker>
            {images.map((view, index) => {
              const options = [...new Set([...profile.projections, view.projection])];
              const hint = study?.images.find(item => item.id === view.id)?.projection;
              return (
                <Picker key={view.id} id={index ? "exam-projection-" + (index + 1) : "exam-projection"}
                  label={"图 " + (index + 1) + " 体位"}
                  value={view.projection} disabled={processing || options.length === 1}
                  onChange={value => onProjection(value, view.id)}>
                  {options.map(item => <option key={item} value={item}>
                    {item === "体位不明" ? detected(hint) : item}
                  </option>)}
                </Picker>
              );
            })}
          </div>
          {bodyPart === "部位不明" && (
            <p className="case-caption">手动调整具体部位或体位时，请先选择检查部位。</p>
          )}
          {images.some(image => image.studyHints) && (
            <div className="case-caption" role="note">
              <strong>DICOM 文件中的检查提示</strong>
              {images.map(({ id, studyHints: hints }, i) => hints && (
                <p key={id}>图 {i + 1} · {[hints.bodyPart, hints.anatomy, hints.laterality, hints.projection].filter(Boolean).join(" · ") || "未提供可用提示"}</p>
              ))}
              <p>核对原片后，可在上方修改检查信息。</p>
            </div>
          )}
        </section>

        {(drafts.length > 0 || pending) && (
          <section className="case-section" aria-labelledby="case-draft-title">
            <h3 id="case-draft-title">医师草稿</h3>
            <div className="case-group">
              {drafts.map(({ id, label, note }, index) => (
                <button type="button" key={id} className="case-link" onClick={() => onOpenNote(id)}
                  aria-label={"编辑" + label} aria-describedby={"case-note-state-" + index}>
                  <span>{label}</span>
                  <span id={"case-note-state-" + index} data-changed={note.changed}>
                    {note.changed ? "待核对" : note.excluded ? "不随发" : "随发"}
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ))}
              {pending && (
                <button type="button" className="case-link" onClick={() => onOpenNote(STUDY)}>
                  <span>查看导入影像前的文字记录</span><ChevronRight size={16} aria-hidden />
                </button>
              )}
            </div>
          </section>
        )}
        {inputNotice && <p role="status" className="case-caption">{inputNotice}</p>}
        {error && <p role="alert" className="case-caption">{error}</p>}
        {uploadError && <p role="alert" className="case-caption">{uploadError}</p>}
      </div>
    </section>
  );
}
