"use client";

import { useEffect, useRef, type RefObject } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

type LandingMotionProps = {
  rootRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  paused: boolean;
  launching: boolean;
};

type RibbonSpec = {
  period: number; // 10s - 18s staggered periods
  phaseOffset: number;
  widthTop: number;
  widthBottom: number;
  fillStart: string;
  fillMid: string;
  fillEnd: string;
  edgeColor: string;
  glintSpeed: number;
  side: "left" | "right" | "lower";
};

const RIBBONS: RibbonSpec[] = [
  {
    // Left-to-bottom sweeping translucent jade-white glass ribbon (~11.5s cycle)
    period: 11.5,
    phaseOffset: 0.4,
    widthTop: 150,
    widthBottom: 230,
    fillStart: "rgba(255, 255, 255, 0.56)",
    fillMid: "rgba(182, 232, 218, 0.36)",
    fillEnd: "rgba(232, 246, 242, 0.08)",
    edgeColor: "rgba(255, 255, 255, 0.92)",
    glintSpeed: 0.11,
    side: "left",
  },
  {
    // Right-to-lower-left sweeping translucent ice-blue glass ribbon (~15.5s cycle)
    period: 15.5,
    phaseOffset: 2.3,
    widthTop: 165,
    widthBottom: 245,
    fillStart: "rgba(255, 255, 255, 0.52)",
    fillMid: "rgba(186, 224, 248, 0.34)",
    fillEnd: "rgba(220, 240, 252, 0.08)",
    edgeColor: "rgba(255, 255, 255, 0.88)",
    glintSpeed: 0.085,
    side: "right",
  },
  {
    // Lower cradle silk-glass ribbon (~13.5s cycle)
    period: 13.5,
    phaseOffset: 4.1,
    widthTop: 130,
    widthBottom: 195,
    fillStart: "rgba(230, 247, 242, 0.42)",
    fillMid: "rgba(255, 255, 255, 0.58)",
    fillEnd: "rgba(176, 226, 214, 0.12)",
    edgeColor: "rgba(255, 255, 255, 0.94)",
    glintSpeed: 0.095,
    side: "lower",
  },
];

