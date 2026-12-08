"use client";
/* eslint-disable @next/next/no-img-element -- Bundled, license-checked radiographs are served directly without third-party image optimization. */

import { useId } from "react";
import { ArrowUpRight, Images } from "lucide-react";
import { EXAMPLE_CASES, type ExampleCase } from "@/lib/example-cases";
import "./example-cases.css";

export type { ExampleCase } from "@/lib/example-cases";

export default function ExampleCases({ onSelect, disabled = false, hideHeading = false }: {
  onSelect: (example: ExampleCase) => void;
  disabled?: boolean;
  hideHeading?: boolean;
}) {
  const uid = useId();
  return <section className="example-cases" aria-labelledby={hideHeading ? undefined : `${uid}-title`} aria-label={hideHeading ? "可载入的公开影像" : undefined}>
    {!hideHeading && <header className="ec-heading"><h3 id={`${uid}-title`}><Images size={16} aria-hidden="true"/>载入教学示例</h3></header>}
    
    <ul className="ec-list">{EXAMPLE_CASES.map((example, index) => <li key={example.id} className="ec-card">
      <button type="button" className="ec-select" disabled={disabled} aria-label={`载入${example.title}示例`} aria-describedby={`${uid}-description-${index}`} onClick={() => {
        if (!disabled) onSelect({ ...example, ...(example.image ? { image: { ...example.image } } : {}), ...(example.source ? { source: { ...example.source } } : {}) });
      }}>
        <span className="ec-image">{example.image ? <img src={example.image.src} alt={example.image.alt} loading="lazy" decoding="async"/> : <span>文字示例</span>}</span>
        <span className="ec-copy"><strong>{example.title}<ArrowUpRight size={14} aria-hidden="true"/></strong><span id={`${uid}-description-${index}`}>{example.description}</span><span className="ec-kind">{example.image ? "公开真实影像" : "仅文字 · 不读取像素"}</span></span>
      </button>
      {example.source && <div className="ec-source"><a href={example.source.url} target="_blank" rel="noopener noreferrer" aria-label={`${example.title}的来源与许可（新窗口）`}>来源与许可 · {example.source.license}<ArrowUpRight size={12} aria-hidden="true"/></a><span>{example.source.attribution}</span></div>}
    </li>)}</ul>
    
  </section>;
}
