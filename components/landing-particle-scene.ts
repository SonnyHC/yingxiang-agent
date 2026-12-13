import { createFlowFallback, createFlowRenderer, type FlowRenderer } from "./landing-flow";

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

export function createParticleScene(surface: HTMLElement, hand: HTMLElement) {
  let canvas = document.createElement("canvas");
  let gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    depth: false,
    powerPreference: "low-power",
  });
  let renderer: FlowRenderer;
  try {
    renderer = gl ? createFlowRenderer(gl) : createFlowFallback(canvas);
  } catch {
    // A canvas with a failed WebGL program cannot be reused for a 2D context.
    gl = null;
    canvas = document.createElement("canvas");
    renderer = createFlowFallback(canvas);
  }
  surface.appendChild(canvas);

  let width = 1,
    height = 1,
    span = 1,
    dpr = 1,
    cx = 0,
    cy = 0;
  let last = 0,
    elapsed = 0,
    frameId = 0;
  let paused = false,
    lost = false;
  let launchTime: number | null = null;
  let mx = -200,
    my = -200,
    strength = 0,
    pointer = 0;
  let pan = 0,
    tilt = 0,
    spin = 0,
    dx = 0,
    dy = 0,
    bend = 0,
    lift = 0;
  let drag: { x: number; y: number; time: number; id: number } | null = null;

  function wake() {
    if (!frameId && !document.hidden && !lost) frameId = requestAnimationFrame(frame);
  }

  function measure() {
    const rect = surface.getBoundingClientRect();
    const target = hand.getBoundingClientRect();
    if (!rect.width || !rect.height || !target.width) return;
    width = rect.width;
    height = rect.height;
    span = target.width;
    cx = target.left - rect.left + span / 2;
    cy = target.top - rect.top + span / 2;
    dpr = gl ? Math.min(window.devicePixelRatio || 1, 1.8, Math.sqrt(3100000 / (width * height))) : 1;
    const w = Math.round(width * dpr),
      h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    renderer.resize();
  }

  function draw(now: number) {
    if (lost || document.hidden) return;
    renderer.frame({
      width,
      height,
      span,
      dpr,
      cx,
      cy,
      mx,
      my,
      strength,
      bend,
      lift,
      t: elapsed,
      enter: clamp(elapsed / 1.45),
      fly: launchTime === null ? 0 : clamp((now - launchTime) / 818) ** 2.75,
    });
  }

  function frame(now: number) {
    frameId = 0;
    if (document.hidden || lost) return;
    if (!paused && last && now - last < (gl ? 16 : 44) && launchTime === null) {
      wake();
      return;
    }
    const dt = last ? clamp((now - last) / 1000, 0, 0.15) : 0;
    last = now;
    if (!paused) {
      elapsed += dt;
      if (!drag) {
        pan = clamp(pan + spin * dt, -1, 1) * Math.exp(-dt * 1.82);
        tilt *= Math.exp(-dt * 1.82);
        spin *= Math.exp(-dt * 5);
      }
      const smooth = 1 - Math.exp(-dt * 7);
      bend += (pan + dx - bend) * smooth;
      lift += (tilt + dy - lift) * smooth;
      strength += (pointer - strength) * smooth;
    }
    draw(now);
    if (!paused) wake();
  }

  function move(event: PointerEvent) {
    if (paused || (drag && drag.id !== event.pointerId)) return;
    const bounds = surface.getBoundingClientRect();
    mx = event.clientX - bounds.left;
    my = event.clientY - bounds.top;
    if (drag) {
      const now = performance.now();
      const delta = (4.2 * (mx - drag.x)) / span;
      pan = clamp(pan + delta, -1, 1);
      tilt = clamp(tilt + (2.4 * (my - drag.y)) / span, -1, 1);
      spin = clamp((1000 * delta) / Math.max(12, now - drag.time), -2.5, 2.5);
      drag.x = mx;
      drag.y = my;
      drag.time = now;
    } else if (event.pointerType !== "touch") {
      dx = clamp((mx - cx) / span, -1, 1) * 0.16;
      dy = clamp((cy - my) / span, -1, 1) * 0.1;
      pointer = event.target === hand ? 1 : 0;
    }
  }

  function press(event: PointerEvent) {
    if (event.button !== 0 || drag || paused) return;
    hand.setPointerCapture(event.pointerId);
    move(event);
    drag = { x: mx, y: my, time: performance.now(), id: event.pointerId };
    spin = dx = dy = 0;
    pointer = 1;
  }

  function release() {
    if (drag && performance.now() - drag.time > 80) spin = 0;
    drag = null;
    pointer = dx = dy = 0;
  }

  function sync(reducedMotion: boolean, launching: boolean) {
    paused = reducedMotion;
    if (paused) release();
    if (paused || launching) elapsed = Math.max(1.45, elapsed);
    launchTime = launching ? (launchTime ?? performance.now()) : null;
    measure();
    last = 0;
    draw(performance.now());
    if (!paused) wake();
  }

  function resize() {
    measure();
    wake();
  }
  function visibility() {
    last = 0;
    if (document.hidden || lost) {
      cancelAnimationFrame(frameId);
      frameId = 0;
      release();
    } else resize();
  }
  function onLost(event: Event) {
    event.preventDefault();
    lost = true;
    visibility();
  }
  function onRestore() {
    if (!gl) return;
    renderer.dispose();
    renderer = createFlowRenderer(gl);
    lost = false;
    visibility();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(surface);
  observer.observe(hand);
  hand.addEventListener("pointerdown", press);
  hand.addEventListener("lostpointercapture", release);
  window.addEventListener("pointermove", move, { passive: true });
  document.documentElement.addEventListener("pointerleave", release);
  document.addEventListener("visibilitychange", visibility);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestore);

  return {
    sync,
    dispose() {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      hand.removeEventListener("pointerdown", press);
      hand.removeEventListener("lostpointercapture", release);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", release);
      document.removeEventListener("visibilitychange", visibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestore);
      renderer.dispose();
      canvas.remove();
    },
  };
}
