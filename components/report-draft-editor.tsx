"use client";
import { DRAFT_LABELS, type DraftSections } from '@/lib/report-draft';
import './report-draft-editor.css';

type Props = {
  value: DraftSections;
  onChange: (value: DraftSections) => void;
  editing: boolean;
  exporting: boolean;
};

export default function ReportDraftEditor({ value, onChange, editing, exporting }: Props) {
  return <>
    {(Object.keys(DRAFT_LABELS) as (keyof DraftSections)[]).map(key => <section key={key}>
      <h3>{editing ? <label htmlFor={`draft-${key}`}>{DRAFT_LABELS[key]}</label> : DRAFT_LABELS[key]}</h3>
      {editing ? <textarea id={`draft-${key}`} value={value[key]} rows={key === 'findings' ? 6 : 3}
        maxLength={12000} disabled={exporting} placeholder="按实际所见填写"
        onChange={event => onChange({ ...value, [key]: event.target.value })}/>
        : <p>{value[key] || '待填写'}</p>}
    </section>)}
  </>;
}
