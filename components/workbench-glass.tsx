"use client";

import { useEffect, useRef, type RefObject } from "react";

type Props = { rootRef: RefObject<HTMLDivElement | null> };
type Rim = {
  frame: HTMLElement;
  lights: HTMLElement[];
  surfaces: HTMLElement[];
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  visible: boolean;
};

/** Decoration is clipped to the rim, so a highlight cannot wash over an image. */
export function ModuleGlassLight() {
  return <>
    <div className="module-glass-light module-glass-light-soft" aria-hidden="true"><span/></div>
    <div className="module-glass-light module-glass-light-edge" aria-hidden="true"><span/></div>
  </>;
}

export function WorkbenchEntryLight() {
  return <div className="workbench-entry-light" aria-hidden="true"><span/></div>;
}

export function WorkbenchNavLight() {
  return <span className="workbench-nav-light" aria-hidden="true"/>;
}

/**
 * Event-driven glass: only decoration moves. Pointer tracking settles and stops;
 * observers follow the existing navigation semantics instead of owning them.
 */
export default function WorkbenchGlass({ rootRef }: Props) {
  const arrivalRef = useRef<boolean | null>(null);

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const root: HTMLDivElement = element;
    const doc = root.ownerDocument;
    const pointerMedia = window.matchMedia("(hover: hover) and (pointer: fine)");
    const motionMedia = window.matchMedia("(prefers-reduced-motion: no-preference)");
    const rims: Rim[] = [...root.querySelectorAll<HTMLElement>(".module-frame")].map(frame => ({
      frame,
      lights: [...frame.querySelectorAll<HTMLElement>(".module-glass-light")],
      surfaces: [...frame.querySelectorAll<HTMLElement>(".module-glass-light > span")],
      x: 0, y: 0, targetX: 0, targetY: 0, visible: false,
    }));
    const nav = root.querySelector<HTMLElement>(".workbench-section-nav");
    const indicator = nav?.querySelector<HTMLElement>(".workbench-nav-light");
    let trackingFrame = 0;
    let navFrame = 0;
    let disposed = false;
    let keyboard = false;
    let lastTrackingTime = 0;
    let lastNavPose = "";
    let arrivalAnimation: Animation | undefined;
    const canTrack = () => pointerMedia.matches && motionMedia.matches && !doc.hidden && !keyboard;

    function hideRims() {
      cancelAnimationFrame(trackingFrame);
      trackingFrame = 0;
      lastTrackingTime = 0;
      for (const rim of rims) {
        rim.visible = false;
        for (const light of rim.lights) light.style.opacity = "0";
      }
    }

    function renderPointer(time: number) {
      trackingFrame = 0;
      if (disposed || !canTrack()) return;
      const elapsed = lastTrackingTime ? Math.min(40, time - lastTrackingTime) : 16.67;
      lastTrackingTime = time;
      const follow = 1 - Math.exp(-elapsed / 45);
      let unsettled = false;
      for (const rim of rims) {
        if (!rim.visible) continue;
        rim.x += (rim.targetX - rim.x) * follow;
        rim.y += (rim.targetY - rim.y) * follow;
        if (Math.abs(rim.targetX - rim.x) + Math.abs(rim.targetY - rim.y) > .25) unsettled = true;
        const transform = `translate3d(${rim.x.toFixed(2)}px, ${rim.y.toFixed(2)}px, 0)`;
        for (const surface of rim.surfaces) surface.style.transform = transform;
      }
      if (unsettled) trackingFrame = requestAnimationFrame(renderPointer);
      else lastTrackingTime = 0;
    }

    function onPointerMove(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      keyboard = false;
      root.removeAttribute("data-glass-keyboard");
      if (!canTrack()) return;
      const target = event.target instanceof Element ? event.target.closest(".module-frame") : null;
      const rim = rims.find(entry => entry.frame === target);
      if (!rim) { hideRims(); return; }
      const bounds = rim.frame.getBoundingClientRect();
      rim.targetX = event.clientX - bounds.left;
      rim.targetY = event.clientY - bounds.top;
      for (const other of rims) {
        if (other === rim) continue;
        other.visible = false;
        for (const light of other.lights) light.style.opacity = "0";
      }
      if (!rim.visible) {
        rim.x = rim.targetX;
        rim.y = rim.targetY;
        rim.visible = true;
        for (const light of rim.lights) light.style.opacity = "1";
      }
      if (!trackingFrame) trackingFrame = requestAnimationFrame(renderPointer);
    }

    function positionNavigation() {
      navFrame = 0;
      if (disposed || doc.hidden || !nav || !indicator) return;
      const selected = nav.querySelector<HTMLElement>('a[aria-current="step"]');
      if (!selected) return;
      const x = selected.offsetLeft;
      const y = selected.offsetTop;
      const width = selected.offsetWidth;
      const height = selected.offsetHeight;
      const pose = `${x},${y},${width},${height}`;
      if (pose === lastNavPose) return;
      lastNavPose = pose;
      // The fixed-width decoration scales; navigation labels never do.
      indicator.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(${width / 100})`;
      indicator.style.height = `${height}px`;
      nav.dataset.glassNavReady = "true";
    }

    function scheduleNavigation() {
      if (!navFrame && !doc.hidden) navFrame = requestAnimationFrame(positionNavigation);
    }

    function onKeyboard(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      keyboard = true;
      root.dataset.glassKeyboard = "true";
      hideRims();
    }

    function onPointerDown(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      keyboard = false;
      root.removeAttribute("data-glass-keyboard");
    }

    function syncPreferences() {
      root.dataset.glassPaused = String(doc.hidden || !motionMedia.matches);
      if (!canTrack()) hideRims();
      if (doc.hidden) {
        cancelAnimationFrame(navFrame);
        navFrame = 0;
        arrivalAnimation?.cancel();
      } else scheduleNavigation();
      if (!motionMedia.matches) arrivalAnimation?.cancel();
    }

    const navigationObserver = nav ? new MutationObserver(scheduleNavigation) : null;
    navigationObserver?.observe(nav!, { subtree: true, attributes: true, attributeFilter: ["aria-current"] });
    const resizeObserver = nav && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(scheduleNavigation) : null;
    if (nav) {
      resizeObserver?.observe(nav);
      nav.querySelectorAll("a").forEach(link => resizeObserver?.observe(link));
    }
    root.addEventListener("pointermove", onPointerMove, { passive: true });
    root.addEventListener("pointerleave", hideRims);
    root.addEventListener("pointerdown", onPointerDown, { passive: true });
    doc.addEventListener("keydown", onKeyboard, true);
    doc.addEventListener("visibilitychange", syncPreferences);
    pointerMedia.addEventListener("change", syncPreferences);
    motionMedia.addEventListener("change", syncPreferences);
    // A stationary pointer must not leave a light floating over scrolled content.
    window.addEventListener("scroll", hideRims, { passive: true });
    window.addEventListener("resize", scheduleNavigation, { passive: true });
    void doc.fonts.ready.then(() => { if (!disposed) scheduleNavigation(); });
    positionNavigation();
    syncPreferences();

    if (arrivalRef.current === null) {
      try {
        const stored = sessionStorage.getItem("landing-workbench-light");
        sessionStorage.removeItem("landing-workbench-light");
        const age = stored ? Date.now() - Number(stored) : Number.POSITIVE_INFINITY;
        arrivalRef.current = Number.isFinite(age) && age >= 0 && age < 5000;
      } catch {
        arrivalRef.current = false;
      }
    }
    const arrival = root.querySelector<HTMLElement>(".workbench-entry-light");
    if (arrival && arrivalRef.current && motionMedia.matches && !doc.hidden) {
      arrivalAnimation = arrival.animate([
        { opacity: 0, transform: "scaleX(.36)" },
        { opacity: .95, transform: "scaleX(.72)", offset: .2 },
        { opacity: .68, transform: "scaleX(1)", offset: .6 },
        { opacity: 0, transform: "scaleX(1)" },
      ], { duration: 820, easing: "cubic-bezier(.23, 1, .32, 1)" });
    }

    return () => {
      disposed = true;
      hideRims();
      cancelAnimationFrame(navFrame);
      arrivalAnimation?.cancel();
      navigationObserver?.disconnect();
      resizeObserver?.disconnect();
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerleave", hideRims);
      root.removeEventListener("pointerdown", onPointerDown);
      doc.removeEventListener("keydown", onKeyboard, true);
      doc.removeEventListener("visibilitychange", syncPreferences);
      pointerMedia.removeEventListener("change", syncPreferences);
      motionMedia.removeEventListener("change", syncPreferences);
      window.removeEventListener("scroll", hideRims);
      window.removeEventListener("resize", scheduleNavigation);
      root.removeAttribute("data-glass-keyboard");
      root.removeAttribute("data-glass-paused");
      nav?.removeAttribute("data-glass-nav-ready");
      indicator?.style.removeProperty("transform");
      indicator?.style.removeProperty("height");
      for (const rim of rims) {
        rim.lights.forEach(light => light.style.removeProperty("opacity"));
        rim.surfaces.forEach(surface => surface.style.removeProperty("transform"));
      }
    };
  }, [rootRef]);

  return null;
}
