import type { PhysicianDraft } from "@/lib/contracts";
import type { RadiographChange } from "@/components/radiograph-uploader";

export const STUDY = "study";
export const DRAFT_LIMIT = 4000;
export type Note = { text: string; excluded?: boolean; changed?: boolean };
export type Notes = Record<string, Note | undefined>;
export type Film = { id: string; projection: string };
export type DraftState = {
  notes: Notes;
  undo?: { id: string; original?: Note; study?: Note; pausedStudy?: Note };
};

export function editNote(state: DraftState, id: string, patch: Partial<Note>): DraftState {
  const note = { ...state.notes[id], ...patch, text: patch.text ?? state.notes[id]?.text ?? "" };
  if (patch.text !== undefined) note.changed = false;
  return { ...state, notes: { ...state.notes, [id]: note } };
}

function pause(note?: Note) {
  return note?.text.trim() ? { ...note, changed: true } : note;
}

// A view's number can change on deletion. Its note follows the ID, never the array index.
export function reviseFilms(
  state: DraftState,
  before: Film[],
  after: Film[],
  change?: RadiographChange,
  all = false,
): DraftState {
  if (!after.length) return { notes: {} };
  const notes: Notes = { [STUDY]: pause(state.notes[STUDY]) };
  for (const film of after) {
    const previous = before.find((item) => item.id === film.id);
    const note = state.notes[film.id];
    if (change?.kind === "redact" && film.id === change.newId && change.oldId) {
      notes[film.id] = pause(state.notes[change.oldId]);
    } else if (change?.kind === "undo" && state.undo?.id === film.id) {
      notes[film.id] = state.undo.original;
    } else if (previous) {
      notes[film.id] = all || previous.projection !== film.projection ? pause(note) : note;
    }
  }
  if (change?.kind === "undo" && state.undo) {
    // Preserve any text or choice the doctor has edited since deleting the film.
    if (state.notes[STUDY] === state.undo.pausedStudy) notes[STUDY] = state.undo.study;
  } else if ((change?.kind === "remove" || change?.kind === "replace") && change.oldId) {
    return {
      notes,
      undo: {
        id: change.oldId,
        original: state.notes[change.oldId],
        study: state.notes[STUDY],
        pausedStudy: notes[STUDY],
      },
    };
  }
  return { notes };
}

export function draftItems(notes: Notes, films: Film[], regionId?: string) {
  return [
    ...films.map((film, index) => ({ id: film.id, label: "图 " + (index + 1) + " 草稿" })),
    { id: STUDY, label: "综合稿" },
  ].flatMap((item) => {
    const note = notes[item.id];
    if (!note?.text.trim() || (regionId && item.id !== STUDY && item.id !== regionId)) return [];
    return [{ ...item, note }];
  });
}

export function snapshotDrafts(notes: Notes, films: Film[], regionId?: string): PhysicianDraft[] | undefined {
  const items = draftItems(notes, films, regionId)
    .filter(({ note }) => !note.excluded && !note.changed)
    .map(({ id, note }) => (id === STUDY ? { text: note.text } : { imageId: id, text: note.text }));
  return items.length ? items : undefined;
}

export function sameDrafts(a?: PhysicianDraft[], b?: PhysicianDraft[]) {
  return (
    a?.length === b?.length && (!a || a.every((v, i) => v.imageId === b?.[i].imageId && v.text === b?.[i].text))
  );
}