export default function LandingMotion({
  rootRef,
  canvasRef,
  paused,
  launching,
}: LandingMotionProps) {
  const stateRef = useRef({
    paused,
    launching,
    unfurlProgress: 0,
  });

  useEffect(() => {
    stateRef.current.paused = paused;
    stateRef.current.launching = launching;
  }, [paused, launching]);

  // 1. Layered Entrance (0.8s - 1.1s) via GSAP
  useGSAP(
    () => {
      const root = rootRef.current;
      if (!root) return;

      const bgLayer = root.querySelector<HTMLElement>('[data-intro="bg"]');
      const midLayer = root.querySelector<HTMLElement>('[data-intro="mid"]');
      const heroItems = gsap.utils.toArray<HTMLElement>("[data-intro-item]", root);

      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        if (stateRef.current.paused) return;

        const introTl = gsap.timeline();

        if (bgLayer) {
          introTl.fromTo(
            bgLayer,
            { opacity: 0.35 },
            {
              opacity: 1,
              duration: 0.65,
              ease: "power2.out",
              clearProps: "opacity",
            },
            0
          );
        }

        if (midLayer) {
          introTl.fromTo(
            midLayer,
            { opacity: 0.2, y: 12 },
            {
              opacity: 1,
              y: 0,
              duration: 0.78,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            0.08
          );
        }

        if (heroItems.length) {
          introTl.fromTo(
            heroItems,
            { opacity: 0.18, y: 10 },
            {
              opacity: 1,
              y: 0,
              duration: 0.62,
              stagger: 0.08,
              ease: "power3.out",
              clearProps: "transform,opacity",
            },
            0.16
          );
        }

        return () => {
          introTl.kill();
        };
      }, root);

      return () => media.revert();
    },
    { scope: rootRef }
  );

  // 2. Gentle Workbench Transition (~480ms): ribbons unfurl outward, title & START softly fade out
  useGSAP(
    () => {
      if (!launching) return;
      const root = rootRef.current;
      if (!root) return;

      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        if (stateRef.current.paused) return;

        const midLayer = root.querySelector<HTMLElement>('[data-intro="mid"]');
        const centerStage = root.querySelector<HTMLElement>("[data-center-stage]");
        const topBar = root.querySelector<HTMLElement>("[data-top-bar]");
        const bottomBar = root.querySelector<HTMLElement>("[data-bottom-bar]");

        const proxy = { unfurl: 0 };
        const exitTl = gsap.timeline();

        exitTl.to(
          proxy,
          {
            unfurl: 1,
            duration: 0.46,
            ease: "power2.out",
            onUpdate: () => {
              stateRef.current.unfurlProgress = proxy.unfurl;
            },
          },
          0
        );

        if (midLayer) {
          exitTl.to(
            midLayer,
            {
              scale: 1.06,
              opacity: 0.45,
              duration: 0.46,
              ease: "power2.out",
            },
            0
          );
        }

        if (centerStage) {
          exitTl.to(
            centerStage,
            {
              y: -8,
              opacity: 0,
              duration: 0.36,
              ease: "power2.inOut",
            },
            0.04
          );
        }

        if (topBar || bottomBar) {
          exitTl.to(
            [topBar, bottomBar].filter(Boolean),
            {
              opacity: 0,
              duration: 0.32,
              ease: "power2.out",
            },
            0.06
          );
        }
      }, root);

      return () => media.revert();
    },
    { scope: rootRef, dependencies: [launching] }
  );

  // 3. Continuous Curved Translucent Light Ribbons, Refractive Edge Glints & Subtle Pointer Parallax
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = root.clientWidth || window.innerWidth;
    let height = root.clientHeight || window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const isMobile = () => width < 768;

    const resize = () => {
      width = root.clientWidth || window.innerWidth;
      height = root.clientHeight || window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const pointer = {
      targetNormX: 0,
      targetNormY: 0,
      curNormX: 0,
      curNormY: 0,
    };

    const onPointerMove = (e: PointerEvent) => {
      if (reducedMotionQuery.matches || stateRef.current.paused) return;
      const rect = root.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      pointer.targetNormX = (px / Math.max(1, width) - 0.5) * 2;
      pointer.targetNormY = (py / Math.max(1, height) - 0.5) * 2;

      const specX = 50 + pointer.targetNormX * 16;
      const specY = 44 + pointer.targetNormY * 14;
      root.style.setProperty("--specular-shift-x", `${specX.toFixed(1)}%`);
      root.style.setProperty("--specular-shift-y", `${specY.toFixed(1)}%`);
    };

    const onPointerLeave = () => {
      pointer.targetNormX = 0;
      pointer.targetNormY = 0;
      root.style.setProperty("--specular-shift-x", "50%");
      root.style.setProperty("--specular-shift-y", "42%");
    };

    let rafId = 0;
    let elapsedSeconds = 0;
    let lastTimestamp = 0;

    // Evaluate cubic Bezier point at t in [0, 1]
    const cubicPoint = (
      p0: number,
      p1: number,
      p2: number,
      p3: number,
      t: number
    ) => {
      const mt = 1 - t;
      return (
        mt * mt * mt * p0 +
        3 * mt * mt * t * p1 +
        3 * mt * t * t * p2 +
        t * t * t * p3
      );
    };

    const drawRibbon = (spec: RibbonSpec, idx: number, timeSec: number) => {
      const omega = (Math.PI * 2) / spec.period;
      const phase = timeSec * omega + spec.phaseOffset;
      const unfurl = stateRef.current.unfurlProgress * 36;
      const mobileScale = isMobile() ? 0.68 : 1;

      const wTop = spec.widthTop * mobileScale;
      const wBot = spec.widthBottom * mobileScale;

      let x0 = 0,
        y0 = 0,
        cx1 = 0,
        cy1 = 0,
        cx2 = 0,
        cy2 = 0,
        x3 = 0,
        y3 = 0;

      if (spec.side === "left") {
        // Enters from upper-left edge, sweeps gracefully along left/bottom-left, exits bottom-center-right
        x0 = -width * 0.08;
        y0 = height * (0.16 + Math.sin(phase) * 0.07) - unfurl;
        cx1 = width * (0.18 + Math.cos(phase * 0.85) * 0.06);
        cy1 = height * (0.48 + Math.sin(phase * 1.1) * 0.08);
        cx2 = width * (0.34 + Math.sin(phase * 0.75) * 0.06);
        cy2 = height * (0.84 + Math.cos(phase) * 0.06) + unfurl;
        x3 = width * 0.78;
        y3 = height * (1.06 + Math.sin(phase * 0.9) * 0.04);
      } else if (spec.side === "right") {
        // Enters from upper-right edge, curves along right/lower-right, sweeps toward bottom-left
        x0 = width * 1.08;
        y0 = height * (0.18 + Math.cos(phase) * 0.07) - unfurl;
        cx1 = width * (0.82 + Math.sin(phase * 0.9) * 0.06);
        cy1 = height * (0.46 + Math.cos(phase * 1.05) * 0.08);
        cx2 = width * (0.64 + Math.cos(phase * 0.8) * 0.06);
        cy2 = height * (0.82 + Math.sin(phase) * 0.06) + unfurl;
        x3 = width * 0.22;
        y3 = height * (1.06 + Math.cos(phase * 0.85) * 0.04);
      } else {
        // Lower-left to lower-right gentle horizontal wave arc
        x0 = -width * 0.06;
        y0 = height * (0.76 + Math.cos(phase * 0.95) * 0.06) + unfurl;
        cx1 = width * (0.32 + Math.sin(phase) * 0.07);
        cy1 = height * (0.62 + Math.sin(phase * 1.15) * 0.07);
        cx2 = width * (0.68 + Math.cos(phase) * 0.07);
        cy2 = height * (0.9 + Math.cos(phase * 1.05) * 0.06);
        x3 = width * 1.06;
        y3 = height * (0.72 + Math.sin(phase * 0.9) * 0.06) + unfurl;
      }

      // Draw translucent ribbon body
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x0, y0 - wTop * 0.5);
      ctx.bezierCurveTo(
        cx1,
        cy1 - wTop * 0.55,
        cx2,
        cy2 - wBot * 0.45,
        x3,
        y3 - wBot * 0.4
      );
      ctx.lineTo(x3, y3 + wBot * 0.6);
      ctx.bezierCurveTo(
        cx2,
        cy2 + wBot * 0.65,
        cx1,
        cy1 + wTop * 0.55,
        x0,
        y0 + wTop * 0.5
      );
      ctx.closePath();

      const bodyGrad = ctx.createLinearGradient(x0, y0, x3, y3);
      bodyGrad.addColorStop(0, spec.fillStart);
      bodyGrad.addColorStop(0.52, spec.fillMid);
      bodyGrad.addColorStop(1, spec.fillEnd);
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      // Draw fine glass top ridge reflection line
      ctx.beginPath();
      ctx.moveTo(x0, y0 - wTop * 0.5);
      ctx.bezierCurveTo(
        cx1,
        cy1 - wTop * 0.55,
        cx2,
        cy2 - wBot * 0.45,
        x3,
        y3 - wBot * 0.4
      );
      const edgeGrad = ctx.createLinearGradient(x0, y0, x3, y3);
      edgeGrad.addColorStop(0, "rgba(255, 255, 255, 0.1)");
      edgeGrad.addColorStop(0.35, spec.edgeColor);
      edgeGrad.addColorStop(0.7, spec.edgeColor);
      edgeGrad.addColorStop(1, "rgba(255, 255, 255, 0.08)");
      ctx.strokeStyle = edgeGrad;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Detail layer: sparse, smooth specular highlight gliding along the ribbon ridge
      const glintT = (timeSec * spec.glintSpeed + idx * 0.33) % 1;
      const gx = cubicPoint(x0, cx1, cx2, x3, glintT);
      const gy = cubicPoint(
        y0 - wTop * 0.5,
        cy1 - wTop * 0.55,
        cy2 - wBot * 0.45,
        y3 - wBot * 0.4,
        glintT
      );
      const glintAlpha = Math.sin(glintT * Math.PI) * 0.75;
      if (glintAlpha > 0.05) {
        const glintRadius = isMobile() ? 55 : 85;
        const glintGrad = ctx.createRadialGradient(
          gx,
          gy,
          0,
          gx,
          gy,
          glintRadius
        );
        glintGrad.addColorStop(0, `rgba(255, 255, 255, ${glintAlpha.toFixed(3)})`);
        glintGrad.addColorStop(
          0.45,
          `rgba(220, 246, 238, ${(glintAlpha * 0.42).toFixed(3)})`
        );
        glintGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = glintGrad;
        ctx.beginPath();
        ctx.arc(gx, gy, glintRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    };

    const renderScene = (staticOnly = false) => {
      ctx.clearRect(0, 0, width, height);

      if (!staticOnly) {
        pointer.curNormX += (pointer.targetNormX - pointer.curNormX) * 0.055;
        pointer.curNormY += (pointer.targetNormY - pointer.curNormY) * 0.055;

        const nx = pointer.curNormX;
        const ny = pointer.curNormY;
        root.style.setProperty("--parallax-far-x", `${(-nx * 7).toFixed(2)}px`);
        root.style.setProperty("--parallax-far-y", `${(-ny * 5).toFixed(2)}px`);
        root.style.setProperty("--parallax-mid-x", `${(-nx * 14).toFixed(2)}px`);
        root.style.setProperty("--parallax-mid-y", `${(-ny * 10).toFixed(2)}px`);
        root.style.setProperty("--parallax-detail-x", `${(nx * 18).toFixed(2)}px`);
        root.style.setProperty("--parallax-detail-y", `${(ny * 14).toFixed(2)}px`);
      }

      const activeRibbons = isMobile() ? RIBBONS.slice(0, 2) : RIBBONS;
      for (let i = 0; i < activeRibbons.length; i++) {
        drawRibbon(activeRibbons[i], i, elapsedSeconds);
      }
    };

    const tickLoop = (timestamp: number) => {
      if (reducedMotionQuery.matches || stateRef.current.paused || document.hidden) {
        lastTimestamp = 0;
        renderScene(true);
        return;
      }

      if (lastTimestamp > 0) {
        const dt = Math.min(0.064, (timestamp - lastTimestamp) / 1000);
        elapsedSeconds += dt;
      }
      lastTimestamp = timestamp;

      renderScene(false);
      rafId = window.requestAnimationFrame(tickLoop);
    };

    const syncLoopState = () => {
      window.cancelAnimationFrame(rafId);
      lastTimestamp = 0;
      if (reducedMotionQuery.matches || stateRef.current.paused || document.hidden) {
        renderScene(true);
      } else {
        rafId = window.requestAnimationFrame(tickLoop);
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
