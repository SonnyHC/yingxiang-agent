"use client";
/* eslint-disable @next/next/no-img-element -- Bundled, license-checked radiographs are served directly without third-party image optimization. */

import { useId } from "react";
import { ArrowUpRight, Images } from "lucide-react";
import { EXAMPLE_CASES, type ExampleCase } from "@/lib/example-cases";
import "./example-cases.css";

export type { ExampleCase } from "@/lib/example-cases";

export default function ExampleCases({ onSelect, disabled = false }: {
  onSelect: (example: ExampleCase) => void;
  disabled?: boolean;
}) {
  const uid = useId();
  return <section className="example-cases" aria-labelledby={`${uid}-title`} aria-describedby={`${uid}-intro`}>
    <header className="ec-heading"><h3 id={`${uid}-title`}><Images size={16} aria-hidden="true"/>试用公开影像</h3><span>3 个示例</span></header>
    <p id={`${uid}-intro`} className="ec-intro">选择后载入图片与教学说明，不会自动分析。无预置诊断或模型结论。</p>
    <ul className="ec-list">{EXAMPLE_CASES.map((example, index) => <li key={example.id} className="ec-card">
      <button type="button" className="ec-select" disabled={disabled} aria-label={`载入${example.title}示例`} aria-describedby={`${uid}-description-${index}`} onClick={() => {
        if (!disabled) onSelect({ ...example, ...(example.image ? { image: { ...example.image } } : {}), ...(example.source ? { source: { ...example.source } } : {}) });
      }}>
        <span className="ec-image">{example.image ? <img src={example.image.src} alt={example.image.alt} loading="lazy" decoding="async"/> : <span>文字示例</span>}</span>
        <span className="ec-copy"><strong>{example.title}<ArrowUpRight size={14} aria-hidden="true"/></strong><span id={`${uid}-description-${index}`}>{example.description}</span><span className="ec-kind">{example.image ? "公开真实影像" : "仅文字 · 不读取像素"}</span></span>
      </button>
      {example.source && <div className="ec-source"><a href={example.source.url} target="_blank" rel="noopener noreferrer" aria-label={`${example.title}的来源与许可（新窗口）`}>来源与许可 · {example.source.license}<ArrowUpRight size={12} aria-hidden="true"/></a><span>{example.source.attribution}</span></div>}
    </li>)}</ul>
    <p className="ec-footnote">教学说明不是原始病史；载入后可编辑资料，再由您确认授权并提交。</p>
  </section>;
}
