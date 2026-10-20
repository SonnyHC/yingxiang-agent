"use client";

import { useRef, type RefObject } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(useGSAP, ScrollTrigger);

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
  ".tab-indicator", ".processing-track", ".ambient-field", ".ambient-orb", ".upload-arrival-glow",
  ".module-glass-light", ".workbench-entry-light", ".workbench-nav-light",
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

function reveal(timeline: gsap.core.Timeline, targets: HTMLElement[], position: number, duration = 0.36, distance = 16, opacity = 0.38) {
  if (!targets.length) return;
  timeline.fromTo(targets, { opacity, ...(distance ? { y: distance } : {}) }, {
    opacity: 1,
    ...(distance ? { y: 0 } : {}),
    duration,
    stagger: { amount: Math.min(0.14, targets.length * 0.025) },
    ease: "power3.out",
    overwrite: "auto",
    clearProps: distance ? "opacity,transform" : "opacity",
  }, position);
}

export function useWorkbenchMotion(
  rootRef: RefObject<HTMLDivElement | null>,
  { resultKey, tab, helpOpen, zoomed, uploadedKey, loading }: WorkbenchMotionState,
) {
  const previousState = useRef({ resultKey, tab, helpOpen, zoomed, uploadedKey });
  const indicatorPose = useRef<{ element: HTMLElement; pose: IndicatorPose } | null>(null);

  // Surfaces, controls and images keep their natural geometry. The top veil
  // and background planes are independent from the small text exit effect.
  useGSAP(() => {
    const root = rootRef.current;
    if (!root) return;
    const modules = [...root.querySelectorAll<HTMLElement>(".scroll-module")];
    const links = [...root.querySelectorAll<HTMLAnchorElement>(".workbench-section-nav a")];
    const media = gsap.matchMedia();
    let active = true;
    let scrollFrame = 0;
    let refreshTimer = 0;
    const updateNavigation = () => {
      scrollFrame = 0;
      if (!active) return;
      const topbar = root.querySelector<HTMLElement>(".topbar");
      const threshold = (topbar?.getBoundingClientRect().bottom ?? 80) + 100;
      let current = modules[0]?.id;
      for (const section of modules) {
        if (section.getBoundingClientRect().top <= threshold) current = section.id;
      }
      // A short last module may reach the page bottom before the threshold.
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8) current = modules.at(-1)?.id ?? current;
      for (const link of links) {
        if (link.hash === `#${current}`) link.setAttribute("aria-current", "step");
        else link.removeAttribute("aria-current");
      }
    };
    const scheduleNavigation = () => {
      if (!scrollFrame) scrollFrame = requestAnimationFrame(updateNavigation);
    };
    media.add({ motion: MOTION_QUERY, compact: "(max-width: 600px)" }, context => {
      if (!context.conditions?.motion) return;
      const compact = Boolean(context.conditions.compact);
      const amplitude = compact ? .48 : 1;
      const depth = root.querySelector<HTMLElement>(".workbench-depth-field");
      const foreground = root.querySelector<HTMLElement>(".workbench-foreground-mist");
      const topFade = root.querySelector<HTMLElement>(".workbench-top-fade");
      const headerEdge = () => {
        const header = root.querySelector<HTMLElement>(".topbar");
        if (!header) return 80;
        const top = Number.parseFloat(getComputedStyle(header).top) || 0;
        return top + header.offsetHeight;
      };
      const measureEdge = () => {
        const height = headerEdge() + 112;
        root.style.setProperty("--workbench-edge-height", `${height}px`);
      };
      measureEdge();
      // Keep scenery moving across the whole page, including long reports.
      // This timeline never targets a module, its text or its controls.
      const sceneDrift = gsap.timeline({
        defaults: { ease: "none", duration: 1 },
        scrollTrigger: {
          trigger: root, start: "top top",
          end: () => Math.max(1, document.documentElement.scrollHeight - window.innerHeight),
          scrub: .45, invalidateOnRefresh: true,
        },
      });
      const planes = [
        { name: "far", y: -48, xPercent: -.5 },
        { name: "middle", y: -110, xPercent: .8 },
        { name: "near", y: -210, xPercent: -1.2 },
      ];
      for (const plane of planes) {
        const layer = depth?.querySelector<HTMLElement>(`.workbench-scene-layer[data-depth="${plane.name}"]`);
        if (!layer) continue;
        sceneDrift.fromTo(layer, { y: 0, xPercent: 0 }, {
          y: plane.y * amplitude,
          xPercent: plane.xPercent * amplitude,
        }, 0);
      }
      // The top veil becomes visible early, independently of page length.
      // It stays local to the navigation edge; no whole-card fade or zoom.
      const edgeReveal = gsap.timeline({
        defaults: { ease: "none", duration: 1 },
        scrollTrigger: {
          trigger: root, start: "top top", end: compact ? 150 : 190,
          scrub: .2, invalidateOnRefresh: true,
          onRefreshInit: measureEdge,
        },
      });
      if (foreground) {
        edgeReveal.fromTo(foreground, { "--mist-intensity": 0 }, {
          "--mist-intensity": 1,
        }, 0);
        for (const [index, shape] of [...foreground.querySelectorAll<HTMLElement>(".foreground-mist-shape")].entries()) {
          edgeReveal.fromTo(shape, { xPercent: 0, y: 20 * amplitude }, {
            xPercent: (index % 2 ? -7 : 6) * amplitude,
            y: -(32 + index * 18) * amplitude,
          }, 0);
        }
      }
      if (topFade) edgeReveal.fromTo(topFade, { opacity: .12 }, { opacity: 1 }, 0);

      // Weight the background changes by real section distances. Expanding a
      // report or the details panel therefore cannot shift the scene's phases.
      if (depth && modules.length > 1) {
        gsap.set(depth, { "--scene-phase": 0 });
        const phases = gsap.timeline({ paused: true, defaults: { ease: "none" } });
        const phaseTweens: gsap.core.Tween[] = [];
        for (let index = 1; index < modules.length; index++) {
          phases.fromTo(depth, { "--scene-phase": index - 1 }, {
            "--scene-phase": index, duration: 1, immediateRender: false,
          });
          phaseTweens.push(phases.recent() as gsap.core.Tween);
        }
        const measurePhases = () => {
          let position = 0;
          phaseTweens.forEach((tween, index) => {
            const distance = Math.max(1, modules[index + 1].getBoundingClientRect().top - modules[index].getBoundingClientRect().top);
            tween.duration(distance).startTime(position);
            position += distance;
          });
        };
        measurePhases();
        ScrollTrigger.create({
          trigger: modules[0], endTrigger: modules.at(-1),
          start: () => `top ${headerEdge() + 60}px`,
          end: () => `top ${headerEdge() + 60}px`,
          animation: phases, scrub: .7,
          invalidateOnRefresh: true, onRefreshInit: measurePhases,
        });
      }
      return () => root.style.removeProperty("--workbench-edge-height");
    }, root);
    const scheduleRefresh = () => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        if (!active) return;
        ScrollTrigger.refresh();
        updateNavigation();
      }, 100);
    };
    // Details, uploaded images, reports and chat can all change module heights.
    // Observe layout, never animation transforms, and coalesce content updates.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleRefresh);
    modules.forEach(section => observer?.observe(section));
    observer?.observe(root);
    const header = root.querySelector<HTMLElement>(".topbar");
    if (header) observer?.observe(header);
    window.addEventListener("scroll", scheduleNavigation, { passive: true });
    window.addEventListener("resize", scheduleRefresh);
    root.addEventListener("load", scheduleRefresh, true);
    void document.fonts.ready.then(() => { if (active) scheduleRefresh(); });
    updateNavigation();
    scheduleRefresh();
    return () => {
      active = false;
      cancelAnimationFrame(scrollFrame);
      window.clearTimeout(refreshTimer);
      observer?.disconnect();
      window.removeEventListener("scroll", scheduleNavigation);
      window.removeEventListener("resize", scheduleRefresh);
      root.removeEventListener("load", scheduleRefresh, true);
      media.revert();
    };
  }, { scope: rootRef });

  // Short, noninteractive text groups recede as rigid units. The independent
  // CSS scale property does not compete with reveal()'s transform/opacity.
  useGSAP(() => {
    const root = rootRef.current;
    if (!root) return;
    const media = gsap.matchMedia();
    media.add(MOTION_QUERY, () => {
      const protectedRegion = "button, a, input, textarea, select, label, [contenteditable], [aria-live], [role='status'], [role='alert'], [role='dialog']";
      const selectors = [
        ".workspace-intro > div", ".workspace-intro > span",
        ".section-heading > div", ".module-number", ".section-context",
        ".ru-toolbar > strong", ".ru-count", ".ru-hint", ".ec-heading",
        ".ec-source > span", ".exam-fields > legend", ".clinical-card .card-toolbar > span",
        ".empty-result-content > h3", ".empty-result-content > p", ".result-content-guide > div",
        ".result-topline > span", ".result-exam-context > strong", ".result-exam-context > span",
        ".summary-box > span", ".summary-box > p", ".report-section > h4", ".report-section > p",
      ].join(",");
      const targets = [...root.querySelectorAll<HTMLElement>(selectors)]
        .filter(element => !element.closest(protectedRegion)
          && !element.querySelector(`${protectedRegion}, img, picture, canvas, video, iframe`));
      targets.forEach(element => element.setAttribute("data-edge-copy", ""));
      let frame = 0;
      const update = () => {
        frame = 0;
        const header = root.querySelector<HTMLElement>(".topbar");
        const headerBottom = header ? (Number.parseFloat(getComputedStyle(header).top) || 0) + header.offsetHeight : 80;
        const edgeBottom = headerBottom + 112;
        // Read before writing. Scaling about the bottom keeps this measurement
        // stable and prevents a feedback loop between animation and geometry.
        const poses = targets.map(element => {
          const rect = element.getBoundingClientRect();
          const eligible = element.offsetHeight > 0 && element.offsetHeight <= 112
            && rect.bottom > 0 && rect.bottom < edgeBottom;
          const progress = eligible ? Math.min(1, (edgeBottom - rect.bottom) / 112) : 0;
          const eased = progress * progress * (3 - 2 * progress);
          return { element, scale: progress ? (1 - .012 * eased).toFixed(5) : "" };
        });
        for (const { element, scale } of poses) {
          if (scale) {
            if (element.style.getPropertyValue("--edge-copy-scale") !== scale) element.style.setProperty("--edge-copy-scale", scale);
          } else element.style.removeProperty("--edge-copy-scale");
        }
      };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule);
      ScrollTrigger.addEventListener("refresh", schedule);
      schedule();
      return () => {
        cancelAnimationFrame(frame);
        window.removeEventListener("scroll", schedule);
        window.removeEventListener("resize", schedule);
        ScrollTrigger.removeEventListener("refresh", schedule);
        targets.forEach(element => {
          element.removeAttribute("data-edge-copy");
          element.style.removeProperty("--edge-copy-scale");
        });
      };
    }, root);
    return () => media.revert();
  }, { scope: rootRef, dependencies: [resultKey, tab, uploadedKey, loading], revertOnUpdate: true });

  // Only the aria-hidden ambient layers drift. Keep their loops separate from
  // request-driven timelines so uploading or switching tabs never restarts them.
  useGSAP(() => {
    const root = rootRef.current;
    if (!root) return;
    const media = gsap.matchMedia();
    media.add(MOTION_QUERY, () => {
      const ambient = root.querySelector<HTMLElement>('.ambient-field[aria-hidden="true"]');
      if (!ambient) return;
      const ownerDocument = root.ownerDocument;
      const movements = [
        { selector: ".ambient-orb-a", xPercent: 12, yPercent: 8, scale: 1.06, duration: 14 },
        { selector: ".ambient-orb-b", xPercent: -10, yPercent: 12, scale: 1.08, duration: 18 },
        { selector: ".ambient-orb-c", xPercent: 8, yPercent: -10, scale: 1.05, duration: 22 },
      ];
      const drifts: gsap.core.Tween[] = [];
      for (const { selector, ...movement } of movements) {
        const orb = ambient.querySelector<HTMLElement>(selector);
        if (!orb) continue;
        drifts.push(gsap.to(orb, {
          ...movement, repeat: -1, yoyo: true, ease: "sine.inOut",
          paused: ownerDocument.hidden,
        }));
      }
      const syncVisibility = () => {
        for (const drift of drifts) drift.paused(ownerDocument.hidden);
      };
      ownerDocument.addEventListener("visibilitychange", syncVisibility);
      return () => ownerDocument.removeEventListener("visibilitychange", syncVisibility);
    }, root);
    return () => media.revert();
  }, { scope: rootRef });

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
        } else if (stage === "input") {
          // The independent scroller is focusable. Select presentation nodes
          // explicitly without moving the pane, its controls or medical image.
          for (const content of region.querySelectorAll<HTMLElement>(".section-heading > h2, .section-heading > .section-context, .image-empty")) {
            collectStaticContent(content, targets);
          }
        } else if (stage === "result") {
          for (const content of region.querySelectorAll<HTMLElement>(".section-heading > .section-context, .result-ready, .empty-result-symbol, .empty-result-content > h3")) {
            collectStaticContent(content, targets);
          }
        } else {
          collectStaticContent(region, targets);
          if (stage === "header") {
            for (const mark of region.querySelectorAll<HTMLElement>(".brand-mark, .brand strong")) {
              collectStaticContent(mark, targets);
            }
          }
        }
        reveal(timeline, [...targets], index * 0.06, 0.58, 24);
      });
    }, root);
    return () => media.revert();
  }, { scope: rootRef });

  useGSAP(() => {
    const previous = previousState.current;
    const newResult = previous.resultKey !== resultKey;
    const resultChanged = newResult || previous.tab !== tab;
    const uploadChanged = previous.uploadedKey !== uploadedKey;
    const previousImages = new Set(previous.uploadedKey.split("|").filter(Boolean));
    const addedImages = new Set(uploadedKey.split("|").filter(id => id && !previousImages.has(id)));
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
          // A new report reveals its static reading groups in quick succession.
          // Controls, medical pixels and focus targets are always fully present.
          if (newResult && tab === "findings") {
            const groups = panel.querySelectorAll<HTMLElement>(":scope > .summary-box, :scope > .review-priorities, :scope > .report-section");
            groups.forEach((group, index) => {
              const targets = new Set<HTMLElement>();
              collectStaticContent(group, targets);
              reveal(timeline, [...targets], Math.min(index * 0.055, 0.22), 0.38, 0, 0.65);
            });
            continue;
          }
          const headings = new Set<HTMLElement>();
          for (const heading of panel.querySelectorAll<HTMLElement>(".summary-box > span, .draft-notice strong, .chat-intro strong, .report-section > h4, .review-priorities > h4")) {
            collectStaticContent(heading, headings);
          }
          reveal(timeline, [...headings], 0, 0.24, 0, 0.65);
        }
      }

      if (uploadChanged && addedImages.size && !helpOpen && !zoomed) {
        // Confirm only additions, never deletion, metadata edits or selection.
        // The main radiograph is clear immediately; only its frame catches light.
        const glow = root.querySelector<HTMLElement>('.ru-stage > .ru-arrival-glow[aria-hidden="true"]');
        if (glow) {
          timeline.fromTo(glow, { opacity: 0 }, {
            opacity: 1, duration: 0.16, ease: "power2.out",
          }, 0).to(glow, {
            opacity: 0, duration: 0.65, ease: "power2.inOut", clearProps: "opacity",
          }, 0.25);
          const glint = glow.querySelector<HTMLElement>(".ru-arrival-glint");
          if (glint) timeline.fromTo(glint, { xPercent: -110 }, {
            xPercent: 350, duration: 0.8, ease: "power2.inOut", clearProps: "transform",
          }, 0);
        }
        const thumbnails = [...root.querySelectorAll<HTMLElement>(".ru-thumbnails > li[data-radiograph-id]")]
          .filter(item => addedImages.has(item.dataset.radiographId ?? "") && !item.contains(document.activeElement))
          .flatMap(item => [...item.querySelectorAll<HTMLElement>(".ru-thumbnail > img, .ru-thumbnail > span")]);
        reveal(timeline, thumbnails, 0.06, 0.32, 0, 0.45);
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

  // Native details owns open/close and focus. Delegated capture also covers
  // details mounted by later results, without replacing any interaction logic.
  useGSAP(() => {
    const root = rootRef.current;
    if (!root) return;
    const media = gsap.matchMedia();
    media.add(MOTION_QUERY, (_mediaContext, mediaContextSafe) => {
      let active = true;
      const reveals = new Map<HTMLDetailsElement, gsap.core.Timeline>();
      // Use this matchMedia context, never the outer React context: crossing
      // those contexts here would recreate the former recursive cleanup cycle.
      const onToggle = mediaContextSafe!((event: Event) => {
        const details = event.target;
        if (!active || !(details instanceof HTMLDetailsElement) || !root.contains(details)) return;
        reveals.get(details)?.revert();
        reveals.delete(details);
        if (!details.open || root.ownerDocument.hidden) return;
        const targets = staticChildren(details);
        if (!targets.length) return;
        const timeline = gsap.timeline();
        reveals.set(details, timeline);
        reveal(timeline, targets, 0, 0.24, 0, 0.65);
      });
      const handleToggle = (event: Event) => { onToggle(event); };
      root.addEventListener("toggle", handleToggle, true);
      return () => {
        active = false;
        root.removeEventListener("toggle", handleToggle, true);
        reveals.clear();
      };
    }, root);
    return () => media.revert();
  }, { scope: rootRef, dependencies: [resultKey, tab], revertOnUpdate: true });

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
