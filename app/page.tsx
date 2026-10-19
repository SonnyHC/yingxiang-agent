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
  const [startHovered, setStartHovered] = useState(false);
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
    }, 560);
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
        startHovered={startHovered}
        launching={launching}
      />

      {/* ==================== 1. 远景层：流动光场与透视空间 ==================== */}
      <div className={styles.farLayer} data-intro="bg" aria-hidden="true">
        <div className={styles.auroraField}>
          <span className={`${styles.auroraPlume} ${styles.auroraA}`} />
          <span className={`${styles.auroraPlume} ${styles.auroraB}`} />
          <span className={`${styles.auroraPlume} ${styles.auroraC}`} />
        </div>
        <div className={styles.perspectiveGrid} />
        <div className={styles.spatialFloor} />
        <div className={styles.filmGrain} />
      </div>

      {/* ==================== 2. 中景层：立体透光影像切片与扫描显影 ==================== */}
      <div className={styles.midLayer} aria-hidden="true">
        <div className={styles.imagingCore} data-imaging-core>
          {/* 柔和光学轨道环 */}
          <svg
            className={styles.orbitalSvg}
            data-intro="orbit"
            viewBox="0 0 800 800"
          >
            <defs>
              <linearGradient id="opticalRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="rgba(186, 230, 253, 0.04)" />
                <stop offset="50%" stopColor="rgba(224, 242, 254, 0.38)" />
                <stop offset="100%" stopColor="rgba(94, 234, 212, 0.06)" />
              </linearGradient>
            </defs>

            <g className={styles.orbitRingSlow}>
              <circle
                cx="400"
                cy="400"
                r="348"
                fill="none"
                stroke="rgba(186, 230, 253, 0.15)"
                strokeWidth="1"
                strokeDasharray="64 24 12 24 140 36"
              />
              <circle cx="400" cy="52" r="2.5" fill="rgba(241, 245, 249, 0.68)" />
              <circle cx="748" cy="400" r="2.2" fill="rgba(125, 211, 252, 0.6)" />
              <circle cx="52" cy="400" r="2.2" fill="rgba(94, 234, 212, 0.6)" />
            </g>

            <g className={styles.orbitRingReverse}>
              <circle
                cx="400"
                cy="400"
                r="298"
                fill="none"
                stroke="url(#opticalRingGrad)"
                strokeWidth="1.2"
                strokeDasharray="110 48 24 48"
              />
              <ellipse
                cx="400"
                cy="400"
                rx="320"
                ry="196"
                fill="none"
                stroke="rgba(125, 211, 252, 0.13)"
                strokeWidth="1"
                strokeDasharray="20 16"
                transform="rotate(-22 400 400)"
              />
            </g>
          </svg>

          {/* 5 层立体扇形排布的透光 X 线胶片层 */}
          <div className={styles.sliceStack}>
            {/* 切片 1：胸廓肋弓与肺野透光轮廓层 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane1}`} data-slice-plane data-slice-index="0">
              <svg className={styles.sliceSvg} viewBox="0 0 500 460">
                <path className={styles.sliceCornerMark} d="M 22 44 L 22 22 L 44 22 M 456 22 L 478 22 L 478 44 M 22 416 L 22 438 L 44 438 M 456 438 L 478 438 L 478 416" />
                <g className={styles.sliceBaseContour}>
                  <path d="M 250 76 L 250 384" strokeDasharray="4 8" />
                  <path d="M 118 142 Q 250 104 382 142" />
                  <path d="M 100 188 Q 250 146 400 188" />
                  <path d="M 94 236 Q 250 196 406 236" />
                  <path d="M 106 286 Q 250 250 394 286" />
                  <path d="M 126 332 Q 250 302 374 332" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 132 152 C 166 112, 222 118, 234 178 C 244 236, 226 312, 172 334 C 126 348, 102 288, 110 226 Z" />
                  <path className={styles.sliceHighlightContour} d="M 368 152 C 334 112, 278 118, 266 178 C 256 236, 274 312, 328 334 C 374 348, 398 288, 390 226 Z" />
                  <path className={styles.sliceJadeContour} d="M 182 176 Q 156 226 174 284 M 318 176 Q 344 226 326 284" />
                  <circle className={styles.sliceNodeDot} cx="172" cy="178" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="328" cy="178" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="162" cy="276" r="2.4" />
                  <circle className={styles.sliceNodeDot} cx="338" cy="276" r="2.4" />
                </g>
              </svg>
            </div>

            {/* 切片 2：脊柱曲度与椎体序列透光层 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane2}`} data-slice-plane data-slice-index="1">
              <svg className={styles.sliceSvg} viewBox="0 0 460 430">
                <path className={styles.sliceCornerMark} d="M 20 40 L 20 20 L 40 20 M 420 20 L 440 20 L 440 40 M 20 390 L 20 410 L 40 410 M 420 410 L 440 410 L 440 390" />
                <g className={styles.sliceBaseContour}>
                  <ellipse cx="230" cy="215" rx="142" ry="126" />
                  <path d="M 164 116 C 210 96, 250 96, 296 116" />
                  <path d="M 146 164 C 204 142, 256 142, 314 164" />
                  <path d="M 146 266 C 204 288, 256 288, 314 266" />
                  <path d="M 164 314 C 210 334, 250 334, 296 314" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 230 78 C 222 146, 238 284, 230 352" />
                  <path className={styles.sliceCyanContour} d="M 196 124 L 264 124 M 190 168 L 270 168 M 188 215 L 272 215 M 190 262 L 270 262 M 196 306 L 264 306" />
                  <circle className={styles.sliceNodeDot} cx="230" cy="124" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="230" cy="215" r="3.2" />
                  <circle className={styles.sliceNodeDot} cx="230" cy="306" r="2.8" />
                </g>
              </svg>
            </div>

            {/* 切片 3：骨盆环与对称关节间隙核心切片 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane3}`} data-slice-plane data-slice-index="2">
              <svg className={styles.sliceSvg} viewBox="0 0 420 400">
                <path className={styles.sliceCornerMark} d="M 18 36 L 18 18 L 36 18 M 384 18 L 402 18 L 402 36 M 18 364 L 18 382 L 36 382 M 384 382 L 402 382 L 402 364" />
                <g className={styles.sliceBaseContour}>
                  <circle cx="210" cy="200" r="138" />
                  <circle cx="210" cy="200" r="102" strokeDasharray="6 8" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 92 152 C 134 104, 186 118, 210 158 C 234 118, 286 104, 328 152 C 348 194, 318 264, 268 282 C 236 292, 184 292, 152 282 C 102 264, 72 194, 92 152 Z" />
                  <ellipse className={styles.sliceCyanContour} cx="210" cy="200" rx="128" ry="68" />
                  <path className={styles.sliceJadeContour} d="M 134 226 C 166 254, 254 254, 286 226" />
                  <circle className={styles.sliceNodeDot} cx="136" cy="186" r="3" />
                  <circle className={styles.sliceNodeDot} cx="284" cy="186" r="3" />
                  <circle className={styles.sliceNodeDot} cx="210" cy="254" r="2.6" />
                </g>
              </svg>
            </div>

            {/* 切片 4：骨皮质密度梯度与关节面弧线层 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane4}`} data-slice-plane data-slice-index="3">
              <svg className={styles.sliceSvg} viewBox="0 0 380 360">
                <path className={styles.sliceCornerMark} d="M 16 34 L 16 16 L 34 16 M 346 16 L 364 16 L 364 34 M 16 326 L 16 344 L 34 344 M 346 344 L 364 344 L 364 326" />
                <g className={styles.sliceBaseContour}>
                  <rect x="54" y="50" width="272" height="260" rx="48" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 94 126 C 134 86, 246 86, 286 126 M 94 234 C 134 274, 246 274, 286 234" />
                  <circle className={styles.sliceCyanContour} cx="190" cy="180" r="92" />
                  <circle className={styles.sliceNodeDot} cx="94" cy="126" r="2.6" />
                  <circle className={styles.sliceNodeDot} cx="286" cy="126" r="2.6" />
                  <circle className={styles.sliceNodeDot} cx="94" cy="234" r="2.6" />
                  <circle className={styles.sliceNodeDot} cx="286" cy="234" r="2.6" />
                </g>
              </svg>
            </div>

            {/* 切片 5：近端光学准直标尺层 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane5}`} data-slice-plane data-slice-index="4">
              <svg className={styles.sliceSvg} viewBox="0 0 340 320">
                <path className={styles.sliceCornerMark} d="M 14 30 L 14 14 L 30 14 M 310 14 L 326 14 L 326 30 M 14 290 L 14 306 L 30 306 M 310 306 L 326 306 L 326 290" />
                <g className={styles.sliceLatentGroup}>
                  <circle className={styles.sliceHighlightContour} cx="170" cy="160" r="104" strokeDasharray="24 18" />
                  <path className={styles.sliceCyanContour} d="M 48 160 L 84 160 M 256 160 L 292 160 M 170 40 L 170 76 M 170 244 L 170 280" />
                  <circle className={styles.sliceNodeDot} cx="170" cy="56" r="2.4" />
                  <circle className={styles.sliceNodeDot} cx="170" cy="264" r="2.4" />
                  <circle className={styles.sliceNodeDot} cx="66" cy="160" r="2.4" />
                  <circle className={styles.sliceNodeDot} cx="274" cy="160" r="2.4" />
                </g>
              </svg>
            </div>
          </div>

          {/* 周期性穿过结构的扫描光束 */}
          <div className={styles.scanChamberClip}>
            <div className={styles.scanBeam} data-scan-beam>
              <div className={styles.scanBeamLine} />
            </div>
          </div>

          {/* 中央柔和景深暗场遮罩，保证标题和 START 清晰醒目 */}
          <div className={styles.centralReadabilityShield} />
        </div>
      </div>

      {/* ==================== 3. 近景层：自主流场粒子画布、虚化光斑与局部光晕 ==================== */}
      <div className={styles.nearLayer} aria-hidden="true">
        <canvas ref={canvasRef} className={styles.particleCanvas} />
        <div className={styles.bokehContainer}>
          <span className={`${styles.bokehOrb} ${styles.bokehOrb1}`} />
          <span className={`${styles.bokehOrb} ${styles.bokehOrb2}`} />
          <span className={`${styles.bokehOrb} ${styles.bokehOrb3}`} />
          <span className={`${styles.bokehOrb} ${styles.bokehOrb4}`} />
        </div>
        <div className={styles.cursorGlow} />
      </div>

      {/* ==================== 4. 内容与交互层 ==================== */}
      <div className={styles.uiLayer}>
        <header className={styles.topBar}>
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
            <div className={styles.startApparatus}>
              <span className={styles.startAmbientHalo} aria-hidden="true" />
              <span className={styles.startOrbitTrack} aria-hidden="true" />
              <span
                className={`${styles.shockwaveRing} ${launching ? styles.shockwaveActive : ""}`}
                aria-hidden="true"
              />

              <Link
                href="/workbench"
                className={`${styles.startButton} ${launching ? styles.startButtonLaunching : ""}`}
                onMouseEnter={() => setStartHovered(true)}
                onMouseLeave={() => setStartHovered(false)}
                onFocus={() => setStartHovered(true)}
                onBlur={() => setStartHovered(false)}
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

        <footer className={styles.bottomBar}>
          <p className={styles.footerNote} data-intro-item>
            教学科研原型 · 结果需由专业医师复核
          </p>
        </footer>
      </div>

      {/* 点击 START 后的转场层 */}
      <div
        className={`${styles.transitionVeil} ${launching ? styles.transitionVeilActive : ""}`}
        aria-hidden="true"
      >
        <div className={styles.transitionScanLine} />
      </div>
    </div>
  );
}
