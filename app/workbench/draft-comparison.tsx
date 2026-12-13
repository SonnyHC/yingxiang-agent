import type { DraftComparison, PhysicianDraft } from "@/lib/contracts";
import { draftRows } from "./report-version";

type Props = {
  drafts?: PhysicianDraft[];
  comparisons?: DraftComparison[];
  images: { id: string }[];
};

export function DraftComparisonPanel({ drafts, comparisons, images }: Props) {
  const rows = draftRows(images, drafts, comparisons);
  if (!rows.length) return null;
  return <section className="draft-comparison" aria-label="医师原稿与 AI 初稿对照">
    <h4>医师原稿与 AI 初稿对照</h4>
    {rows.map(({ label, groups, note }) => {
      const heading = <><strong>{label}</strong>{note && <span>{note}</span>}</>;
      if (!groups.length) return <div key={label}>{heading}</div>;
      return <details key={label} open={!note}>
        <summary>{heading}</summary>
        <dl>
          {groups.map(group => <div key={group.label}>
            <dt>{group.label}</dt>
            <dd><ul>{group.items.map((item, i) => <li key={i}>{item}</li>)}</ul></dd>
          </div>)}
        </dl>
      </details>;
    })}
  </section>;
}
