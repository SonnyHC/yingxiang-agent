"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  ArrowUp, Blend, Check, ChevronDown, FilePlus2, FileText, GraduationCap,
  LocateFixed, Plus, Scan, X,
} from "lucide-react";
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
  analysisSummary?: boolean;
  caseSubmission?: boolean;
  unanswered?: boolean;
};
export type ReadingAction = "局部分析" | "教学引导";

type Props = {
  messages: ReadingMessage[];
  region: ImageRegion | null;
  imageIndex: number;
  input: string;
  composingHistory: boolean;
  historySent: boolean;
  onEditHistory: () => void;
  onInput: (s: string) => void;
  onSend: () => void;
  onAction: (action: ReadingAction) => void;
  teaching: boolean;
  actionHint: ReadingAction | "上传影像" | null;
  onTeachingQuestion: (question: string) => void;
  onExample: () => void;
  onClearRegion: () => void;
  onLocate: (region: ImageRegion) => void;
  onAdd: (index: number) => void;
  onDetails: () => void;
  onAttach?: () => void;
  busy: boolean;
  hasImages: boolean;
  children?: ReactNode;
  footer?: ReactNode;
};

function regionLabel(region: ImageRegion, imageIndex?: number) {
  const number = region.id >= 1 && region.id <= 20 ? String.fromCodePoint(0x245f + region.id) : `#${region.id}`;
  return `${number} ${imageIndex ? `图 ${imageIndex} · ` : ""}圈选区域`;
}

function Question({ message, onLocate, onEditHistory, busy }: {
  message: ReadingMessage; onLocate: Props["onLocate"]; onEditHistory: Props["onEditHistory"]; busy: boolean;
}) {
  const { region, imageIndex, content } = message;
  return (
    <div className="reading-chat-question" role="group" aria-label={message.caseSubmission ? "已发送病例资料" : "已发送提问"}>
      {region && (
        <button type="button" className="reading-chat-preview" onClick={() => onLocate(region)}
          aria-label={`定位${regionLabel(region, imageIndex)}`} title="在原片中定位">
          {/* eslint-disable-next-line @next/next/no-img-element -- Locally cropped data URL, no image proxy. */}
          <img src={region.thumbnail} alt="" />
          <span>{region.id}</span>
        </button>
      )}
      <div>
        {message.caseSubmission && <small>已发送病例资料</small>}
        {region && <small>{imageIndex && `图 ${imageIndex} · `}圈选区域</small>}
        <p>{content}</p>
        {message.caseSubmission && <button type="button" onClick={onEditHistory} disabled={busy} className="reading-edit-history">编辑病史</button>}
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
        ) : analysisSummary ? "全片分析" : "阅片助手"}
      </div>
      <p>{message.content}</p>
      {review && (
        <details className="reading-chat-review" open>
          <summary><Blend size="1.25em" aria-hidden />双模型复核<ChevronDown size="1.15em" aria-hidden /></summary>
          <dl>
            <div><dt>初读</dt><dd>{review.initial}</dd></div>
            <div><dt>复核</dt><dd>{review.review}</dd></div>
          </dl>
        </details>
      )}
      {(usesImage === false || (model && !review)) && (
        <p className="reading-chat-note">{[model, usesImage === false && "本次回复仅依据文字资料"].filter(Boolean).join(" · ")}</p>
      )}
      {analysisSummary ? (
        <button type="button" className="reading-chat-add" onClick={onDetails}>
          <FileText size="1.2em" aria-hidden />查看完整分析
        </button>
      ) : (
        <button type="button" className="reading-chat-add" onClick={onAdd} disabled={busy || added}>
          {added ? <Check size="1.2em" aria-hidden /> : <FilePlus2 size="1.2em" aria-hidden />}
          {added ? "已加入报告草稿" : "加入报告草稿"}
        </button>
      )}
    </article>
  );
}

