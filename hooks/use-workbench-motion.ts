"use client";

import { useRef, type RefObject } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

type WorkbenchMotionState = {
  resultKey: string;
  tab: string;
  helpOpen: boolean;
  zoomed: boolean;
  uploadedKey: string;
  loading: boolean;
};

type IndicatorPose = { x: number; y: number; width: number; height: number };
const MOTION_QUERY = "(prefers-reduced-motion: no-preference)";

const PROTECTED_CONTENT = [
  "button", "a[href]", "input", "textarea", "select", "label", "form",
  "details", "summary", "[tabindex]", "[contenteditable]", "[autofocus]",
  "img", "picture", "canvas", "video", "iframe", '[role="dialog"]',
  "[aria-live]", '[role="status"]', '[role="alert"]',
  ".tab-indicator", ".processing-track",
].join(",");

// A tabpanel is a focus target. Traverse its static contents instead of moving
// the panel, its controls, images, live announcements, or their ancestors.
function collectStaticContent(element: HTMLElement, targets: Set<HTMLElement>) {
  if (element.matches(PROTECTED_CONTENT)) return;
  if (element.contains(element.ownerDocument.activeElement)) return;
  // These containers replace their empty state with an image or controls.
  // Animate the disposable empty content, never the persistent container.
  if (!element.matches(".image-stage, .result-card") && !element.querySelector(PROTECTED_CONTENT)) {
    if (element.getClientRects().length) targets.add(element);
    return;
  }
  for (const child of element.children) {
    if (child instanceof HTMLElement) collectStaticContent(child, targets);
  }
}

function staticChildren(container: HTMLElement) {
  const targets = new Set<HTMLElement>();
  for (const child of container.children) {
    if (child instanceof HTMLElement) collectStaticContent(child, targets);
  }
  return [...targets];
}

function reveal(timeline: gsap.core.Timeline, targets: HTMLElement[], position: number, duration = 0.3, distance = 12) {
  if (!targets.length) return;
  timeline.fromTo(targets, { opacity: 0.45, y: distance }, {
    opacity: 1,
    y: 0,
    duration,
    stagger: { amount: Math.min(0.09, targets.length * 0.018) },
    ease: "power3.out",
    overwrite: "auto",
    clearProps: "opacity,transform",
  }, position);
}

