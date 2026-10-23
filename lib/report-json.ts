/** Only presentation/syntax normalization; never infer keys, values or missing endings. */
function normalizeSyntax(source: string): string {
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\s*```$/i.exec(source.trim());
  const text = fenced ? fenced[1] : source.trim();
  let result = '', quoted = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (!escaped && character.charCodeAt(0) < 32) {
        result += JSON.stringify(character).slice(1, -1);
        continue;
      }
      result += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else {
      if (character === '"') quoted = true;
      if (character === ',') {
        let next = i + 1, previous = i - 1;
        while (/\s/.test(text[next] || '') && next < text.length) next++;
        while (previous >= 0 && /\s/.test(text[previous])) previous--;
        if ((text[next] === '}' || text[next] === ']') && /["}\]0-9el]/.test(text[previous] || '')) continue;
      }
      result += character;
    }
  }
  return result;
}

export function parseReportJson(content: unknown): { value: unknown; normalized: boolean } {
  if (typeof content !== 'string' || !content.trim()) throw new Error('Invalid report JSON');
  try { return { value: JSON.parse(content.trim()), normalized: false }; } catch { /* Try lossless syntax normalization. */ }
  try { return { value: JSON.parse(normalizeSyntax(content)), normalized: true }; }
  catch { throw new Error('Invalid report JSON'); }
}

/** A syntax retry cannot be used to reverse an explicit negative/unknown gate. */
export function hasReportStopSignal(content: unknown): boolean {
  if (typeof content !== 'string') return false;
  const text = normalizeSyntax(content);
  const keys = new Set(['applicable', 'evidenceGate', 'textApplicable', 'ordinaryRadiograph', 'matchesRequestedRegion', 'readable']);
  let start = -1, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (start < 0) { if (character === '"') start = i; continue; }
    if (escaped) { escaped = false; continue; }
    if (character === '\\') { escaped = true; continue; }
    if (character !== '"') continue;
    try {
      const key: unknown = JSON.parse(text.slice(start, i + 1));
      if (typeof key === 'string' && keys.has(key) && /^\s*:\s*(?:false|null)(?=\s|[,}\]]|$)/.test(text.slice(i + 1))) return true;
    } catch { /* An invalid string is not a trustworthy field name. */ }
    start = -1;
  }
  return false;
}
