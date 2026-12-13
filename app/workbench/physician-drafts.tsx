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
  const film = images.find((item) => item.id === target);
  const index = images.findIndex((item) => item.id === target);
  const title = film ? "图 " + (index + 1) + " 草稿" : "综合稿";
  const text = note?.text ?? "";
  return (
    <section className="studio-panel physician-editor" aria-label="医师草稿">
      <div className="studio-panel-heading">
        <div>
          <h2>医师草稿</h2>
          <p>{running ? "本次已提交，修改将用于下次发送。" : "仅保留在本次会话，供 AI 初读后对照。"}</p>
        </div>
        <button type="button" onClick={onDone}>
          <Check size={16} />
          完成
        </button>
      </div>
      <div className="studio-panel-content">
        <div className="physician-tabs" role="group" aria-label="草稿范围">
          {[
            ...images.map((image, i) => ({ id: image.id, label: "图 " + (i + 1) })),
            { id: STUDY, label: "综合稿" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={target === item.id}
              onClick={() => onTarget(item.id)}
            >
              {item.label}
              {notes[item.id]?.text.trim() && <i aria-hidden />}
            </button>
          ))}
        </div>
        {target === STUDY && pendingText.trim() && (
          <div className="physician-transfer">
            <h3>导入影像前的文字记录</h3>
            <p>{pendingText}</p>
            <button type="button" onClick={onConvert}>
              转为综合稿
            </button>
          </div>
        )}
        <div className="physician-title">
          <label htmlFor="physician-note">{title}</label>
          <span>{film ? film.projection : "本次检查 · " + images.length + " 张影像"}</span>
        </div>
        {note?.changed && (
          <p className="physician-hold">
            影像已变更，此稿暂不随发。请核对后修改或
            <button type="button" onClick={() => onEdit(target, { changed: false, excluded: false })}>
              继续使用
            </button>
          </p>
        )}
        <textarea
          id="physician-note"
          rows={8}
          value={text}
          onChange={(e) => onEdit(target, { text: e.target.value })}
          aria-invalid={text.length > DRAFT_LIMIT}
          placeholder={film ? "记录这张影像的所见和需要复核的位置…" : "结合本次检查的各张影像，写下综合判断…"}
        />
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
          <span role="status" data-over={text.length > DRAFT_LIMIT}>
            {text.length > DRAFT_LIMIT
              ? "超出 " + (text.length - DRAFT_LIMIT) + " 字"
              : text.length + " / " + DRAFT_LIMIT}
          </span>
        </div>
      </div>
    </section>
  );
}

type AttachProps = {
  images: Film[];
  notes: Notes;
  regionId?: string;
  history: boolean;
  omitHistory: boolean;
  onHistory: (off: boolean) => void;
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
  textPending,
  onEdit,
  onOpen,
}: AttachProps) {
  if (!images.length) return null;
  const items = draftItems(notes, images, regionId);
  return (
    <div className="physician-attachments" role="group" aria-label="本次随发资料">
      <span>影像 {images.length} 张</span>
      {items.map(({ note, label, id }) => (
        <span key={id} data-off={Boolean(note.changed || note.excluded)}>
          <button type="button" onClick={() => onOpen(id)}>
            {label}
            {note.changed ? " · 影像已变更" : note.excluded ? " · 未附" : ""}
          </button>
          {!note.changed && (
            <button
              type="button"
              aria-label={(note.excluded ? "附上" : "取消随发") + label}
              onClick={() => onEdit(id, { excluded: !note.excluded })}
            >
              {note.excluded ? <Plus size={14} /> : <X size={14} />}
            </button>
          )}
        </span>
      ))}
      {textPending && (
        <span data-off="true">
          <button type="button" onClick={() => onOpen(STUDY)}>
            <FilePenLine size={14} />
            文字待转入
          </button>
        </span>
      )}
      {history && (
        <span data-off={omitHistory}>
          <button
            type="button"
            onClick={() => onHistory(!omitHistory)}
            aria-label={omitHistory ? "附上病史" : "取消随发病史"}
          >
            {omitHistory ? "病史 · 未附" : "病史"}
            {omitHistory ? <Plus size={14} /> : <X size={14} />}
          </button>
        </span>
      )}
    </div>
  );
}