export function useWorkbenchMotion(
  rootRef: RefObject<HTMLDivElement | null>,
  { resultKey, tab, helpOpen, zoomed, uploadedKey, loading }: WorkbenchMotionState,
) {
  const previousState = useRef({ resultKey, tab, helpOpen, zoomed, uploadedKey });
  const indicatorPose = useRef<{ element: HTMLElement; pose: IndicatorPose } | null>(null);

  // Entry motion only visits presentation nodes. Form controls, their wrappers,
  // live regions and the focusable result heading retain their exact positions.
  useGSAP(() => {
    const root = rootRef.current;
    if (!root) return;
    const media = gsap.matchMedia();
    media.add(MOTION_QUERY, () => {
      const timeline = gsap.timeline();
      const stages = ["header", "heading", "workflow", "input", "result"];
      stages.forEach((stage, index) => {
        const region = root.querySelector<HTMLElement>(`[data-entry="${stage}"]`);
        if (!region) return;
        const targets = new Set<HTMLElement>();
        if (stage === "workflow") {
          // The summary remains stationary and focusable; only its text moves.
          for (const text of region.querySelectorAll<HTMLElement>(":scope > summary > span")) {
            collectStaticContent(text, targets);
          }
        } else {
          collectStaticContent(region, targets);
          if (stage === "header") {
            for (const mark of region.querySelectorAll<HTMLElement>(".brand-mark, .brand strong")) {
              collectStaticContent(mark, targets);
            }
          }
        }
        reveal(timeline, [...targets], index * 0.035, 0.44, 16);
      });
    }, root);
    return () => media.revert();
  }, { scope: rootRef });

  useGSAP(() => {
    const previous = previousState.current;
    const resultChanged = previous.resultKey !== resultKey || previous.tab !== tab;
    const uploadChanged = previous.uploadedKey !== uploadedKey;
    const helpOpened = helpOpen && !previous.helpOpen;
    const imageOpened = zoomed && !previous.zoomed;
    previousState.current = { resultKey, tab, helpOpen, zoomed, uploadedKey };
    const root = rootRef.current;
    if (!root) return;

    const media = gsap.matchMedia();
    media.add(MOTION_QUERY, () => {
      const timeline = gsap.timeline();
      if (resultChanged && resultKey && !loading && !helpOpen && !zoomed) {
        for (const panel of root.querySelectorAll<HTMLElement>("[data-result-motion]")) {
          reveal(timeline, staticChildren(panel), 0, 0.3, 12);
        }
      }

      if (uploadChanged && uploadedKey && !helpOpen && !zoomed) {
        // Medical pixels only fade. Never translate, scale or filter an image.
        const image = root.querySelector<HTMLImageElement>("img[data-upload-motion]");
        if (image) timeline.fromTo(image, { opacity: 0.2 }, {
          opacity: 1, duration: 0.46, ease: "power2.out", clearProps: "opacity",
        }, 0);
        const toolbarText = [...root.querySelectorAll<HTMLElement>(".viewer-tools > p, .viewer-tools label > span")];
        reveal(timeline, toolbarText, 0.08, 0.3, 8);
      }

      if (helpOpened && !zoomed) {
        const targets = new Set<HTMLElement>();
        for (const content of root.querySelectorAll<HTMLElement>("[data-help-motion]")) {
          collectStaticContent(content, targets);
        }
        reveal(timeline, [...targets], 0, 0.32, 12);
      }

      if (imageOpened) {
        const image = root.querySelector<HTMLImageElement>(".image-modal img");
        if (image) timeline.fromTo(image, { opacity: 0.3 }, {
          opacity: 1, duration: 0.28, ease: "power2.out", clearProps: "opacity",
        }, 0);
      }

      if (loading && !helpOpen && !zoomed) {
        const track = root.querySelector<HTMLElement>(".processing-track > span");
        if (track) gsap.fromTo(track, { xPercent: -110 }, {
          xPercent: 210, duration: 1.8, repeat: -1, yoyo: true, ease: "power1.inOut",
        });
      }
    }, root);
    return () => media.revert();
  }, {
    scope: rootRef,
    dependencies: [resultKey, tab, helpOpen, zoomed, uploadedKey, loading],
    revertOnUpdate: true,
  });

  useGSAP(() => {
    const root = rootRef.current;
    const tabs = root?.querySelector<HTMLElement>(".result-tabs");
    const indicator = tabs?.querySelector<HTMLElement>(".tab-indicator");
    if (!root || !tabs || !indicator) {
      indicatorPose.current = null;
      return;
    }

    const media = gsap.matchMedia();
    media.add(MOTION_QUERY, (_mediaContext, mediaContextSafe) => {
      const originalStyle = indicator.getAttribute("style");
      let active = true;
      let frame = 0;
      let destination: IndicatorPose | undefined;
      const readSelected = (): IndicatorPose | undefined => {
        const selected = tabs.querySelector<HTMLElement>('button[aria-selected="true"]');
        return selected ? { x: selected.offsetLeft, y: selected.offsetTop, width: selected.offsetWidth, height: selected.offsetHeight } : undefined;
      };
      const remember = (box: IndicatorPose) => {
        // GSAP's transform cache avoids a layout read on each animation frame.
        indicatorPose.current = { element: indicator, pose: {
          x: Number(gsap.getProperty(indicator, "x")),
          y: Number(gsap.getProperty(indicator, "y")),
          width: box.width * Number(gsap.getProperty(indicator, "scaleX")),
          height: box.height * Number(gsap.getProperty(indicator, "scaleY")),
        } };
      };
      // Keep delayed resize work in this media context. Entering the outer
      // React context here would create an outer -> media -> outer cycle.
      const position = mediaContextSafe!((animate: boolean) => {
        if (!active || !root.contains(indicator)) return;
        const box = readSelected();
        if (!box || !box.width || !box.height) return;
        if (!animate && destination && Object.keys(box).every(key => box[key as keyof IndicatorPose] === destination![key as keyof IndicatorPose])) return;
        const previous = indicatorPose.current?.element === indicator ? indicatorPose.current.pose : undefined;
        destination = box;
        gsap.killTweensOf(indicator);
        gsap.set(indicator, {
          width: box.width, height: box.height, transformOrigin: "0 0", opacity: 1,
          x: animate && previous ? previous.x : box.x,
          y: animate && previous ? previous.y : box.y,
          scaleX: animate && previous ? previous.width / box.width : 1,
          scaleY: animate && previous ? previous.height / box.height : 1,
        });
        tabs.dataset.indicatorReady = "true";
        remember(box);
        if (animate && previous) gsap.to(indicator, {
          x: box.x, y: box.y, scaleX: 1, scaleY: 1,
          duration: 0.28, ease: "power3.out", overwrite: "auto",
          onUpdate: () => remember(box),
          onComplete: () => { indicatorPose.current = { element: indicator, pose: box }; },
        });
      });
      position(true);

      const scheduleResize = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => position(false));
      };
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleResize);
      observer?.observe(tabs);
      tabs.querySelectorAll("button").forEach(button => observer?.observe(button));
      window.addEventListener("resize", scheduleResize);

      return () => {
        active = false;
        observer?.disconnect();
        window.removeEventListener("resize", scheduleResize);
        cancelAnimationFrame(frame);
        gsap.killTweensOf(indicator);
        delete tabs.dataset.indicatorReady;
        if (originalStyle === null) indicator.removeAttribute("style");
        else indicator.setAttribute("style", originalStyle);
      };
    }, root);
    // Without JS or with reduced motion, the native selected-button styling
    // remains visible and the decorative indicator never becomes ready.
    return () => media.revert();
  }, { scope: rootRef, dependencies: [resultKey, tab], revertOnUpdate: true });
}
