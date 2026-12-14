"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Blend, Check, ChevronDown, FilePlus2, FileText, RefreshCw,
  LocateFixed, Plus, Scan, X,
} from "lucide-react";
import type { PhysicianDraft } from "@/lib/contracts";
import type { ImageRegion } from "@/lib/region-selection";
import "./reading-chat.css";

export type ReadingMessage = {
  role: "user" | "assistant";
  content: string;
  region?: ImageRegion;
  imageIndex?: number;
  model?: string;
  usesImage?: boolean;
  review?: { initial: string; review: string };
  added?: boolean;
  edited?: boolean;
  textOnly?: boolean;
  archived?: boolean;
  analysisSummary?: boolean;
  caseSubmission?: boolean;
  question?: string;
  unanswered?: boolean;
  physicianDrafts?: PhysicianDraft[];
  historyOmitted?: boolean;
  attached?: {label: string; text: string}[];
};

type Props = {
  messages: ReadingMessage[];
  region: ImageRegion | null;
  imageIndex: number;
  input: string;
  initialQuestion: boolean;
  onReanalyze?: () => void;
  onEditHistory: () => void;
  onInput: (s: string) => void;
  onSend: () => void;
  onSelectRegion: () => void;
  attachments: ReactNode;
  uploadHint: "局部分析" | "上传影像" | null;
  onExample: () => void;
  onClearRegion: () => void;
  onLocate: (region: ImageRegion) => void;
  onAdd: (index: number) => void;
  onDetails: () => void;
  onAttach?: () => void;
  busy: boolean;
  hasImages: boolean;
  atCapacity: boolean;
  connection: ReactNode;
  submissionBlocked: boolean;
  children?: ReactNode;
};

function regionLabel(region: ImageRegion, imageIndex?: number) {
  const number = region.id >= 1 && region.id <= 20 ? String.fromCodePoint(0x245f + region.id) : `#${region.id}`;
  return `${number} ${imageIndex ? `图 ${imageIndex} · ` : ""}圈选区域`;
}

function Question({ message, onLocate, onEditHistory, busy }: {
  message: ReadingMessage; onLocate: Props["onLocate"]; onEditHistory: Props["onEditHistory"]; busy: boolean;
}) {
  const { region, imageIndex, content } = message;
  const submissionLabel = message.textOnly ? "已发送医师所见" : "已发送病例资料";
  return (
    <div className="reading-chat-question" role="group" aria-label={message.caseSubmission ? submissionLabel : "已发送提问"}>
      {region && (
        <button type="button" className="reading-chat-preview" onClick={() => onLocate(region)}
          aria-label={`定位${regionLabel(region, imageIndex)}`} title="在原片中定位">
          {/* eslint-disable-next-line @next/next/no-img-element -- Locally cropped data URL, no image proxy. */}
          <img src={region.thumbnail} alt="" />
          <span>{region.id}</span>
        </button>
      )}
      <div>
        {message.caseSubmission && <small>{submissionLabel}</small>}
        {region && <small>{imageIndex && `图 ${imageIndex} · `}圈选区域</small>}
        <p>{content}</p>
        {message.question && <div className="reading-first-question"><small>本次问题</small><p>{message.question}</p></div>}
        {!!message.attached?.length && <details className="physician-sent">
          <summary>已附医师草稿 · {message.attached.length} 份</summary>
          {message.attached.map(item=><div key={item.label}><strong>{item.label}</strong><p>{item.text}</p></div>)}
        </details>}
        {message.caseSubmission && !message.textOnly && <button type="button" onClick={onEditHistory} disabled={busy} className="reading-edit-history">编辑病史</button>}
      </div>
    </div>
  );
}

function Answer({ message, onLocate, onAdd, onDetails, busy }: {
  busy: boolean;
  message: ReadingMessage;
  onLocate: Props["onLocate"];
  onAdd: () => void;
  onDetails: Props["onDetails"];
}) {
  const { region, imageIndex, review, added, analysisSummary, model, usesImage } = message;
  return (
    <article className="reading-chat-answer" aria-label="阅片助手回复">
      <div className="reading-chat-heading">
        <Scan size="1.3em" aria-hidden />
        {region ? (
          <button type="button" onClick={() => onLocate(region)} title="在原片中定位"
            aria-label={`定位${regionLabel(region, imageIndex)}`}>
            {regionLabel(region, imageIndex)}<LocateFixed size="1.2em" aria-hidden />
          </button>
        ) : analysisSummary ? (message.textOnly ? "医师所见整理" : "全片分析") : "阅片助手"}
      </div>
      <p>{message.content}</p>
      {review && (
        <details className="reading-chat-review" open>
          <summary><Blend size="1.25em" aria-hidden />两轮复核<ChevronDown size="1.15em" aria-hidden /></summary>
          <dl>
            <div><dt>初读</dt><dd>{review.initial}</dd></div>
            <div><dt>复核</dt><dd>{review.review}</dd></div>
          </dl>
        </details>
      )}
      {(usesImage === false || (model && !review)) && (
        <p className="reading-chat-note">{[model, usesImage === false && "本次回复仅依据文字资料"].filter(Boolean).join(" · ")}</p>
      )}
      {message.archived ? (
        <p className="reading-chat-note">历史回复 · 仅供查看</p>
      ) : analysisSummary ? (
        <button type="button" className="reading-chat-add" onClick={onDetails}>
          <FileText size="1.2em" aria-hidden />查看完整分析
        </button>
      ) : (
        <button type="button" className="reading-chat-add" onClick={onAdd} disabled={busy || added}>
          {added ? <Check size="1.2em" aria-hidden /> : <FilePlus2 size="1.2em" aria-hidden />}
          {added ? (message.edited ? "已加入，内容已编辑" : "已加入报告草稿") : "加入报告草稿"}
        </button>
      )}
    </article>
  );
}

