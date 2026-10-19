"use client";

import { useEffect, useRef, type RefObject } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

type LandingMotionProps = {
  rootRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  paused: boolean;
  startHovered: boolean;
  launching: boolean;
};

type AmbientParticle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  phase: number;
  depth: 0 | 1 | 2; // 0: far-deep, 1: far-mid, 2: near-bokeh
  color: string;
};

type ScanMote = {
  normX: number; // -1 to 1 relative to core radius
  normY: number; // 0 to 1 relative to core height
  radius: number;
  develop: number;
  driftX: number;
  driftY: number;
  color: string;
};

type CursorSpark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  decay: number;
  color: string;
};

const PALETTE = [
  "45, 212, 191",  // brand cyan-teal
  "94, 234, 212",  // bright aqua
  "56, 189, 248",  // sky cyan-blue
  "230, 255, 251", // cold white highlight
];

export default function LandingMotion({
  rootRef,
  canvasRef,
  paused,
  startHovered,
  launching,
}: LandingMotionProps) {
  const stateRef = useRef({
    paused,
    startHovered,
    launching,
    scanNormY: -0.2,
  });

  useEffect(() => {
    stateRef.current.paused = paused;
    stateRef.current.startHovered = startHovered;
    stateRef.current.launching = launching;
  }, [paused, startHovered, launching]);

  // 1. Opening sequence & periodic scan wave via GSAP
  useGSAP(
    () => {
      const root = rootRef.current;
      if (!root) return;

      const slices = gsap.utils.toArray<HTMLElement>("[data-slice-plane]", root);
      const scanBeam = root.querySelector<HTMLElement>("[data-scan-beam]");
      const bgLayer = root.querySelector<HTMLElement>('[data-intro="bg"]');
      const orbitLayer = root.querySelector<HTMLElement>('[data-intro="orbit"]');
      const heroItems = gsap.utils.toArray<HTMLElement>("[data-intro-item]", root);

      const media = gsap.matchMedia();

      media.add("(prefers-reduced-motion: reduce)", () => {
        slices.forEach((slice, idx) => {
          slice.style.setProperty("--slice-develop", idx === 2 ? "0.62" : "0.42");
        });
      });

      media.add("(prefers-reduced-motion: no-preference)", () => {
        const sliceCenters = [0.2, 0.35, 0.5, 0.65, 0.8];
        const updateSliceDevelopment = (beamNorm: number) => {
          stateRef.current.scanNormY = beamNorm;
          slices.forEach((slice, index) => {
            const center = sliceCenters[index] ?? 0.5;
            const dist = (beamNorm - center) / 0.22;
            const intensity = Math.exp(-(dist * dist));
            const clamped = Math.max(0, Math.min(1, intensity));
            slice.style.setProperty("--slice-develop", clamped.toFixed(3));
          });
        };

        // Opening timeline (~1.25s total, overlapping stages, START remains interactive throughout)
        const introTl = gsap.timeline({
          paused: stateRef.current.paused || document.hidden,
        });

        if (bgLayer) {
          introTl.fromTo(
            bgLayer,
            { opacity: 0.18, scale: 1.04 },
            {
              opacity: 1,
              scale: 1,
              duration: 0.55,
              ease: "power2.out",
              clearProps: "transform,opacity",
            },
            0
          );
        }

        if (orbitLayer) {
          introTl.fromTo(
            orbitLayer,
            { opacity: 0, scale: 0.92 },
            {
              opacity: 0.84,
              scale: 1,
              duration: 0.72,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            0.12
          );
        }

        if (slices.length) {
          introTl.fromTo(
            slices,
            { opacity: 0.08 },
            {
              opacity: 1,
              duration: 0.68,
              stagger: 0.07,
              ease: "power2.out",
              clearProps: "opacity",
            },
            0.18
          );
        }

        if (heroItems.length) {
          introTl.fromTo(
            heroItems,
            { opacity: 0.15, y: 14 },
            {
              opacity: 1,
              y: 0,
              duration: 0.62,
              stagger: 0.08,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            0.28
          );
        }

        // Periodic scan loop
        const scanProxy = { progress: -0.15 };
        const scanLoop = gsap.timeline({
          repeat: -1,
          repeatDelay: 0.85,
          paused: stateRef.current.paused || document.hidden,
        });

        if (scanBeam) {
          scanLoop.fromTo(
            scanProxy,
            { progress: -0.15 },
            {
              progress: 1.15,
              duration: 3.4,
              ease: "sine.inOut",
              onUpdate: () => {
                const p = scanProxy.progress;
                gsap.set(scanBeam, {
                  y: `${(p * 100).toFixed(2)}%`,
                  opacity: p < 0 || p > 1 ? 0 : Math.sin(Math.min(1, Math.max(0, p)) * Math.PI),
                });
                updateSliceDevelopment(p);
              },
              onComplete: () => {
                updateSliceDevelopment(-0.3);
              },
            }
          );
        }

        const syncPlayback = () => {
          const shouldPause = stateRef.current.paused || document.hidden;
          scanLoop.paused(shouldPause);
          if (shouldPause) {
            slices.forEach((slice, idx) => {
              slice.style.setProperty("--slice-develop", idx === 2 ? "0.52" : "0.34");
            });
          }
        };

        document.addEventListener("visibilitychange", syncPlayback);
        return () => {
          document.removeEventListener("visibilitychange", syncPlayback);
          introTl.kill();
          scanLoop.kill();
        };
      }, root);

      return () => media.revert();
    },
    { scope: rootRef }
  );

  // 2. React to `paused` toggle in real time
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const slices = root.querySelectorAll<HTMLElement>("[data-slice-plane]");
    if (paused) {
      slices.forEach((slice, idx) => {
        slice.style.setProperty("--slice-develop", idx === 2 ? "0.52" : "0.34");
      });
    }
  }, [paused, rootRef]);

  // 3. Launch transition when START is clicked (~580ms spatial advance + convergence)
  useGSAP(
    () => {
      if (!launching) return;
      const root = rootRef.current;
      if (!root) return;

      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        if (stateRef.current.paused) return;
        const core = root.querySelector<HTMLElement>("[data-imaging-core]");
        const orbit = root.querySelector<HTMLElement>('[data-intro="orbit"]');
        const slices = gsap.utils.toArray<HTMLElement>("[data-slice-plane]", root);
        const centerStage = root.querySelector<HTMLElement>("[data-center-stage]");

        slices.forEach((slice) => {
          slice.style.setProperty("--slice-develop", "0.92");
        });

        const exitTl = gsap.timeline();
        if (orbit) {
          exitTl.to(
            orbit,
            {
              scale: 0.78,
              opacity: 0.95,
              duration: 0.26,
              ease: "power2.in",
            },
            0
          );
          exitTl.to(
            orbit,
            {
              scale: 1.24,
              opacity: 0,
              duration: 0.34,
              ease: "power3.out",
            },
            0.24
          );
        }

        if (core) {
          exitTl.to(
            core,
            {
              scale: 1.16,
              opacity: 0,
              duration: 0.56,
              ease: "power2.inOut",
            },
            0.04
          );
        }

        if (centerStage) {
          exitTl.to(
            centerStage,
            {
              scale: 1.04,
              opacity: 0,
              duration: 0.44,
              ease: "power2.in",
            },
            0.12
          );
        }
      }, root);

      return () => media.revert();
    },
    { scope: rootRef, dependencies: [launching] }
  );

  // 4. Multi-depth Canvas particle system & pointer parallax
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const isMobile = () => width < 768;

    const ambientParticles: AmbientParticle[] = [];
    const scanMotes: ScanMote[] = [];
    const cursorSparks: CursorSpark[] = [];

    // Deterministic pseudo-random helper so particles are well-distributed
    let seed = 4219;
    const nextRand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const initParticles = () => {
      ambientParticles.length = 0;
      scanMotes.length = 0;

      const count = isMobile() ? 22 : 56;
      for (let i = 0; i < count; i++) {
        const tierRoll = nextRand();
        const depth: 0 | 1 | 2 = tierRoll < 0.52 ? 0 : tierRoll < 0.88 ? 1 : 2;
        const speedMult = depth === 0 ? 0.14 : depth === 1 ? 0.28 : 0.44;
        const radius =
          depth === 0
            ? 0.7 + nextRand() * 0.6
            : depth === 1
              ? 1.1 + nextRand() * 0.85
              : 2.2 + nextRand() * 1.6;
        const baseAlpha =
          depth === 0
            ? 0.14 + nextRand() * 0.18
            : depth === 1
              ? 0.22 + nextRand() * 0.24
              : 0.12 + nextRand() * 0.14;

        ambientParticles.push({
          x: nextRand() * width,
          y: nextRand() * height,
          vx: (nextRand() - 0.5) * speedMult,
          vy: (nextRand() - 0.5) * speedMult - 0.05 * speedMult,
          radius,
          baseAlpha,
          phase: nextRand() * Math.PI * 2,
          depth,
          color: PALETTE[i % PALETTE.length],
        });
      }

      const moteCount = isMobile() ? 14 : 30;
      for (let i = 0; i < moteCount; i++) {
        const angle = nextRand() * Math.PI * 2;
        const dist = 0.22 + nextRand() * 0.72;
        scanMotes.push({
          normX: Math.cos(angle) * dist,
          normY: 0.12 + nextRand() * 0.76,
          radius: 1.0 + nextRand() * 1.3,
          develop: 0,
          driftX: (nextRand() - 0.5) * 6,
          driftY: (nextRand() - 0.5) * 6,
          color: PALETTE[(i + 1) % PALETTE.length],
        });
      }
    };

    const resize = () => {
      width = root.clientWidth || window.innerWidth;
      height = root.clientHeight || window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initParticles();
    };

    resize();

    // Pointer tracking for parallax & subtle cursor particles
    const pointer = {
      targetNormX: 0,
      targetNormY: 0,
      curNormX: 0,
      curNormY: 0,
      x: width * 0.5,
      y: height * 0.5,
      lastSpawnX: width * 0.5,
      lastSpawnY: height * 0.5,
    };

    const onPointerMove = (e: PointerEvent) => {
      if (reducedMotionQuery.matches || stateRef.current.paused) return;
      const rect = root.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      pointer.x = px;
      pointer.y = py;
      pointer.targetNormX = (px / Math.max(1, width) - 0.5) * 2;
      pointer.targetNormY = (py / Math.max(1, height) - 0.5) * 2;

      root.style.setProperty("--cursor-x", `${px.toFixed(1)}px`);
      root.style.setProperty("--cursor-y", `${py.toFixed(1)}px`);
      root.style.setProperty("--cursor-alpha", "1");

      // Spawn a subtle ephemeral particle when cursor moves a threshold distance
      const dx = px - pointer.lastSpawnX;
      const dy = py - pointer.lastSpawnY;
      if (dx * dx + dy * dy > 320 && !isMobile()) {
        pointer.lastSpawnX = px;
        pointer.lastSpawnY = py;
        if (cursorSparks.length >= 26) cursorSparks.shift();
        cursorSparks.push({
          x: px + (nextRand() - 0.5) * 14,
          y: py + (nextRand() - 0.5) * 14,
          vx: dx * 0.025 + (nextRand() - 0.5) * 0.4,
          vy: dy * 0.025 - 0.25,
          radius: 1.0 + nextRand() * 1.2,
          alpha: 0.52,
          decay: 0.014 + nextRand() * 0.01,
          color: PALETTE[cursorSparks.length % PALETTE.length],
        });
      }
    };

    const onPointerLeave = () => {
      pointer.targetNormX = 0;
      pointer.targetNormY = 0;
      root.style.setProperty("--cursor-alpha", "0");
    };

    let rafId = 0;
    let tick = 0;

    const renderFrame = (staticOnly = false) => {
      ctx.clearRect(0, 0, width, height);
      tick += 0.016;

      // Smoothly damp parallax variables
      if (!staticOnly) {
        pointer.curNormX += (pointer.targetNormX - pointer.curNormX) * 0.065;
        pointer.curNormY += (pointer.targetNormY - pointer.curNormY) * 0.065;

        const nx = pointer.curNormX;
        const ny = pointer.curNormY;
        root.style.setProperty("--parallax-far-x", `${(-nx * 8).toFixed(2)}px`);
        root.style.setProperty("--parallax-far-y", `${(-ny * 6).toFixed(2)}px`);
        root.style.setProperty("--parallax-mid-x", `${(-nx * 18).toFixed(2)}px`);
        root.style.setProperty("--parallax-mid-y", `${(-ny * 14).toFixed(2)}px`);
        root.style.setProperty("--parallax-near-x", `${(-nx * 30).toFixed(2)}px`);
        root.style.setProperty("--parallax-near-y", `${(-ny * 22).toFixed(2)}px`);
        root.style.setProperty("--tilt-x", `${(ny * 4.2).toFixed(2)}deg`);
        root.style.setProperty("--tilt-y", `${(-nx * 5.2).toFixed(2)}deg`);
      }

      const centerX = width * 0.5;
      const centerY = height * 0.52;
      const attractActive = stateRef.current.startHovered || stateRef.current.launching;
      const attractStrength = stateRef.current.launching ? 0.048 : stateRef.current.startHovered ? 0.012 : 0;

      // 1. Render multi-tier ambient particles
      for (let i = 0; i < ambientParticles.length; i++) {
        const p = ambientParticles[i];
        if (!staticOnly) {
          p.x += p.vx;
          p.y += p.vy;

          // Gentle convergence around START when hovered/focused or launching
          if (attractActive) {
            const dx = centerX - p.x;
            const dy = centerY - p.y;
            const distSq = dx * dx + dy * dy;
            const maxRadius = stateRef.current.launching ? 520 : 280;
            if (distSq < maxRadius * maxRadius && distSq > 144) {
              p.x += dx * attractStrength;
              p.y += dy * attractStrength;
            }
          }

          if (p.x < -10) p.x = width + 10;
          else if (p.x > width + 10) p.x = -10;
          if (p.y < -10) p.y = height + 10;
          else if (p.y > height + 10) p.y = -10;
        }

        const pulse = staticOnly ? 1 : 0.78 + 0.22 * Math.sin(tick * 1.6 + p.phase);
        const alpha = p.baseAlpha * pulse;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.color}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // 2. Render mid-field scan-developed contour motes
      const coreRadius = Math.min(width * 0.36, 320);
      const coreTop = height * 0.16;
      const coreHeight = height * 0.68;
      const beamNorm = stateRef.current.scanNormY;

      for (let i = 0; i < scanMotes.length; i++) {
        const m = scanMotes[i];
        if (!staticOnly) {
          const dist = Math.abs(beamNorm - m.normY);
          if (dist < 0.09) {
            m.develop = Math.min(1, m.develop + 0.22);
          } else {
            m.develop *= 0.962;
          }
        } else {
          m.develop = 0.35;
        }

        if (m.develop > 0.03) {
          const mx = centerX + m.normX * coreRadius + Math.sin(tick + i) * m.driftX;
          const my = coreTop + m.normY * coreHeight + Math.cos(tick + i) * m.driftY;
          const alpha = m.develop * 0.78;
          ctx.beginPath();
          ctx.arc(mx, my, m.radius + m.develop * 0.8, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${m.color}, ${alpha.toFixed(3)})`;
          ctx.fill();
        }
      }

      // 3. Render cursor-local ephemeral particles
      if (!staticOnly) {
        for (let i = cursorSparks.length - 1; i >= 0; i--) {
          const s = cursorSparks[i];
          s.x += s.vx;
          s.y += s.vy;
          s.alpha -= s.decay;
          if (s.alpha <= 0.01) {
            cursorSparks.splice(i, 1);
            continue;
          }
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${s.color}, ${s.alpha.toFixed(3)})`;
          ctx.fill();
        }
      }
    };

    const loop = () => {
      if (reducedMotionQuery.matches || stateRef.current.paused || document.hidden) {
        renderFrame(true);
        return;
      }
      renderFrame(false);
      rafId = window.requestAnimationFrame(loop);
    };

    const syncLoopState = () => {
      window.cancelAnimationFrame(rafId);
      if (reducedMotionQuery.matches || stateRef.current.paused || document.hidden) {
        renderFrame(true);
      } else {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    syncLoopState();

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);
    document.addEventListener("visibilitychange", syncLoopState);
    reducedMotionQuery.addEventListener("change", syncLoopState);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      document.removeEventListener("visibilitychange", syncLoopState);
      reducedMotionQuery.removeEventListener("change", syncLoopState);
    };
  }, [canvasRef, rootRef, paused]);

  return null;
}
