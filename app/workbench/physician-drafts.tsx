"use client";
import { Check, FilePenLine, Plus, X } from "lucide-react";
import { draftItems, DRAFT_LIMIT, STUDY, type Film, type Note, type Notes } from "./physician-draft-state";
import "./physician-drafts.css";

type EditorProps = {
  images: Film[];
  notes: Notes;
  target: string;
  onTarget: (id: string) => void;
  onEdit: (id: string, patch: Partial<Note>) => void;
  onDone: () => void;
  onConvert: () => void;
  pendingText: string;
  running: boolean;
};

export function PhysicianEditor({
  images,
  notes,
  target,
  onTarget,
  onEdit,
  onDone,
  pendingText,
  onConvert,
  running,
}: EditorProps) {
  const note = notes[target];
  const index = images.findIndex((item) => item.id === target);
  const film = images[index];
  const title = film ? "图 " + (index + 1) + " 草稿" : "综合稿";
  const text = note?.text ?? "";
  const over = text.length > DRAFT_LIMIT;
  const scopes = [
    ...images.map((image, i) => ({ id: image.id, label: "图 " + (i + 1) })),
    { id: STUDY, label: "综合稿" },
  ];
  return (
    <section className="studio-panel physician-editor" aria-label="医师草稿">
      <div className="studio-panel-heading editor-heading">
        <h2>医师草稿</h2>
        <button type="button" onClick={onDone}><Check size={17} aria-hidden />完成</button>
      </div>
      <div className="physician-tabs" role="group" aria-label="草稿范围">
        {scopes.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={target === id} onClick={() => onTarget(id)}>
            {label}
            {notes[id]?.text.trim() && <i aria-hidden data-changed={notes[id]?.changed} />}
          </button>
        ))}
      </div>
      <div className="physician-title">
        <label htmlFor="physician-note">{title}</label>
        <span>{film ? film.projection : "本次检查 · " + images.length + " 张影像"}</span>
      </div>
      <div className="physician-writing" key={target}>
        {running && <p role="status">本次已提交，修改将用于下次发送。</p>}
        {target === STUDY && pendingText.trim() && (
          <div className="physician-transfer">
            <h3>导入影像前的文字记录</h3>
            <button type="button" onClick={onConvert}>转为综合稿</button>
            <p>{pendingText}</p>
          </div>
        )}
        {note?.changed && (
          <div className="physician-hold">
            <p>影像已变更，核对后可随发。</p>
            <button type="button" onClick={() => onEdit(target, { changed: false, excluded: false })}>
              继续使用
            </button>
          </div>
        )}
        <textarea
          id="physician-note"
          value={text}
          rows={3}
          onChange={(e) => onEdit(target, { text: e.target.value })}
          aria-invalid={over}
          aria-describedby="physician-length"
          placeholder={film ? "记录这张影像的所见和需要复核的位置…" : "结合本次检查的各张影像，写下综合判断…"}
        />
      </div>
      <div className="physician-options">
        <label>
          <input
            type="checkbox"
            disabled={note?.changed}
            checked={!note?.excluded && !note?.changed}
            onChange={(e) => onEdit(target, { excluded: !e.target.checked })}
          />
          随影像发送
        </label>
        <span className="physician-local">仅本次会话保留</span>
        <span id="physician-length" role={over ? "status" : undefined} data-over={over}>
          {over ? "超出 " + (text.length - DRAFT_LIMIT) + " 字" : text.length + " / " + DRAFT_LIMIT}
        </span>
      </div>
    </section>
  );
}

function Attachment({ label, off, changed, onOpen, onToggle }: {
  label: string;
  off: boolean;
  changed?: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  return (
    <span data-off={off || !!changed} data-changed={changed}>
      <button type="button" onClick={onOpen}>
        {label}{changed ? " · 待核对" : off ? " · 不随发" : ""}
      </button>
      {!changed && (
        <button type="button" aria-label={(off ? "附上" : "取消随发") + label} onClick={onToggle}>
          {off ? <Plus size={15} aria-hidden /> : <X size={15} aria-hidden />}
        </button>
      )}
    </span>
  );
}

type AttachProps = {
  images: Film[];
  notes: Notes;
  regionId?: string;
  history: boolean;
  omitHistory: boolean;
  onHistory: (off: boolean) => void;
  onEditHistory: () => void;
  textPending: boolean;
  onEdit: EditorProps["onEdit"];
  onOpen: (id: string) => void;
};
export function DraftAttachments({
  images,
  notes,
  regionId,
  history,
  omitHistory,
  onHistory,
  onEditHistory,
  textPending,
  onEdit,
  onOpen,
}: AttachProps) {
  if (!images.length) return null;
  const items = draftItems(notes, images, regionId);
  return (
    <div className="physician-attachments" role="group" aria-label="本次随发资料">
      <span>影像 {images.length} 张</span>
      {history && (
        <Attachment label="病史" off={omitHistory} onOpen={onEditHistory} onToggle={() => onHistory(!omitHistory)} />
      )}
      {items.map(({ note, label, id }) => (
        <Attachment
          key={id}
          label={label}
          off={!!note.excluded}
          changed={note.changed}
          onOpen={() => onOpen(id)}
          onToggle={() => onEdit(id, { excluded: !note.excluded })}
        />
      ))}
      {textPending && (
        <span data-off="true">
          <button type="button" onClick={() => onOpen(STUDY)}>
            <FilePenLine size={14} />
            文字待转入
          </button>
        </span>
      )}
    </div>
  );
}
