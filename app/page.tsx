"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowRight, ScanLine } from "lucide-react";
import styles from "./landing.module.css";

// GSAP initializes a timer on import. Keep its module out of Workers SSR.
const LandingMotion = dynamic(() => import("@/components/landing-motion"), { ssr: false });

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
    }, 460);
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

      {/* ==================== 1. 远层：淡青绿与浅蓝柔光缓慢流动 ==================== */}
      <div className={styles.farLayer} data-intro="bg" aria-hidden="true">
        <span className={`${styles.ambientBloom} ${styles.ambientJade}`} />
        <span className={`${styles.ambientBloom} ${styles.ambientBlue}`} />
        <span className={`${styles.ambientBloom} ${styles.ambientSoft}`} />
      </div>

      {/* ==================== 2. 中层：宽幅半透明曲面光带与折射高光 ==================== */}
      <div className={styles.midLayer} data-intro="mid" aria-hidden="true">
        <svg
          className={styles.ribbonSvg}
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <linearGradient id="glassRibbonLeftGrad" x1="0%" y1="15%" x2="90%" y2="95%">
              <stop offset="0%" stopColor="rgba(255, 255, 255, 0.72)" />
              <stop offset="48%" stopColor="rgba(168, 226, 211, 0.42)" />
              <stop offset="100%" stopColor="rgba(255, 255, 255, 0.08)" />
            </linearGradient>
            <linearGradient id="glassRibbonRightGrad" x1="100%" y1="18%" x2="12%" y2="92%">
              <stop offset="0%" stopColor="rgba(255, 255, 255, 0.68)" />
              <stop offset="50%" stopColor="rgba(176, 218, 246, 0.38)" />
              <stop offset="100%" stopColor="rgba(255, 255, 255, 0.06)" />
            </linearGradient>
            <linearGradient id="glassRibbonLowerGrad" x1="5%" y1="80%" x2="95%" y2="65%">
              <stop offset="0%" stopColor="rgba(206, 240, 231, 0.28)" />
              <stop offset="50%" stopColor="rgba(255, 255, 255, 0.66)" />
              <stop offset="100%" stopColor="rgba(192, 226, 248, 0.28)" />
            </linearGradient>
          </defs>

          {/* 左侧进入、向右下舒展的宽幅柔光曲面带 */}
          <g className={styles.svgRibbonLeft}>
            <path
              d="M -120 150 C 210 290, 340 660, 1020 920 L 760 980 C 210 760, 90 430, -160 320 Z"
              fill="url(#glassRibbonLeftGrad)"
            />
            <path
              d="M -120 150 C 210 290, 340 660, 1020 920"
              fill="none"
              stroke="rgba(255, 255, 255, 0.88)"
              strokeWidth="1.5"
            />
          </g>

          {/* 右侧进入、向左下交汇的宽幅浅蓝透明光带 */}
          <g className={styles.svgRibbonRight}>
            <path
              d="M 1560 170 C 1210 310, 1060 650, 380 920 L 640 980 C 1190 760, 1340 440, 1600 340 Z"
              fill="url(#glassRibbonRightGrad)"
            />
            <path
              d="M 1560 170 C 1210 310, 1060 650, 380 920"
              fill="none"
              stroke="rgba(255, 255, 255, 0.84)"
              strokeWidth="1.4"
            />
          </g>

          {/* 下方舒缓承托的丝带状折射光影 */}
          <g className={styles.svgRibbonLower}>
            <path
              d="M -100 720 C 420 560, 1020 840, 1540 660 L 1540 860 C 1000 980, 440 740, -100 880 Z"
              fill="url(#glassRibbonLowerGrad)"
            />
            <path
              d="M -100 720 C 420 560, 1020 840, 1540 660"
              fill="none"
              stroke="rgba(255, 255, 255, 0.9)"
              strokeWidth="1.25"
            />
          </g>
        </svg>

        <canvas ref={canvasRef} className={styles.ribbonCanvas} />
      </div>

      {/* 细节层：轻微随鼠标偏移的玻璃高光与中央清透留白 */}
      <div className={styles.detailLayer} aria-hidden="true" />
      <div className={styles.centralClearZone} aria-hidden="true" />

      {/* ==================== 3. 内容与交互层 ==================== */}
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
            <div className={styles.startGlassCradle}>
              <Link
                href="/workbench"
                className={`${styles.startButton} ${launching ? styles.startButtonLaunching : ""}`}
                onClick={handleStartClick}
              >
                <span className={styles.startTextCol}>
                  <span className={styles.startLabel}>START</span>
                  <span className={styles.startDivider} aria-hidden="true" />
                  <span className={styles.startHelper}>进入阅片工作台</span>
                </span>
                <span className={styles.startIconBadge} aria-hidden="true">
                  <ArrowRight size={18} />
                </span>
              </Link>
            </div>
          </div>
        </main>

        <footer className={styles.bottomBar} data-bottom-bar>
          <p className={styles.footerNote} data-intro-item>
            教学科研原型 · 结果需由专业医师复核
          </p>
        </footer>
      </div>

      {/* 点击 START 后的自然浅色转场层 */}
      <div
        className={`${styles.transitionVeil} ${launching ? styles.transitionVeilActive : ""}`}
        aria-hidden="true"
      />
    </div>
  );
}
