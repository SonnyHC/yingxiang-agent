import { PDFDocument, PageSizes, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { DRAFT_LABELS, type DraftSections, type ReportDocument } from './report-draft';

/** Character-aware wrapping covers Chinese and long identifiers/URLs without clipping. */
export function wrapPdfText(text: string, font: PDFFont, size: number, width: number): string[] {
  return text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n').flatMap(paragraph => {
    const lines: string[] = []; let line = '', measured = 0;
    for (const character of paragraph) {
      const next = font.widthOfTextAtSize(character, size);
      if (line && measured + next > width) { lines.push(line); line = ''; measured = 0; }
      line += character; measured += next;
    }
    lines.push(line); return lines;
  });
}

export async function createReportPdf(report: ReportDocument, fontBytes: Uint8Array): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: false });
  const available = new Set(font.getCharacterSet());
  const allText = JSON.stringify(report);
  // Fail visibly instead of silently replacing an unsupported medical symbol with tofu.
  const unsupported = [...new Set(Array.from(allText).filter(c => c.codePointAt(0)! >= 32 && !available.has(c.codePointAt(0)!)))];
  if (unsupported.length) throw new Error(`PDF 字体不支持这些字符：${unsupported.slice(0, 8).join(' ')}。请替换字符或导出 TXT 以完整保留原文。`);
  pdf.setTitle('阅片搭子 - 影像辅助报告草稿'); pdf.setAuthor('阅片搭子'); pdf.setLanguage('zh-CN');
  pdf.setSubject('教学科研辅助内容，未经正式医师签署'); pdf.setCreator('阅片搭子本地 PDF 导出');
  const [pageWidth, pageHeight] = PageSizes.A4;
  const margin = 46, contentWidth = pageWidth - margin * 2;
  const ink = rgb(.12, .18, .18), muted = rgb(.35, .41, .41), accent = rgb(.13, .35, .32);
  let page = pdf.addPage(PageSizes.A4), y = pageHeight - 48;
  function header() {
    page.drawText('阅片搭子  /  影像辅助报告草稿', { x: margin, y, size: 16, font, color: ink }); y -= 23;
    page.drawText('AI 辅助草稿 · 教学科研使用 · 非正式诊断报告', { x: margin, y, size: 9, font, color: muted }); y -= 16;
    page.drawLine({ start: { x: margin, y }, end: { x: pageWidth - margin, y }, thickness: .6, color: accent }); y -= 24;
  }
  function ensure(height: number) { if (y - height < 55) { page = pdf.addPage(PageSizes.A4); y = pageHeight - 48; header(); } }
  function paragraph(text: string, size = 10.5, color = ink) {
    for (const line of wrapPdfText(text, font, size, contentWidth)) {
      ensure(size * 1.65);
      if (line) page.drawText(line, { x: margin, y, font, size, color });
      y -= size * 1.65;
    }
  }
  function section(title: string, text: string) {
    // Keep short sections together, including long reference URLs and their notes.
    const lineCount = wrapPdfText(text || '未填写', font, 10.5, contentWidth).length;
    ensure(lineCount <= 12 ? 37 + lineCount * 10.5 * 1.65 : 52); y -= 5;
    page.drawText(title, { x: margin, y, font, size: 12, color: accent }); y -= 22;
    paragraph(text || '未填写'); y -= 10;
  }
  header();
  paragraph(`分析生成时间：${report.generatedAt}`, 9, muted);
  for (const item of report.metadata) paragraph(`${item.label}：${item.value}`, 9, muted);
  paragraph(`人工复核：${report.reviewed ? '使用者已勾选复核（不代表医师签署）' : '尚未人工复核'}`, 9, muted); y -= 12;
  for (const key of Object.keys(DRAFT_LABELS) as (keyof DraftSections)[]) section(DRAFT_LABELS[key], report.draft[key]);
  if (report.priorities.length) section('需优先核实', report.priorities.map((item, i) => `${i + 1}. ${item}`).join('\n'));
  if (report.limitations.length) section('本次分析边界', report.limitations.join('\n'));
  if (report.references.length) section('参考资料', report.references.map((item, i) => `${i + 1}. ${item.title}\n${item.url}\n${item.note}`).join('\n\n'));
  for (const [index, current] of pdf.getPages().entries()) {
    current.drawLine({ start: { x: margin, y: 40 }, end: { x: pageWidth - margin, y: 40 }, thickness: .4, color: rgb(.8, .83, .82) });
    current.drawText('需结合原始影像由医师核实', { x: margin, y: 26, font, size: 8, color: muted });
    current.drawText(`${index + 1} / ${pdf.getPageCount()}`, { x: pageWidth - margin - 35, y: 26, font, size: 8, color: muted });
  }
  return pdf.save();
}

let fontRequest: Promise<Uint8Array> | undefined;
export async function downloadReportPdf(report: ReportDocument, isCurrent: () => boolean = () => true) {
  fontRequest ??= fetch('/fonts/noto-pdf/YuepianPDFSansSC-Regular.ttf', { cache: 'force-cache', signal: AbortSignal.timeout(60_000) })
    .then(async response => { if (!response.ok) throw new Error('无法载入 PDF 中文字体，请检查连接后重试。'); return new Uint8Array(await response.arrayBuffer()); })
    .catch(error => { fontRequest = undefined; throw error; });
  const bytes = await createReportPdf(report, await fontRequest);
  if (!isCurrent()) return;
  const objectUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' }));
  const link = document.createElement('a'); link.href = objectUrl;
  link.download = `阅片搭子_报告草稿_${new Date().toISOString().slice(0, 10)}.pdf`;
  link.click(); setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
