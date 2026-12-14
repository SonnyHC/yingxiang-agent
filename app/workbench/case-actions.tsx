"use client";

import { ClipboardList, SquarePen, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "./case-actions.css";

type ActionProps = {
  onDetails: () => void;
  onDraft: () => void;
  needsImage: boolean;
  onImport: () => void;
  disabled: boolean;
  onDismiss: () => void;
};

export function CaseActions({ onDetails, onDraft, needsImage, onImport, disabled, onDismiss }: ActionProps) {
  const draft = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    onDismiss();
    draft.current?.focus({ preventScroll: true });
  };
  return (
    <div className="case-actions" onKeyDown={(event) => {
      if (needsImage && event.key === "Escape") dismiss();
    }}>
      <div className="case-shortcuts">
        <button type="button" onClick={onDetails} disabled={disabled}>
          <ClipboardList size={20} aria-hidden />病例资料
        </button>
        <button ref={draft} type="button" onClick={onDraft} disabled={disabled} className="case-write">
          <SquarePen size={19} aria-hidden />写草稿
        </button>
      </div>
      {needsImage && (
        <div className="case-import-hint">
          <p role="status">请先导入影像，再为对应影像写草稿。</p>
          <button type="button" className="case-import" onClick={onImport} disabled={disabled}>导入影像</button>
          <button type="button" aria-label="关闭导入提示" onClick={dismiss}><X size={16} aria-hidden /></button>
        </div>
      )}
    </div>
  );
}

const MIN = 38, MAX = 58, INITIAL = 46;
const clamp = (value: number) => Math.min(MAX, Math.max(MIN, Math.round(value)));

export function FilmDivider() {
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef({ start: 0, height: 0, share: INITIAL });
  const [share, setShare] = useState(INITIAL);

  useEffect(() => {
    const workspace = divider.current?.parentElement;
    if (!workspace) return;
    workspace.style.setProperty("--film-share", share + "%");
    return () => { workspace.style.removeProperty("--film-share"); };
  }, [share]);

  // Mobile Safari can leave the layout viewport at full height behind the keyboard.
  useEffect(() => {
    const viewport = window.visualViewport;
    const workbench = divider.current?.closest<HTMLElement>(".studio-workbench");
    if (!viewport || !workbench) return;
    function clear() {
      workbench?.style.removeProperty("--draft-visible-height");
      workbench?.style.removeProperty("--draft-visible-top");
      workbench?.removeAttribute("data-draft-keyboard");
    }
    const resize = () => {
      if (viewport.scale !== 1 || window.innerHeight - viewport.height < 100) return clear();
      workbench.style.setProperty("--draft-visible-height", viewport.height + "px");
      workbench.style.setProperty("--draft-visible-top", viewport.offsetTop + "px");
      workbench.setAttribute("data-draft-keyboard", "");
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      clear();
    };
  }, []);

  return (
    <div
      ref={divider}
      className="film-divider"
      role="separator"
      aria-label="调整影像和草稿区域高度"
      aria-orientation="horizontal"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={share}
      aria-valuetext={"影像区域占 " + share + "%"}
      tabIndex={0}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        const height = event.currentTarget.parentElement?.clientHeight;
        if (!height) return;
        drag.current = { start: event.clientY, height, share };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const start = drag.current;
        setShare(clamp(start.share + ((event.clientY - start.start) / start.height) * 100));
      }}
      onKeyDown={(event) => {
        switch (event.key) {
          case "ArrowUp": setShare(clamp(share - 2)); break;
          case "ArrowDown": setShare(clamp(share + 2)); break;
          case "Home": setShare(MIN); break;
          case "End": setShare(MAX); break;
          default: return;
        }
        event.preventDefault();
      }}
    />
  );
}
