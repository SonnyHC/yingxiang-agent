"use client";

import { useId, useRef, useState } from "react";
import { ArrowRight, ClipboardCheck, Info, ShieldAlert } from "lucide-react";
import type { StudyReview, StudySelection } from "@/lib/contracts";
import { BODY_PARTS, LATERALITY_OPTIONS, MAX_RADIOGRAPH_IMAGES, getRadiographyProfile } from "@/lib/radiography";
import "./study-review-panel.css";

type Props = {
  review: StudyReview;
  selection: StudySelection;
  onConfirm: (selection: StudySelection, projections: { id: string; projection: string }[]) => void;
  onDismiss: () => void;
  disabled?: boolean;
};

const UNKNOWN_BODY = "部位不明";
const UNKNOWN_ANATOMY = "不明";
const UNKNOWN_PROJECTION = "体位不明";
// Matches the existing public input contract. This is a field limit, not a medical rule.
const MAX_ANATOMY_LENGTH = 40;

function lateralitiesFor(bodyPart: string): readonly string[] {
  const profile = getRadiographyProfile(bodyPart);
  return LATERALITY_OPTIONS.filter((option) => profile?.laterality ? option !== "不适用" : option === "不适用" || option === "不明");
}

function normalizeSelection(selection: StudySelection): StudySelection {
  const bodyPart = (BODY_PARTS as readonly string[]).includes(selection.bodyPart) ? selection.bodyPart : UNKNOWN_BODY;
  const profile = getRadiographyProfile(bodyPart);
  const anatomy = selection.anatomy?.trim() ?? "";
  return {
    bodyPart,
    anatomy: profile?.allowCustomAnatomy ? anatomy === UNKNOWN_ANATOMY ? "" : anatomy : profile?.anatomies.includes(anatomy) ? anatomy : UNKNOWN_ANATOMY,
    laterality: lateralitiesFor(bodyPart).includes(selection.laterality) ? selection.laterality : "不明",
  };
}

function projectionOptions(bodyPart: string): string[] {
  return [...new Set([UNKNOWN_PROJECTION, ...(getRadiographyProfile(bodyPart)?.projections ?? [])])];
}

function editableProjections(review: StudyReview, bodyPart: string) {
  const options = projectionOptions(bodyPart);
  return review.images.map((image) => ({ id: image.id, projection: options.includes(image.projection) ? image.projection : UNKNOWN_PROJECTION }));
}

function confirmationBlocker(review: StudyReview, selection: StudySelection): string {
  if (review.status !== "needs_confirmation") return "本次图像不能继续，请返回修改资料。";
  if (review.images.length === 0 || review.images.length > MAX_RADIOGRAPH_IMAGES || review.images.some((image) => !image.id.trim()) || new Set(review.images.map((image) => image.id)).size !== review.images.length) {
    return "逐图核对记录不完整，请返回重新提交图片。";
  }
  if (review.images.some((image) => image.ordinaryRadiograph !== true || image.readable !== true)) {
    return "图像类别或可读性尚未满足要求，不能通过确认继续。请查看逐图原因并返回修改资料。";
  }
  const profile = getRadiographyProfile(selection.bodyPart);
  if (!profile || selection.bodyPart === UNKNOWN_BODY) return "请先选择明确的检查部位；无法归入列表时可选择“其他部位”并填写具体部位。";
  const anatomy = selection.anatomy.trim();
  if (profile.allowCustomAnatomy && (!anatomy || ["不明", "未知", "部位不明", "其他", "其他部位"].includes(anatomy))) return "请填写“其他部位”的具体解剖位置。";
  if (anatomy.length > MAX_ANATOMY_LENGTH) return `具体部位最多 ${MAX_ANATOMY_LENGTH} 字，请简要填写解剖位置。`;
  if (!profile.allowCustomAnatomy && anatomy !== UNKNOWN_ANATOMY && !profile.anatomies.includes(anatomy)) return "具体部位与检查部位不匹配，请重新选择。";
  if (!lateralitiesFor(selection.bodyPart).includes(selection.laterality)) return "请按当前部位重新选择左右侧；不确定时保留“不明”。";
  return "";
}

