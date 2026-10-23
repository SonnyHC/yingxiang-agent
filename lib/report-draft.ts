export type DraftSections = { findings: string; impression: string; limitations: string };
export const EMPTY_DRAFT: DraftSections = { findings: '', impression: '', limitations: '' };
export const DRAFT_LABELS: Record<keyof DraftSections, string> = {
  findings: '影像所见', impression: '诊断意见 / 提示', limitations: '局限与待核实',
};

/** Split only explicit headings. Unlabelled text stays intact; no diagnosis is inferred. */
export function splitDraft(source: string): DraftSections {
  source = source.trim().replace(/^(?:【AI 辅助草稿｜待医师复核】\s*)+/, '');
  const result = { ...EMPTY_DRAFT };
  const headings = /【(影像所见|所见|诊断意见 \/ 提示|诊断意见|提示|印象|必要局限|局限与待核实|局限|部位核对局限)】/g;
  let key: keyof DraftSections = 'findings';
  let start = 0;
  const append = (text: string) => { if (text.trim()) result[key] += (result[key] ? '\n\n' : '') + text.trim(); };
  for (const match of source.matchAll(headings)) {
    append(source.slice(start, match.index));
    key = ['影像所见', '所见'].includes(match[1]) ? 'findings'
      : ['诊断意见 / 提示', '诊断意见', '提示', '印象'].includes(match[1]) ? 'impression' : 'limitations';
    start = match.index! + match[0].length;
  }
  append(source.slice(start));
  return result;
}

export function joinDraft(draft: DraftSections): string {
  return (Object.keys(DRAFT_LABELS) as (keyof DraftSections)[])
    .filter(key => draft[key].trim()).map(key => `【${DRAFT_LABELS[key]}】\n${draft[key].trim()}`).join('\n\n');
}

export type ReportDocument = {
  generatedAt: string;
  metadata: { label: string; value: string }[];
  draft: DraftSections;
  reviewed: boolean;
  priorities: string[];
  limitations: string[];
  references: { title: string; url: string; note: string }[];
};