export function ReadingChat({
  messages, region, imageIndex, input, initialQuestion, onReanalyze, onEditHistory, onInput, onSend, onSelectRegion, attachments, uploadHint,
  onExample, onClearRegion, onLocate, onAdd, onDetails, onAttach, busy, hasImages, atCapacity, connection, submissionBlocked, children,
}: Props) {
  const feed = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const limit = 2000;
  const canSend = !busy && !submissionBlocked && input.length <= limit && (initialQuestion || Boolean(input.trim()));
  const sendLabel = initialQuestion ? "分析全片" : "发送";
  const needsImage = !hasImages && Boolean(uploadHint);

  useLayoutEffect(() => {
    const field = editor.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [input, region, initialQuestion]);

  useLayoutEffect(() => {
    const list = feed.current;
    if (!list) return;
    // Keep the beginning of a long reply visible without moving the film or the page.
    const latest = list.querySelector(".reading-chat-answer:last-child");
    const offset = latest ? Math.max(0, latest.getBoundingClientRect().height - list.clientHeight + 32) : 0;
    list.scrollTop = list.scrollHeight - list.clientHeight - offset;
  }, [messages.length, busy, uploadHint, hasImages]);

  return (
    <section className="reading-chat" aria-label="阅片对话">
      <div ref={feed} className="reading-chat-feed" role="log" aria-label="阅片对话记录" tabIndex={0}>
        {!messages.length && !busy && !needsImage && !connection && (
          <div className="reading-chat-empty">
            <Scan size={34} strokeWidth={1.5} aria-hidden />
            <strong>{region ? "想了解这个区域的什么？" : hasImages ? "从这组影像开始" : "导入影像，开始阅片"}</strong>
            <p>{region ? "输入问题，助手会结合原片和圈选区域回答。" : hasImages ? "可输入希望重点查看的问题，也可直接分析全片。" : "上传一张 X 光片，或载入公开教学示例。"}</p>
          </div>
        )}
        {messages.map((message, index) => message.role === "user"
          ? <Question key={index} message={message} onLocate={onLocate} onEditHistory={onEditHistory} busy={busy} />
          : <Answer key={index} busy={busy} message={message} onLocate={onLocate} onAdd={() => onAdd(index)} onDetails={onDetails} />)}
        {children}
        {!busy && needsImage && <div className="reading-chat-guide">
          <strong>请先上传影像</strong>
          <p role="status">{uploadHint === "局部分析" ? "载入影像后，点击“局部分析”，在原片上圈选要提问的区域。" : "上传影像，或从公开教学示例开始。"}</p>
          <div className="reading-guide-actions">
            <button type="button" onClick={onAttach}>上传影像</button>
            <button type="button" onClick={onExample}>选择教学示例</button>
          </div>
        </div>}
      </div>
      <div className="reading-chat-bottom">
        {connection}
        <div className="reading-chat-tools" role="group" aria-label="阅片操作">
          <button type="button" onClick={onSelectRegion} disabled={busy} title="在原片上圈选区域并提问"><LocateFixed size="1.3em" aria-hidden />局部分析</button>
          {onReanalyze && <button type="button" onClick={onReanalyze} disabled={busy || submissionBlocked}><RefreshCw size="1.1em" aria-hidden />重新分析</button>}
          {input.length >= limit * .9 && <LengthHint value={input} limit={limit}/>}
        </div>
        {attachments}
        <form className="reading-chat-form" onSubmit={(event) => { event.preventDefault(); if (canSend) onSend(); }}>
          {region && (
            <div className="reading-chat-chip">
              {regionLabel(region, imageIndex)}
              <button type="button" aria-label="移除圈选区域" onClick={onClearRegion} disabled={busy}><X size="1em" aria-hidden /></button>
            </div>
          )}
          <div className="reading-chat-compose">
            {onAttach && <button type="button" title={atCapacity ? "已达 4 张上限，删除一张后可继续添加" : "导入影像"} aria-label="添加影像" disabled={busy || atCapacity} onClick={onAttach}><Plus size="1.3em" aria-hidden /></button>}
            <textarea ref={editor} aria-label={region ? "输入圈选问题" : initialQuestion ? "输入问题" : "输入追问内容"} rows={1} value={input} aria-invalid={input.length > limit}
              disabled={busy} onChange={(event) => onInput(event.target.value)}
              placeholder={region ? "询问圈选区域…" : initialQuestion ? "输入问题（可选）" : hasImages ? "追问本次影像分析…" : "继续询问这份文字记录…"}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (canSend) onSend();
              }} />
            <button type="submit" aria-label={sendLabel} title={sendLabel} disabled={!canSend}>{sendLabel}</button>
          </div>
        </form>
      </div>
    </section>
  );
}

export function LengthHint({ value, limit }: { value: string; limit: number }) {
  if (value.length < limit * .9) return null;
  const extra = value.length - limit;
  return <small className="reading-length" role="status" data-over={extra > 0}>
    {extra > 0 ? `超出 ${extra} 字，精简后发送` : `${value.length} / ${limit} 字`}
  </small>;
}