/** A changed review or incoming selection replaces the entire draft synchronously.
 * The parent still owns request epochs and must remove a panel when other inputs change.
 */
export default function StudyReviewPanel(props: Props) {
  const [source, setSource] = useState({ review: props.review, revision: 0 });
  if (source.review !== props.review) {
    // A fresh server review can contain identical text and still start a new attempt.
    // Adjust during render so no frame exposes the preceding draft or submission lock.
    setSource({ review: props.review, revision: source.revision + 1 });
  }
  return <StudyReviewDraft key={JSON.stringify([source.revision, props.review, props.selection])} {...props}/>;
}

function StudyReviewDraft({ review, selection, onConfirm, onDismiss, disabled = false }: Props) {
  const uid = useId();
  const [draft, setDraft] = useState(() => normalizeSelection(review.suggestedStudy ?? selection));
  const [projections, setProjections] = useState(() => editableProjections(review, normalizeSelection(review.suggestedStudy ?? selection).bodyPart));
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const confirmingRef = useRef(false);
  const rejected = review.status === "rejected";
  const profile = getRadiographyProfile(draft.bodyPart);
  const blocker = confirmationBlocker(review, draft);
  const projectionChoices = projectionOptions(draft.bodyPart);
  const locked = disabled || submitted;

  function changeBodyPart(bodyPart: string) {
    if (locked) return;
    // A new group is not evidence for an anatomy, side, or projection.
    setDraft(normalizeSelection({ bodyPart, anatomy: UNKNOWN_ANATOMY, laterality: draft.laterality }));
    setProjections((previous) => previous.map((image) => ({ ...image, projection: UNKNOWN_PROJECTION })));
    setSubmitError("");
  }

  function confirm() {
    if (locked || confirmingRef.current || confirmationBlocker(review, draft)) return;
    confirmingRef.current = true;
    setSubmitted(true);
    setSubmitError("");
    try {
      // Use the exact editable snapshot, not a parent setState followed by stale state.
      onConfirm({ ...draft, anatomy: draft.anatomy.trim() }, projections.map((image) => ({ ...image })));
    } catch {
      confirmingRef.current = false;
      setSubmitted(false);
      setSubmitError("确认未能提交，请重试或返回修改资料。");
    }
  }

  return <section className={`study-review-panel${rejected ? " study-review-panel--rejected" : ""}`} aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-reason`} aria-busy={disabled}>
    <header className="srp-heading">
      {rejected ? <ShieldAlert size={19} aria-hidden="true"/> : <ClipboardCheck size={19} aria-hidden="true"/>}
      <div><h3 id={`${uid}-title`}>{rejected ? "本次影像暂不能继续" : "请核对本次检查资料"}</h3><p>模型核对也可能出错，请对照原图和已知检查资料。</p></div>
    </header>
    <p id={`${uid}-reason`} className="srp-reason">{review.reason || (rejected ? "请查看下方逐图原因。" : "检查资料存在不确定信息，需要您核实。")}</p>

    {!rejected && <fieldset className="srp-fields" disabled={locked}>
      <legend>本次检查资料</legend>
      <div className="srp-field-grid">
        <label htmlFor={`${uid}-body`}>检查部位<select id={`${uid}-body`} value={draft.bodyPart} onChange={(event) => changeBodyPart(event.target.value)}>
          {BODY_PARTS.map((bodyPart) => <option key={bodyPart} value={bodyPart}>{bodyPart}</option>)}
        </select></label>
        <label htmlFor={`${uid}-anatomy`}>具体部位{profile?.allowCustomAnatomy ? <input id={`${uid}-anatomy`} value={draft.anatomy} maxLength={MAX_ANATOMY_LENGTH} placeholder="填写具体解剖位置" aria-describedby={`${uid}-anatomy-hint`} onChange={(event) => setDraft((previous) => ({ ...previous, anatomy: event.target.value }))}/> : <select id={`${uid}-anatomy`} value={draft.anatomy} disabled={locked || draft.bodyPart === UNKNOWN_BODY} onChange={(event) => setDraft((previous) => ({ ...previous, anatomy: event.target.value }))}>
          <option value={UNKNOWN_ANATOMY}>具体部位不明</option>{profile?.anatomies.map((anatomy) => <option key={anatomy} value={anatomy}>{anatomy}</option>)}
        </select>}</label>
        <label htmlFor={`${uid}-side`}>左右侧<select id={`${uid}-side`} value={draft.laterality} onChange={(event) => setDraft((previous) => ({ ...previous, laterality: event.target.value }))}>{lateralitiesFor(draft.bodyPart).map((laterality) => <option key={laterality} value={laterality}>{laterality}</option>)}</select></label>
        <p id={`${uid}-anatomy-hint`} className="srp-field-hint">{profile?.allowCustomAnatomy ? "仅填写解剖位置，不填写姓名等身份信息。" : "无法确定的左右侧和体位请保留“不明”。"}</p>
      </div>
    </fieldset>}

    <div className="srp-images-heading"><h4 id={`${uid}-images`}>逐图核对</h4><span>{review.images.length} 张 · 模型候选信息</span></div>
    <div className="srp-image-scroll" role="region" tabIndex={0} aria-labelledby={`${uid}-images`}>
      {review.images.length ? <ol className="srp-images">{review.images.map((image, index) => <li key={`${image.id}-${index}`}>
        <div className="srp-image-title"><strong>影像 {String(index + 1).padStart(2, "0")}</strong><span>{image.needsConfirmation ? "待人工核实" : "仍需对照原图"}</span></div>
        <dl className="srp-model-summary">
          <div><dt>候选部位</dt><dd>{image.bodyPart || "部位不明"} · {image.anatomy || "具体部位不明"}</dd></div>
          <div><dt>侧别 / 体位</dt><dd>{image.laterality || "不明"} / {!image.projection || image.projection === UNKNOWN_PROJECTION ? "尚未确定，需核实" : image.projection}</dd></div>
          <div><dt>普通平片</dt><dd className={image.ordinaryRadiograph === true ? "" : "srp-unresolved"}>{image.ordinaryRadiograph === true ? "模型判断为是" : image.ordinaryRadiograph === false ? "模型判断为否" : "尚未确认"}</dd></div>
          <div><dt>可读性</dt><dd className={image.readable === true ? "" : "srp-unresolved"}>{image.readable === true ? "模型判断可读" : image.readable === false ? "模型判断不可读" : "尚未确认"}</dd></div>
        </dl>
        <p className="srp-image-reason">{image.reason || "未提供进一步说明，请人工对照原图。"}</p>
        {!rejected && <label className="srp-projection" htmlFor={`${uid}-projection-${index}`}>第 {index + 1} 张体位<select id={`${uid}-projection-${index}`} disabled={locked} value={projections[index]?.projection ?? UNKNOWN_PROJECTION} onChange={(event) => setProjections((previous) => previous.map((entry, position) => position === index ? { ...entry, projection: event.target.value } : entry))}>
          {projectionChoices.map((projection) => <option key={projection} value={projection}>{projection === UNKNOWN_PROJECTION ? "尚未确定，需核实" : projection}</option>)}
        </select></label>}
      </li>)}</ol> : <p className="srp-missing">未收到逐图核对记录，请返回重新提交图片。</p>}
    </div>

    {!rejected && <>
      <p className="srp-boundary"><Info size={14} aria-hidden="true"/><span>确认仅提供您核实的检查资料。系统仍会重新核对图像类别、可读性及部位一致性。</span></p>
      <p id={`${uid}-blocker`} className="srp-blocker" role="status" aria-live="polite">{submitted ? "确认资料已交给工作台，请等待重新核对。" : blocker || "请检查部位、左右侧及每张体位，再明确确认。"}</p>
    </>}
    {submitError && <p className="srp-submit-error" role="alert">{submitError}</p>}
    <div className="srp-actions">
      <button type="button" className="srp-dismiss" disabled={disabled} onClick={() => { if (!disabled) onDismiss(); }}>{rejected ? "返回修改资料" : "取消确认"}</button>
      {!rejected && <button type="button" className="srp-confirm" disabled={locked || Boolean(blocker)} aria-describedby={`${uid}-blocker`} onClick={confirm}>{submitted ? "确认已提交" : "确认资料并重新核对"}<ArrowRight size={15} aria-hidden="true"/></button>}
    </div>
  </section>;
}