export function ReadingChat({
  messages, region, imageIndex, input, composingHistory, historySent, onEditHistory, onInput, onSend, onAction, teaching, actionHint,
  onTeachingQuestion, onExample, onClearRegion, onLocate, onAdd, onDetails, onAttach, busy, hasImages, children, footer,
}: Props) {
  const feed = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const canSend = !busy && ((composingHistory && !historySent) || !hasImages || Boolean(input.trim()));
  const sendLabel = composingHistory ? "发送并分析全片" : "发送提问";
  const showLesson = teaching && (actionHint === "教学引导" || !messages.length);
  const needsImage = !hasImages && (showLesson || Boolean(actionHint));

  useLayoutEffect(() => {
    const field = editor.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [input]);

  useLayoutEffect(() => {
    const list = feed.current;
    if (!list) return;
    // Keep the beginning of a long reply visible without moving the film or the page.
    const latest = list.querySelector(".reading-chat-answer:last-child");
    const offset = latest ? Math.max(0, latest.getBoundingClientRect().height - list.clientHeight + 32) : 0;
    list.scrollTop = list.scrollHeight - list.clientHeight - offset;
  }, [messages.length, busy, actionHint, teaching, hasImages]);

  return (
    <section className="reading-chat" aria-label="阅片对话">
      <div ref={feed} className="reading-chat-feed" role="log" aria-label="阅片对话记录" tabIndex={0}>
        {!messages.length && !busy && !showLesson && !needsImage && (
          <div className="reading-chat-empty">
            <Scan size={34} strokeWidth={1.5} aria-hidden />
            <strong>{region ? "想了解这个区域的什么？" : hasImages ? "从这组影像开始" : "导入影像，开始阅片"}</strong>
            <p>{region ? "输入问题，助手会结合原片和圈选区域回答。" : hasImages ? "点击发送或按 Enter 开始全片分析，病史可选填。" : "上传一张 X 光片，或载入公开教学示例。"}</p>
          </div>
        )}
        {messages.map((message, index) => message.role === "user"
          ? <Question key={index} message={message} onLocate={onLocate} onEditHistory={onEditHistory} busy={busy} />
          : <Answer key={index} busy={busy} message={message} onLocate={onLocate} onAdd={() => onAdd(index)} onDetails={onDetails} />)}
        {children}
        {!busy && (needsImage || showLesson) && <div className="reading-chat-guide">
          <strong>{needsImage ? "请先上传影像" : "从哪一步开始练习？"}</strong>
          <p role="status">{needsImage
            ? actionHint && actionHint !== "上传影像" ? `${actionHint}需要一张 X 光片。` : "上传影像，或从公开教学示例开始。"
            : input.trim() ? "发送下方的问题，继续教学练习。" : "选择一个问题，或在下方写出你的初步所见。"}</p>
          <div className="reading-guide-actions">
            {needsImage ? <>
              <button type="button" onClick={onAttach}>上传影像</button>
              <button type="button" onClick={onExample}>选择教学示例</button>
            </> : !input.trim() && <>
              <button type="button" onClick={() => onTeachingQuestion("请带我判断这张片的投照体位。先给我一个观察提示，等我回答后再讲解。")}>如何判断体位？</button>
              <button type="button" onClick={() => onTeachingQuestion(region
                ? "请带我描述圈选区域。先问我一个关于位置或形态的问题，等我回答后再点评。"
                : "请带我按顺序观察这组影像。先给我一个观察任务，等我描述所见后再点评。")}>{region ? "如何描述圈选处？" : "先观察哪里？"}</button>
            </>}
          </div>
        </div>}
      </div>
      <div className="reading-chat-bottom">
        {footer}
        <div className="reading-chat-tools" role="group" aria-label="阅片操作">
          <button type="button" onClick={() => onAction("局部分析")} disabled={busy}><LocateFixed size="1.3em" aria-hidden />局部分析</button>
          <button type="button" onClick={() => onAction("教学引导")} aria-pressed={teaching} disabled={busy}><GraduationCap size="1.4em" aria-hidden />教学引导</button>
        </div>
        <form className="reading-chat-form" onSubmit={(event) => { event.preventDefault(); if (canSend) onSend(); }}>
          {region && (
            <div className="reading-chat-chip">
              {regionLabel(region, imageIndex)}
              <button type="button" aria-label="移除圈选区域" onClick={onClearRegion} disabled={busy}><X size="1em" aria-hidden /></button>
            </div>
          )}
          <div className="reading-chat-compose">
            {onAttach && <button type="button" title="导入影像" aria-label="添加影像" disabled={busy} onClick={onAttach}><Plus size="1.3em" aria-hidden /></button>}
            <textarea ref={editor} aria-label={composingHistory ? "患者情况、病史与主诉" : "输入追问内容"} rows={1} value={input} maxLength={composingHistory ? 3000 : 2000}
              disabled={busy} onChange={(event) => onInput(event.target.value)}
              placeholder={composingHistory ? (historySent ? "可填写更新后的病史…" : "请医生补充患者情况、病史、主诉等信息。") : teaching ? "想了解哪一步阅片思路？" : region ? "想了解圈选区域的什么？" : "追问本次影像分析…"}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                if (canSend) onSend();
              }} />
            <button type="submit" aria-label={sendLabel} title={sendLabel} disabled={!canSend}><ArrowUp size="1.35em" aria-hidden /></button>
          </div>
        </form>
      </div>
    </section>
  );
}
