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
};

const PROTECTED_CONTENT = [
  "button", "a[href]", "input", "textarea", "select", "label", "form",
  "details", "summary", "[tabindex]", "[contenteditable]", "[autofocus]",
  "img", "picture", "canvas", "video", "iframe", '[role="dialog"]',
  "[aria-live]", '[role="status"]', '[role="alert"]',
].join(",");

// A tabpanel is a focus target. Traverse its static contents instead of moving
// the panel, its controls, images, live announcements, or their ancestors.
function collectStaticContent(element: HTMLElement, targets: Set<HTMLElement>) {
  if (element.matches(PROTECTED_CONTENT)) return;
  if (element.contains(element.ownerDocument.activeElement)) return;
  if (!element.querySelector(PROTECTED_CONTENT)) {
    targets.add(element);
    return;
  }
  for (const child of element.children) {
    if (child instanceof HTMLElement) collectStaticContent(child, targets);
  }
}

export function useWorkbenchMotion(
  rootRef: RefObject<HTMLDivElement | null>,
  { resultKey, tab, helpOpen, zoomed }: WorkbenchMotionState,
) {
  const previousResult = useRef({ resultKey, tab });

  useGSAP(() => {
    const resultChanged = previousResult.current.resultKey !== resultKey
      || previousResult.current.tab !== tab;
    previousResult.current = { resultKey, tab };

    const root = rootRef.current;
    if (!root) return;

    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const targets = new Set<HTMLElement>();

      if (resultChanged && resultKey && !helpOpen && !zoomed) {
        for (const panel of root.querySelectorAll<HTMLElement>("[data-result-motion]")) {
          for (const child of panel.children) {
            if (child instanceof HTMLElement) collectStaticContent(child, targets);
          }
        }
      }

      if (helpOpen && !zoomed) {
        for (const content of root.querySelectorAll<HTMLElement>("[data-help-motion]")) {
          collectStaticContent(content, targets);
        }
      }

      if (!targets.size) return;
      gsap.fromTo([...targets], { opacity: 0.82, y: 4 }, {
        opacity: 1,
        y: 0,
        duration: 0.2,
        ease: "power2.out",
        overwrite: "auto",
        clearProps: "opacity,transform",
      });
    }, root);

    // matchMedia also reverts immediately if reduced motion is enabled while
    // a tween is running. React cleanup handles tab changes and unmounts.
    return () => media.revert();
  }, {
    scope: rootRef,
    dependencies: [resultKey, tab, helpOpen, zoomed],
    revertOnUpdate: true,
  });
}
