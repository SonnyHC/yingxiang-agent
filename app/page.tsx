"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowRight, ScanLine } from "lucide-react";
import styles from "./landing.module.css";

// GSAP initializes a timer on import. Keep its module out of Workers SSR.
const LandingMotion = dynamic(() => import("@/components/landing-motion"), { ssr: false });

// A deterministic projection of the silk sheet keeps the opening complete before
// WebGL loads, and remains visible where a graphics context is unavailable.
// It mirrors the shader in landing-particle-scene.ts at t = 0 on a 1440 × 900 frame.
const PARTICLE_POSTER = Array.from({ length: 1400 }, (_, index) => {
  const u = ((index + 0.5) * 0.754877666246693) % 1 - 0.5;
  const v = ((index + 0.5) * 0.569840290998053) % 1 - 0.5;
  const x = u * 4.8;
  const y = v * 2.1 * (0.72 + 0.38 * Math.cos(u * Math.PI));
  const wave = Math.sin(u * 4.6 + v * 1.4) * 0.22 + Math.sin(u * 9 - v * 3) * 0.05;
  const fold = Math.sin(u * Math.PI * 1.15 + 0.6) * 0.5;
  const z = wave + Math.cos(v * Math.PI) * 0.38 + fold * (0.55 + 0.45 * Math.cos(v * Math.PI));
  const twist = u * 2.7;
  let py = y * Math.cos(twist) - z * Math.sin(twist) + Math.sin(u * Math.PI * 0.9) * 0.32;
  let pz = y * Math.sin(twist) + z * Math.cos(twist);
  // Tilt toward the viewer, then turn the ribbon onto its diagonal.
  [py, pz] = [py * Math.cos(0.32) - pz * Math.sin(0.32), py * Math.sin(0.32) + pz * Math.cos(0.32)];
  const px = x * Math.cos(-0.3) - py * Math.sin(-0.3) + 1.2;
  py = x * Math.sin(-0.3) + py * Math.cos(-0.3) + 0.08;
  const depth = 6.45 - pz;
  const front = Math.min(1, Math.max(0, (pz + 1.1) / 2.2));
  return {
    // Round away tiny differences between server and browser trig implementations.
    x: (720 + (px * 2.52 * 0.625 / depth) * 720).toFixed(2),
    y: (450 - (py * 2.52 / depth) * 450).toFixed(2),
    radius: (0.7 + front * 0.6).toFixed(2),
    opacity: (0.22 + front * 0.36).toFixed(2),
  };
});

export default function LandingPage() {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const launchingRef = useRef(false);
  const launchTimerRef = useRef<number | null>(null);

  const [paused, setPaused] = useState(false);
  const [launching, setLaunching] = useState(false);

  useEffect(() => {
    router.prefetch?.("/workbench");

    const resetLaunchState = () => {
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
      launchingRef.current = false;
      setLaunching(false);
    };

    window.addEventListener("pageshow", resetLaunchState);
    return () => {
      window.removeEventListener("pageshow", resetLaunchState);
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
    };
  }, [router]);

  function handleStartClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    // Preserve native link behavior for modified clicks (new tab / window / middle click).
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    if (launchingRef.current) {
      event.preventDefault();
      return;
    }

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Navigate immediately if motion is reduced or manually paused.
    if (prefersReducedMotion || paused) {
      launchingRef.current = true;
      return;
    }

    event.preventDefault();
    launchingRef.current = true;
    setLaunching(true);

    launchTimerRef.current = window.setTimeout(() => {
      router.push("/workbench");
    }, 780);
  }

  return (
    <div
      ref={rootRef}
      className={`${styles.landingRoot} ${paused ? styles.paused : ""}`}
      data-landing-root
    >
      <LandingMotion
        rootRef={rootRef}
        canvasRef={canvasRef}
        paused={paused}
        launching={launching}
      />

      {/* 远层：雾蓝与浅灰紫的柔光缓慢流动，让玻璃有可透的明暗 */}
      <div className={styles.farLayer} data-intro="bg" aria-hidden="true">
        <span className={`${styles.ambientBloom} ${styles.ambientJade}`} />
        <span className={`${styles.ambientBloom} ${styles.ambientBlue}`} />
        <span className={`${styles.ambientBloom} ${styles.ambientSoft}`} />
      </div>

      {/* 粒子光纱；静态投影保证脚本/显卡不可用时仍有完整首屏。 */}
      <div className={styles.midLayer} data-intro="mid" aria-hidden="true">
        <svg className={styles.particleFallback} viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice">
          {PARTICLE_POSTER.map((point, index) => (
            <circle key={index} cx={point.x} cy={point.y} r={point.radius} fill="#55707b" opacity={point.opacity} />
          ))}
        </svg>
        <canvas ref={canvasRef} className={styles.particleCanvas} />
      </div>

      {/* 内容与交互层 */}
      <div className={styles.uiLayer}>
        <header className={styles.topBar} data-top-bar>
          <Link
            href="/"
            className={styles.brandLink}
            aria-label="阅片搭子首页"
            data-intro-item
          >
            <span className={styles.brandMark} aria-hidden="true">
              <ScanLine size={20} />
            </span>
            <strong className={styles.brandName}>阅片搭子</strong>
          </Link>

          <button
            type="button"
            className={styles.motionToggle}
            aria-pressed={paused}
            aria-label={paused ? "恢复背景动态效果" : "暂停背景动态效果"}
            onClick={() => setPaused((prev) => !prev)}
            data-intro-item
          >
            <span
              className={`${styles.motionDot} ${paused ? styles.motionDotPaused : ""}`}
              aria-hidden="true"
            />
            <span>{paused ? "已暂停动效" : "暂停动效"}</span>
          </button>
        </header>

        <main className={styles.centerStage} data-center-stage>
          <div className={styles.titleGroup} data-intro-item>
            <h1 className={styles.heroTitle}>阅片搭子</h1>
            <p className={styles.heroSubtitle}>多部位 X 线影像辅助分析</p>
          </div>

          <div className={styles.startZone} data-intro-item>
            <Link
              href="/workbench"
              className={`${styles.startButton} ${launching ? styles.startButtonLaunching : ""}`}
              onClick={handleStartClick}
              data-start-control
            >
              <span className={styles.startTextCol}>
                <span className={styles.startLabel}>START</span>
                <span className={styles.startDivider} aria-hidden="true" />
                <span className={styles.startHelper}>进入阅片工作台</span>
              </span>
              <span className={styles.startIconBadge} aria-hidden="true" data-start-badge>
                <ArrowRight size={18} />
              </span>
            </Link>
          </div>
        </main>

        <footer className={styles.bottomBar} data-bottom-bar>
          <p className={styles.footerNote} data-intro-item>
            教学科研原型 · 结果需由专业医师复核
          </p>
        </footer>
      </div>

      {/* 光纱收成光带后，以工作台底色衔接 */}
      <div
        className={`${styles.transitionVeil} ${launching ? styles.transitionVeilActive : ""}`}
        aria-hidden="true"
      />
    </div>
  );
}
