# v17 feedback implementation

Baseline: `68229c1a9fa4963a954b611015a770c3fb6734d2` (v16). Preserve the glass design, motion, desktop equal-height independently scrolling columns and existing report/editor/chat behavior. Chief owns integration, final tests, commits and publication. Developers must finish and write handoffs before chief acceptance; no Git commits, publishing or secret changes by developers.

## User requirements

- Keep only top-right help; remove footer help.
- Keep one primary analyze action in the input-panel footer; remove the upper-right duplicate/action prompt.
- Show honest live processing stages, elapsed time and model-call outcome. Investigate Qwen allegedly not called; configured status is not invocation evidence.
- Accept ordinary radiography DICOM, decode locally to the same rendered raster submitted to providers. Do not transmit DICOM metadata/originals or claim support for modalities/codecs not implemented.
- Remove “体位不明” from initial user controls. Use automatic identification; do not require region selection before submitting images. Do not invent missing projection/laterality.
- Add three usable examples, preferably clearly sourced open-license radiographs with optional fictional context; label sources and synthetic text honestly.
- Remove input header “临床信息” button; retain editable clinical fields.
- Footer exact text: `仅供医师参考，不能作为诊断证明`.

## File ownership

- 前端: app/page.tsx, app/workbench-v12.css, components/study-review-panel.tsx/css; client integration of progress, example chooser, uploader metadata; page QA.
- 后端: lib/agent.ts, lib/study-review.ts, lib/contracts.ts, lib/validation.ts, lib/providers.ts, app/api/analyze/route.ts, app/api/chat/route.ts and own backend tests. Own server progress and safe automatic study resolution.
- 后端2号: components/radiograph-uploader.tsx/css, new lib/dicom* and related decode/fixture tests, package.json/lock changes only when required. Own local DICOM decoding and upload limits; tell frontend supported metadata API.
- 前端2号: new components/example-cases.tsx/css, lib/example-cases.ts, public/examples/*, source/license documentation and example tests. Do not edit page.tsx, existing cases/demo/contracts/knowledge modules.
- Chief: plan, integration as needed after handoffs, README and final evidence in outputs/workbench-v17/.

## Shared backend/client interface

Backend adds optional `autoDetectStudy?: boolean` to AnalyzeInput. Frontend sets true when uploaded images use automatic region. Explicit user selections still enforce mismatches. Only all-readable, supported, consistent, confidently identified image sets can automatically resolve region; ambiguous/conflicting input retains review/rejection gates. Unknown projection/laterality stays unknown internally and is shown as automatic/pending or a concrete correction request, never assumed PA/AP.

Analysis adds optional `study?: StudySelection & { projection: string; images: {id:string; projection:string}[]; source:'model'|'user' }`. Frontend uses resolved study for result labels, export and subsequent chat, without triggering input invalidation from the response itself.

Progress is opt-in via `Accept: application/x-ndjson` on POST /api/analyze. Existing JSON clients remain supported. NDJSON events (one JSON object plus newline each):

```ts
type AnalysisProgress = {
  stage: 'input'|'study-review'|'vision'|'checklist'|'reference'|'review';
  status: 'running'|'done'; label: string; detail: string;
  model?: string; elapsedMs: number;
};
type AnalysisStreamEvent =
  | {type:'progress'; progress:AnalysisProgress}
  | {type:'result'; analysis:Analysis}
  | {type:'error'; error:string; code?:string; studyReview?:StudyReview};
```

Use real backend stage events, no fabricated percentages or timed stage advancement. Client supports bounded parsing, errors after partial progress, cancellation/input edits and missing terminal event. Model cards distinguish configured, currently calling, completed and not reached; a rejected preflight still shows that Qwen performed the check. Server cancellation releases its concurrency permit and aborts outbound requests; existing timeout and image/class/readability/evidence gates remain effective.

## Acceptance

Functional DICOM tests must exercise real decoding, bit depth/sign, windowing, MONOCHROME1, orientation preservation and explicit unsupported modality/codec/error cases. Test no raw metadata in provider payload. Examples need license/source provenance and readable image validation. Backend tests must cover auto detection, uncertain/rejected cases, progress ordering and cancellation. UI must preserve small-screen usability and one help/one primary action. Chief performs production build and live provider verification, distinguishes software behavior from clinical performance, saves exact source/deployment evidence, and cleans test inputs/preview processes.
