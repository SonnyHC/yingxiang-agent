"use client";

import { useEffect, useRef, type RefObject } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { createParticleScene } from "./landing-particle-scene";

gsap.registerPlugin(useGSAP);

type LandingMotionProps = {
  rootRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  paused: boolean;
  launching: boolean;
};

export default function LandingMotion({ rootRef, canvasRef, paused, launching }: LandingMotionProps) {
  const stateRef = useRef({ paused, launching, unfurl: 0 });
  const syncPlaybackRef = useRef<(() => void) | null>(null);
  const introRef = useRef<gsap.core.Timeline | null>(null);
  const exitRef = useRef<gsap.core.Timeline | null>(null);

  useEffect(() => {
    stateRef.current.paused = paused;
    stateRef.current.launching = launching;
    if (!launching) stateRef.current.unfurl = 0;
    syncPlaybackRef.current?.();
  }, [paused, launching]);

  useGSAP(() => {
    const root = rootRef.current;
    if (!root) return;
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      if (stateRef.current.paused) return;
      const timeline = gsap.timeline({ defaults: { ease: "power3.out" } });
      introRef.current = timeline;
      timeline
        .fromTo(root.querySelector('[data-intro="bg"]'), { opacity: 0.4 }, { opacity: 1, duration: 0.7, clearProps: "opacity" }, 0)
        .fromTo(root.querySelector('[data-intro="mid"]'), { opacity: 0.25 }, { opacity: 1, duration: 0.9, clearProps: "opacity" }, 0.05)
        .fromTo(root.querySelectorAll("[data-intro-item]"), { opacity: 0.3, y: 8 }, { opacity: 1, y: 0, duration: 0.6, stagger: 0.07, clearProps: "transform,opacity" }, 0.12);
      return () => { timeline.kill(); introRef.current = null; };
    }, root);
    return () => media.revert();
  }, { scope: rootRef });

  // The silk opens into a light curtain, then gathers at the top. Navigation has a separate
  // timer in page.tsx, so a failed animation can never trap the START link.
  useGSAP(() => {
    const root = rootRef.current;
    if (!root || !launching) return;
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      if (stateRef.current.paused) return;
      const timeline = gsap.timeline({ defaults: { ease: "power2.inOut" } });
      exitRef.current = timeline;
      timeline.addLabel("open", 0)
        .to(stateRef.current, { unfurl: 1, duration: 0.78, ease: "none" }, "open")
        .fromTo(root.querySelector("[data-launch-light]"),
          { opacity: 0, scaleX: 0.68, scaleY: 0.45, y: 0 },
          { opacity: 0.76, scaleX: 1.15, scaleY: 1, duration: 0.35, ease: "power2.out" }, "open")
        .to(root.querySelector("[data-launch-light]"),
          { opacity: 0.65, scaleY: 0.025, y: "-40vh", duration: 0.37, ease: "power2.inOut" }, "open+=0.35")
        .to(root.querySelector("[data-launch-light]"), { opacity: 0, duration: 0.06 }, "open+=0.72")
        .to(root.querySelector("[data-center-stage]"), { opacity: 0, y: -8, duration: 0.24 }, "open+=0.08")
        .to(root.querySelectorAll("[data-top-bar], [data-bottom-bar]"), { opacity: 0, duration: 0.24 }, "open+=0.12");
      return () => { timeline.kill(); exitRef.current = null; };
    }, root);
    return () => media.revert();
  }, { scope: rootRef, dependencies: [launching], revertOnUpdate: true });

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    const scene = createParticleScene(canvas);
    const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finePointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
    const farLayer = root.querySelector<HTMLElement>('[data-intro="bg"]');
    const start = root.querySelector<HTMLAnchorElement>("[data-start-control]");
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
    const startTarget = { x: 0, y: 0 };
    let width = 1;
    let height = 1;
    let elapsed = 0;
    let lastTimestamp = 0;
    let frameId = 0;
    let active = false;
    let contextLost = false;
    let startHovered = false;
    let startFocused = false;
    let attraction = 0;
    let startTrackingUntil = 0;
    let lastAmbientTransform = "";
    let rootLeft = 0;
    let rootTop = 0;

    const suspended = () => stateRef.current.paused || reducedQuery.matches || document.hidden || contextLost;

    function renderScene() {
      const rendered = scene?.render({
        time: elapsed,
        pointerX: pointer.x,
        pointerY: pointer.y,
        attraction,
        targetX: startTarget.x,
        targetY: startTarget.y,
        exit: stateRef.current.unfurl,
        reduced: reducedQuery.matches,
      }) ?? false;
      const ready = String(rendered);
      if (root!.dataset.motionReady !== ready) root!.dataset.motionReady = ready;
    }

    function updateStartTarget() {
      // The START stream aims at the arrow badge, in normalized device coordinates.
      const bounds = root!.getBoundingClientRect();
      const badge = (start?.querySelector("[data-start-badge]") ?? start)?.getBoundingClientRect();
      if (badge) {
        startTarget.x = ((badge.left + badge.width / 2 - bounds.left) / width) * 2 - 1;
        startTarget.y = 1 - ((badge.top + badge.height / 2 - bounds.top) / height) * 2;
      }
    }

    function measure() {
      const bounds = root!.getBoundingClientRect();
      rootLeft = bounds.left;
      rootTop = bounds.top;
      width = root!.clientWidth || window.innerWidth;
      height = root!.clientHeight || window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, width < 768 ? 1.5 : 2);
      scene?.resize(width, height, dpr);
      updateStartTarget();
      root!.dataset.particleCount = String(scene?.particleCount ?? 0);
      renderScene();
    }

    function updatePointerStyles() {
      const x = pointer.x;
      const y = pointer.y;
      // The sheet responds in 3D. Only the ambient light layer shifts in CSS;
      // the heading and the real link remain fixed in the page.
      // Keep per-frame writes on the decorative layer. Inherited CSS variables
      // on the page root forced style recalculation through the whole landing page.
      const transform = `translate3d(${(-x * 10).toFixed(2)}px, ${(-y * 8).toFixed(2)}px, 0)`;
      if (farLayer && transform !== lastAmbientTransform) {
        farLayer.style.transform = transform;
        lastAmbientTransform = transform;
      }
    }

    function tick(timestamp: number) {
      if (!active) return;
      const dt = lastTimestamp ? Math.min((timestamp - lastTimestamp) / 1000, 0.05) : 0;
      lastTimestamp = timestamp;
      elapsed += dt;
      const ease = 1 - Math.exp(-dt * 5);
      pointer.x += (pointer.targetX - pointer.x) * ease;
      pointer.y += (pointer.targetY - pointer.y) * ease;
      const targetAttraction = startHovered || startFocused ? 1 : 0;
      attraction += (targetAttraction - attraction) * (1 - Math.exp(-dt * 6.5));
      // The badge translates on hover; track its rendered position as well as
      // resize changes. Read geometry before writing the ambient transforms.
      if (targetAttraction && !stateRef.current.launching && timestamp < startTrackingUntil) updateStartTarget();
      updatePointerStyles();
      renderScene();
      frameId = window.requestAnimationFrame(tick);
    }

    function syncPlayback() {
      active = !suspended();
      root!.dataset.motionSuspended = String(!active);
      root!.dataset.startActive = String(active && (startHovered || startFocused));
      introRef.current?.paused(!active);
      exitRef.current?.paused(!active);
      window.cancelAnimationFrame(frameId);
      lastTimestamp = 0;
      if (reducedQuery.matches) {
        pointer.x = pointer.y = pointer.targetX = pointer.targetY = 0;
        attraction = 0;
        updatePointerStyles();
        renderScene();
      }
      if (active && scene) frameId = window.requestAnimationFrame(tick);
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!active || !finePointerQuery.matches || event.pointerType === "touch") return;
      pointer.targetX = Math.max(-1, Math.min(1, (event.clientX - rootLeft) / width * 2 - 1));
      pointer.targetY = Math.max(-1, Math.min(1, (event.clientY - rootTop) / height * 2 - 1));
    };
    const resetPointer = () => { pointer.targetX = 0; pointer.targetY = 0; };
    const updateStartState = () => { root.dataset.startActive = String(active && (startHovered || startFocused)); };
    const trackStartTransition = () => { startTrackingUntil = performance.now() + 320; updateStartTarget(); };
    const onStartEnter = () => { if (finePointerQuery.matches) startHovered = true; updateStartState(); trackStartTransition(); };
    const onStartLeave = () => { startHovered = false; updateStartState(); };
    const onStartFocus = () => { startFocused = true; updateStartState(); trackStartTransition(); };
    const onStartBlur = () => { startFocused = false; updateStartState(); };
    const onVisibility = () => {
      if (document.hidden) { resetPointer(); startHovered = false; }
      syncPlayback();
    };
    const onContextLost = () => {
      contextLost = true;
      root.dataset.motionReady = "false";
      syncPlayback();
    };
    const onContextRestored = () => {
      contextLost = false;
      measure();
      syncPlayback();
    };

    measure();
    syncPlaybackRef.current = syncPlayback;
    syncPlayback();
    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(root);
    if (start) resizeObserver.observe(start);
    root.addEventListener("pointermove", onPointerMove, { passive: true });
    root.addEventListener("pointerleave", resetPointer);
    start?.addEventListener("pointerenter", onStartEnter);
    start?.addEventListener("pointerleave", onStartLeave);
    start?.addEventListener("focus", onStartFocus);
    start?.addEventListener("blur", onStartBlur);
    document.addEventListener("visibilitychange", onVisibility);
    reducedQuery.addEventListener("change", syncPlayback);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    return () => {
      active = false;
      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      syncPlaybackRef.current = null;
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerleave", resetPointer);
      start?.removeEventListener("pointerenter", onStartEnter);
      start?.removeEventListener("pointerleave", onStartLeave);
      start?.removeEventListener("focus", onStartFocus);
      start?.removeEventListener("blur", onStartBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      reducedQuery.removeEventListener("change", syncPlayback);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      scene?.dispose();
      delete root.dataset.motionReady;
      delete root.dataset.motionSuspended;
      delete root.dataset.startActive;
      delete root.dataset.particleCount;
      farLayer?.style.removeProperty("transform");
    };
  }, [canvasRef, rootRef]);

  return null;
}
