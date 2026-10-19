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

type FlowParticle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  baseAlpha: number;
  phase: number;
  depth: 0 | 1 | 2; // 0: far-deep, 1: mid-constellation, 2: near-bokeh
  color: string;
};

type ScanMote = {
  normX: number;
  normY: number;
  radius: number;
  develop: number;
  phase: number;
  color: string;
};

type ScanRipple = {
  radius: number;
  maxRadius: number;
  alpha: number;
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

// Refined PACS darkroom palette: radiograph silver-white, glacial ice-blue, sky blue, soft mineral celadon
const PALETTE = [
  "241, 245, 249", // silver white
  "186, 230, 253", // glacial ice blue
  "125, 211, 252", // soft sky cyan
  "94, 234, 212",  // mineral celadon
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
          slice.style.setProperty("--slice-wave-y", "0px");
          slice.style.setProperty("--slice-wave-z", "0px");
          slice.style.setProperty("--slice-wave-rot", "0deg");
        });
      });

      media.add("(prefers-reduced-motion: no-preference)", () => {
        // Opening timeline (~1.2s total, overlapping stages, START remains interactive throughout)
        const introTl = gsap.timeline({
          paused: stateRef.current.paused || document.hidden,
        });

        if (bgLayer) {
          introTl.fromTo(
            bgLayer,
            { opacity: 0.2, scale: 1.04 },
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
              opacity: 0.78,
              scale: 1,
              duration: 0.72,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            0.1
          );
        }

        if (slices.length) {
          introTl.fromTo(
            slices,
            { opacity: 0.08 },
            {
              opacity: 1,
              duration: 0.7,
              stagger: 0.07,
              ease: "power2.out",
              clearProps: "opacity",
            },
            0.16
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
            0.26
          );
        }

        // Periodic scan sweep loop
        const scanProxy = { progress: -0.15 };
        const scanLoop = gsap.timeline({
          repeat: -1,
          repeatDelay: 0.55,
          paused: stateRef.current.paused || document.hidden,
        });

        if (scanBeam) {
          scanLoop.fromTo(
            scanProxy,
            { progress: -0.15 },
            {
              progress: 1.15,
              duration: 3.2,
              ease: "sine.inOut",
              onUpdate: () => {
                const p = scanProxy.progress;
                stateRef.current.scanNormY = p;
                gsap.set(scanBeam, {
                  y: `${(p * 100).toFixed(2)}%`,
                  opacity: p < 0 || p > 1 ? 0 : Math.sin(Math.min(1, Math.max(0, p)) * Math.PI),
                });
              },
              onComplete: () => {
                stateRef.current.scanNormY = -0.25;
              },
            }
          );
        }

        const syncPlayback = () => {
          const shouldPause = stateRef.current.paused || document.hidden;
          scanLoop.paused(shouldPause);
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

  // 2. Launch transition when START is clicked (~560ms spatial advance + convergence)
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
          slice.style.setProperty("--slice-develop", "0.95");
        });

        const exitTl = gsap.timeline();
        if (orbit) {
          exitTl.to(
            orbit,
            {
              scale: 0.84,
              opacity: 0.92,
              duration: 0.24,
              ease: "power2.in",
            },
            0
          );
          exitTl.to(
            orbit,
            {
              scale: 1.22,
              opacity: 0,
              duration: 0.34,
              ease: "power3.out",
            },
            0.22
          );
        }

        if (core) {
          exitTl.to(
            core,
            {
              scale: 1.15,
              opacity: 0,
              duration: 0.54,
              ease: "power2.inOut",
            },
            0.04
          );
        }

        if (centerStage) {
          exitTl.to(
            centerStage,
            {
              scale: 1.03,
              opacity: 0,
              duration: 0.42,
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

  // 3. Autonomous 3D slice wave choreography + Flow-Field Canvas + Topological Filaments + Parallax
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const slices = Array.from(root.querySelectorAll<HTMLElement>("[data-slice-plane]"));
    const sliceCenters = [0.18, 0.34, 0.5, 0.66, 0.82];

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const isMobile = () => width < 768;

    const flowParticles: FlowParticle[] = [];
    const scanMotes: ScanMote[] = [];
    const ripples: ScanRipple[] = [];
    const cursorSparks: CursorSpark[] = [];

    let seed = 7331;
    const nextRand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const initScene = () => {
      flowParticles.length = 0;
      scanMotes.length = 0;
      ripples.length = 0;

      const count = isMobile() ? 28 : 64;
      for (let i = 0; i < count; i++) {
        const roll = nextRand();
        const depth: 0 | 1 | 2 = roll < 0.42 ? 0 : roll < 0.86 ? 1 : 2;
        const speedMult = depth === 0 ? 0.28 : depth === 1 ? 0.48 : 0.68;
        const radius =
          depth === 0
            ? 0.8 + nextRand() * 0.7
            : depth === 1
              ? 1.3 + nextRand() * 1.1
              : 2.6 + nextRand() * 1.8;
        const baseAlpha =
          depth === 0
            ? 0.16 + nextRand() * 0.2
            : depth === 1
              ? 0.28 + nextRand() * 0.28
              : 0.14 + nextRand() * 0.16;

        flowParticles.push({
          x: nextRand() * width,
          y: nextRand() * height,
          vx: (nextRand() - 0.5) * speedMult,
          vy: -0.18 * speedMult + (nextRand() - 0.5) * speedMult * 0.6,
          radius,
          baseAlpha,
          phase: nextRand() * Math.PI * 2,
          depth,
          color: PALETTE[i % PALETTE.length],
        });
      }

      const moteCount = isMobile() ? 16 : 34;
      for (let i = 0; i < moteCount; i++) {
        const angle = nextRand() * Math.PI * 2;
        const dist = 0.18 + nextRand() * 0.76;
        scanMotes.push({
          normX: Math.cos(angle) * dist,
          normY: 0.1 + nextRand() * 0.8,
          radius: 1.1 + nextRand() * 1.4,
          develop: 0.2,
          phase: nextRand() * Math.PI * 2,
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
      initScene();
    };

    resize();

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

      const dx = px - pointer.lastSpawnX;
      const dy = py - pointer.lastSpawnY;
      if (dx * dx + dy * dy > 360 && !isMobile()) {
        pointer.lastSpawnX = px;
        pointer.lastSpawnY = py;
        if (cursorSparks.length >= 24) cursorSparks.shift();
        cursorSparks.push({
          x: px + (nextRand() - 0.5) * 14,
          y: py + (nextRand() - 0.5) * 14,
          vx: dx * 0.022 + (nextRand() - 0.5) * 0.35,
          vy: dy * 0.022 - 0.22,
          radius: 1.0 + nextRand() * 1.1,
          alpha: 0.46,
          decay: 0.015 + nextRand() * 0.01,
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
    let lastRippleTime = 0;

    // Draw autonomous volumetric light ribbons in background
    const drawVolumetricWaves = (t: number) => {
      const ribbons = isMobile() ? 2 : 3;
      for (let r = 0; r < ribbons; r++) {
        ctx.beginPath();
        const baseY = height * (0.32 + r * 0.18);
        const amp = (28 + r * 14) * (isMobile() ? 0.65 : 1);
        const freq = 0.0022 + r * 0.0006;
        const speed = t * (0.55 + r * 0.18) + r * 2.1;

        for (let x = 0; x <= width; x += 24) {
          const y =
            baseY +
            Math.sin(x * freq + speed) * amp +
            Math.cos(x * freq * 0.55 - speed * 0.7) * (amp * 0.45);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        const alpha = r === 1 ? 0.065 : 0.042;
        ctx.strokeStyle =
          r % 2 === 0
            ? `rgba(186, 230, 253, ${alpha})`
            : `rgba(94, 234, 212, ${alpha})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    };

    const renderFrame = (staticOnly = false) => {
      ctx.clearRect(0, 0, width, height);
      tick += 0.016;

      const centerX = width * 0.5;
      const centerY = height * 0.5;
      const beamNorm = stateRef.current.scanNormY;

      // 1. Autonomous 3D slice wave undulation + scan development + figure-8 orbital sway
      if (!staticOnly) {
        pointer.curNormX += (pointer.targetNormX - pointer.curNormX) * 0.06;
        pointer.curNormY += (pointer.targetNormY - pointer.curNormY) * 0.06;

        // Autonomous gentle figure-8 camera breath even when mouse is completely still
        const autoSwayX = Math.sin(tick * 0.52) * 0.36;
        const autoSwayY = Math.cos(tick * 0.38) * 0.32;
        const combinedX = pointer.curNormX + autoSwayX;
        const combinedY = pointer.curNormY + autoSwayY;

        root.style.setProperty("--parallax-far-x", `${(-combinedX * 8).toFixed(2)}px`);
        root.style.setProperty("--parallax-far-y", `${(-combinedY * 6).toFixed(2)}px`);
        root.style.setProperty("--parallax-mid-x", `${(-combinedX * 16).toFixed(2)}px`);
        root.style.setProperty("--parallax-mid-y", `${(-combinedY * 12).toFixed(2)}px`);
        root.style.setProperty("--parallax-near-x", `${(-combinedX * 26).toFixed(2)}px`);
        root.style.setProperty("--parallax-near-y", `${(-combinedY * 18).toFixed(2)}px`);
        root.style.setProperty("--tilt-x", `${(combinedY * 4.8).toFixed(2)}deg`);
        root.style.setProperty("--tilt-y", `${(-combinedX * 5.8).toFixed(2)}deg`);

        // Continuous 3D wave across the 5 radiograph glass slices
        slices.forEach((slice, idx) => {
          const center = sliceCenters[idx] ?? 0.5;
          const dist = (beamNorm - center) / 0.24;
          const scanPulse = Math.exp(-(dist * dist));
          const harmonicBreath = 0.22 + 0.14 * Math.sin(tick * 1.3 - idx * 0.85);
          const develop = Math.max(0.18, Math.min(1, harmonicBreath + scanPulse * 0.78));

          const waveY = Math.sin(tick * 1.15 - idx * 0.75) * 11;
          const waveZ = Math.cos(tick * 0.95 - idx * 0.65) * 16 + scanPulse * 18;
          const waveRot = Math.sin(tick * 0.72 + idx * 0.9) * 2.2;

          slice.style.setProperty("--slice-develop", develop.toFixed(3));
          slice.style.setProperty("--slice-wave-y", `${waveY.toFixed(2)}px`);
          slice.style.setProperty("--slice-wave-z", `${waveZ.toFixed(2)}px`);
          slice.style.setProperty("--slice-wave-rot", `${waveRot.toFixed(2)}deg`);
        });

        // Periodically emit an autonomous radial imaging ripple from the core
        if (tick - lastRippleTime > 3.2 && ripples.length < 3) {
          lastRippleTime = tick;
          ripples.push({
            radius: 36,
            maxRadius: Math.min(width, height) * 0.44,
            alpha: 0.24,
          });
        }
      } else {
        slices.forEach((slice, idx) => {
          slice.style.setProperty("--slice-develop", idx === 2 ? "0.55" : "0.35");
          slice.style.setProperty("--slice-wave-y", "0px");
          slice.style.setProperty("--slice-wave-z", "0px");
          slice.style.setProperty("--slice-wave-rot", "0deg");
        });
      }

      // 2. Draw autonomous background volumetric waves
      drawVolumetricWaves(tick);

      // 3. Draw expanding radial scan ripples
      if (!staticOnly) {
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          rp.radius += 1.85;
          const progress = rp.radius / rp.maxRadius;
          rp.alpha = Math.max(0, (1 - progress) * 0.18);
          if (progress >= 1) {
            ripples.splice(i, 1);
            continue;
          }
          ctx.beginPath();
          ctx.arc(centerX, centerY, rp.radius, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(186, 230, 253, ${rp.alpha.toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // 4. Update & render autonomous flow-field particles + constellation filaments
      const attractActive = stateRef.current.startHovered || stateRef.current.launching;
      const attractStrength = stateRef.current.launching ? 0.045 : stateRef.current.startHovered ? 0.01 : 0;
      const midParticles: FlowParticle[] = [];

      for (let i = 0; i < flowParticles.length; i++) {
        const p = flowParticles[i];
        if (!staticOnly) {
          // Organic curl/flow field so particles glide gracefully on their own
          const flowAngle =
            Math.sin(p.x * 0.0035 + tick * 0.45) +
            Math.cos(p.y * 0.0035 - tick * 0.38);
          const flowPush = p.depth === 0 ? 0.06 : p.depth === 1 ? 0.12 : 0.16;
          p.x += p.vx + Math.cos(flowAngle) * flowPush;
          p.y += p.vy + Math.sin(flowAngle) * flowPush;

          if (attractActive) {
            const dx = centerX - p.x;
            const dy = centerY - p.y;
            const distSq = dx * dx + dy * dy;
            const maxR = stateRef.current.launching ? 520 : 260;
            if (distSq < maxR * maxR && distSq > 100) {
              p.x += dx * attractStrength;
              p.y += dy * attractStrength;
            }
          }

          if (p.x < -16) p.x = width + 16;
          else if (p.x > width + 16) p.x = -16;
          if (p.y < -16) p.y = height + 16;
          else if (p.y > height + 16) p.y = -16;
        }

        if (p.depth === 1) midParticles.push(p);

        const pulse = staticOnly ? 1 : 0.72 + 0.28 * Math.sin(tick * 1.8 + p.phase);
        const alpha = p.baseAlpha * pulse;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.color}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // Draw fine optical constellation filaments between nearby mid-field particles
      const maxConnectDist = isMobile() ? 88 : 112;
      const maxConnectSq = maxConnectDist * maxConnectDist;
      for (let i = 0; i < midParticles.length; i++) {
        const a = midParticles[i];
        for (let j = i + 1; j < midParticles.length; j++) {
          const b = midParticles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < maxConnectSq) {
            const ratio = 1 - Math.sqrt(dSq) / maxConnectDist;
            const lineAlpha = ratio * 0.11;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(186, 230, 253, ${lineAlpha.toFixed(3)})`;
            ctx.lineWidth = 0.75;
            ctx.stroke();
          }
        }
      }

      // 5. Render mid-field scan-developed contour motes
      const coreRadius = Math.min(width * 0.36, 330);
      const coreTop = height * 0.15;
      const coreHeight = height * 0.7;

      for (let i = 0; i < scanMotes.length; i++) {
        const m = scanMotes[i];
        if (!staticOnly) {
          const dist = Math.abs(beamNorm - m.normY);
          if (dist < 0.1) {
            m.develop = Math.min(1, m.develop + 0.2);
          } else {
            const ambientGlow = 0.18 + 0.1 * Math.sin(tick * 1.4 + m.phase);
            m.develop = Math.max(ambientGlow, m.develop * 0.965);
          }
        } else {
          m.develop = 0.32;
        }

        const mx = centerX + m.normX * coreRadius + Math.sin(tick * 0.9 + m.phase) * 9;
        const my = coreTop + m.normY * coreHeight + Math.cos(tick * 0.85 + m.phase) * 9;
        const alpha = m.develop * 0.72;
        ctx.beginPath();
        ctx.arc(mx, my, m.radius + m.develop * 0.7, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${m.color}, ${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // 6. Render cursor-local ephemeral particles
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
