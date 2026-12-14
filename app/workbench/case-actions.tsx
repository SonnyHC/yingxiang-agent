"use client";

import { ClipboardList, SquarePen } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import "./case-actions.css";

type ActionProps = {
  onDetails: () => void;
  onDraft: () => void;
  hasImages: boolean;
  onImport: () => void;
  disabled: boolean;
};

export function CaseActions({ onDetails, onDraft, hasImages, onImport, disabled }: ActionProps) {
  const hintId = useId();
  const locked = !hasImages || disabled;
  const describedBy = hasImages ? undefined : hintId;
  return (
    <div className="case-actions">
      <div className="case-shortcuts">
        <button type="button" onClick={onDetails} disabled={locked} aria-describedby={describedBy}>
          <ClipboardList size={20} aria-hidden />病例资料
        </button>
        <button type="button" onClick={onDraft} disabled={locked} aria-describedby={describedBy} className="case-write">
          <SquarePen size={19} aria-hidden />写草稿
        </button>
      </div>
      {!hasImages && (
        <div className="case-import-hint">
          <p id={hintId}>请先导入影像</p>
          <button type="button" className="case-import" onClick={onImport} disabled={disabled} aria-describedby={hintId}>导入影像</button>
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
