"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ScanLine } from "lucide-react";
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

      {/* ==================== 1. 远景层：动态环境 ==================== */}
      <div className={styles.farLayer} data-intro="bg" aria-hidden="true">
        <div className={styles.auroraField}>
          <span className={`${styles.auroraPlume} ${styles.auroraA}`} />
          <span className={`${styles.auroraPlume} ${styles.auroraB}`} />
          <span className={`${styles.auroraPlume} ${styles.auroraC}`} />
        </div>
        <div className={styles.perspectiveGrid} />
        <div className={styles.spatialCeiling} />
        <div className={styles.spatialFloor} />
        <svg
          className={styles.coordinateAxes}
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
        >
          <g stroke="rgba(45, 212, 191, 0.16)" strokeWidth="1" fill="none">
            <line x1="720" y1="40" x2="720" y2="860" strokeDasharray="3 9" />
            <line x1="80" y1="450" x2="1360" y2="450" strokeDasharray="3 9" />
            <circle cx="720" cy="450" r="390" stroke="rgba(56, 189, 248, 0.09)" />
            <circle cx="720" cy="450" r="460" stroke="rgba(45, 212, 191, 0.07)" strokeDasharray="2 12" />
            <path d="M 140 120 L 140 92 L 168 92" stroke="rgba(94, 234, 212, 0.28)" />
            <path d="M 1300 120 L 1300 92 L 1272 92" stroke="rgba(94, 234, 212, 0.28)" />
            <path d="M 140 780 L 140 808 L 168 808" stroke="rgba(94, 234, 212, 0.28)" />
            <path d="M 1300 780 L 1300 808 L 1272 808" stroke="rgba(94, 234, 212, 0.28)" />
          </g>
        </svg>
        <div className={styles.filmGrain} />
      </div>

      {/* ==================== 2. 中景层：核心影像切片结构与扫描显影 ==================== */}
      <div className={styles.midLayer} aria-hidden="true">
        <div className={styles.imagingCore} data-imaging-core>
          {/* 外围断续光环、轨道与细能量线 */}
          <svg
            className={styles.orbitalSvg}
            data-intro="orbit"
            viewBox="0 0 800 800"
          >
            <defs>
              <linearGradient id="orbitEnergyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="rgba(45, 212, 191, 0.05)" />
                <stop offset="50%" stopColor="rgba(94, 234, 212, 0.55)" />
                <stop offset="100%" stopColor="rgba(56, 189, 248, 0.08)" />
              </linearGradient>
            </defs>

            <g className={styles.orbitRingSlow}>
              <circle
                cx="400"
                cy="400"
                r="356"
                fill="none"
                stroke="rgba(45, 212, 191, 0.22)"
                strokeWidth="1"
                strokeDasharray="48 18 10 18 120 28"
              />
              <circle
                cx="400"
                cy="400"
                r="342"
                fill="none"
                stroke="rgba(56, 189, 248, 0.16)"
                strokeWidth="1"
                strokeDasharray="4 16"
              />
              <circle cx="400" cy="44" r="3" fill="rgba(230, 255, 251, 0.72)" />
              <circle cx="756" cy="400" r="2.5" fill="rgba(94, 234, 212, 0.65)" />
              <circle cx="44" cy="400" r="2.5" fill="rgba(56, 189, 248, 0.65)" />
            </g>

            <g className={styles.orbitRingReverse}>
              <circle
                cx="400"
                cy="400"
                r="308"
                fill="none"
                stroke="url(#orbitEnergyGrad)"
                strokeWidth="1.4"
                strokeDasharray="96 42 22 42"
              />
              <ellipse
                cx="400"
                cy="400"
                rx="326"
                ry="210"
                fill="none"
                stroke="rgba(94, 234, 212, 0.16)"
                strokeWidth="1"
                strokeDasharray="16 12"
                transform="rotate(-24 400 400)"
              />
            </g>

            <g className={styles.orbitRingPulse}>
              <ellipse
                cx="400"
                cy="400"
                rx="288"
                ry="184"
                fill="none"
                stroke="rgba(56, 189, 248, 0.18)"
                strokeWidth="1"
                strokeDasharray="36 20 8 20"
                transform="rotate(32 400 400)"
              />
              <circle
                cx="400"
                cy="400"
                r="264"
                fill="none"
                stroke="rgba(230, 255, 251, 0.14)"
                strokeWidth="0.9"
                strokeDasharray="2 10"
              />
            </g>
          </svg>

          {/* 5 层半透明抽象医学影像切片 */}
          <div className={styles.sliceStack}>
            {/* 切片 1：远端胸廓/纵隔衰减等高线切片 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane1}`} data-slice-plane data-slice-index="0">
              <svg className={styles.sliceSvg} viewBox="0 0 500 460">
                <path className={styles.sliceCornerMark} d="M 18 42 L 18 18 L 42 18 M 458 18 L 482 18 L 482 42 M 18 418 L 18 442 L 42 442 M 458 442 L 482 442 L 482 418" />
                <text x="32" y="36" className={styles.sliceTag}>PLANE-01 // AXIAL ATTENUATION</text>
                <g className={styles.sliceBaseContour}>
                  <ellipse cx="176" cy="230" rx="88" ry="136" transform="rotate(-8 176 230)" />
                  <ellipse cx="324" cy="230" rx="88" ry="136" transform="rotate(8 324 230)" />
                  <path d="M 110 150 Q 250 112 390 150" />
                  <path d="M 96 196 Q 250 156 404 196" />
                  <path d="M 92 244 Q 250 206 408 244" />
                  <path d="M 104 292 Q 250 258 396 292" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 122 168 C 156 122, 218 126, 232 186 C 244 242, 224 316, 168 338 C 122 352, 96 292, 104 232 Z" />
                  <path className={styles.sliceHighlightContour} d="M 378 168 C 344 122, 282 126, 268 186 C 256 242, 276 316, 332 338 C 378 352, 404 292, 396 232 Z" />
                  <path className={styles.sliceCyanContour} d="M 250 86 L 250 374 M 112 230 L 388 230" />
                  <circle className={styles.sliceNodeDot} cx="168" cy="182" r="3" />
                  <circle className={styles.sliceNodeDot} cx="332" cy="182" r="3" />
                  <circle className={styles.sliceNodeDot} cx="154" cy="276" r="2.5" />
                  <circle className={styles.sliceNodeDot} cx="346" cy="276" r="2.5" />
                </g>
              </svg>
            </div>

            {/* 切片 2：骨小梁/椎体几何网格与密度等值切片 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane2}`} data-slice-plane data-slice-index="1">
              <svg className={styles.sliceSvg} viewBox="0 0 460 430">
                <path className={styles.sliceCornerMark} d="M 16 38 L 16 16 L 38 16 M 422 16 L 444 16 L 444 38 M 16 392 L 16 414 L 38 414 M 422 414 L 444 414 L 444 392" />
                <text x="364" y="34" className={styles.sliceTag}>PLANE-02 // DENSITY</text>
                <g className={styles.sliceBaseContour}>
                  <polygon points="230,64 366,142 366,288 230,366 94,288 94,142" />
                  <polygon points="230,102 332,160 332,270 230,328 128,270 128,160" />
                  <line x1="94" y1="142" x2="366" y2="288" />
                  <line x1="366" y1="142" x2="94" y2="288" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <circle className={styles.sliceHighlightContour} cx="230" cy="215" r="118" strokeDasharray="28 12 8 12" />
                  <circle className={styles.sliceCyanContour} cx="230" cy="215" r="86" />
                  <path className={styles.sliceHighlightContour} d="M 148 168 Q 230 124 312 168 M 148 262 Q 230 306 312 262" />
                  <circle className={styles.sliceNodeDot} cx="230" cy="97" r="3" />
                  <circle className={styles.sliceNodeDot} cx="230" cy="333" r="3" />
                  <circle className={styles.sliceNodeDot} cx="112" cy="215" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="348" cy="215" r="2.8" />
                </g>
              </svg>
            </div>

            {/* 切片 3：中枢关节间隙与多部位骨骼轴线切片 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane3}`} data-slice-plane data-slice-index="2">
              <svg className={styles.sliceSvg} viewBox="0 0 420 400">
                <path className={styles.sliceCornerMark} d="M 14 34 L 14 14 L 34 14 M 386 14 L 406 14 L 406 34 M 14 366 L 14 386 L 34 386 M 386 386 L 406 386 L 406 366" />
                <text x="28" y="32" className={styles.sliceTag}>PLANE-03 // CORE RECONSTRUCTION</text>
                <g className={styles.sliceBaseContour}>
                  <circle cx="210" cy="200" r="144" />
                  <circle cx="210" cy="200" r="112" strokeDasharray="6 6" />
                  <path d="M 66 200 C 122 146, 298 146, 354 200" />
                  <path d="M 66 200 C 122 254, 298 254, 354 200" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 88 156 C 138 106, 282 106, 332 156" />
                  <path className={styles.sliceHighlightContour} d="M 88 244 C 138 294, 282 294, 332 244" />
                  <ellipse className={styles.sliceCyanContour} cx="210" cy="200" rx="136" ry="72" />
                  <ellipse className={styles.sliceCyanContour} cx="210" cy="200" rx="72" ry="136" />
                  <circle className={styles.sliceNodeDot} cx="88" cy="156" r="3" />
                  <circle className={styles.sliceNodeDot} cx="332" cy="156" r="3" />
                  <circle className={styles.sliceNodeDot} cx="88" cy="244" r="3" />
                  <circle className={styles.sliceNodeDot} cx="332" cy="244" r="3" />
                </g>
              </svg>
            </div>

            {/* 切片 4：皮质边缘梯度与谐波轮廓切片 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane4}`} data-slice-plane data-slice-index="3">
              <svg className={styles.sliceSvg} viewBox="0 0 380 360">
                <path className={styles.sliceCornerMark} d="M 14 32 L 14 14 L 32 14 M 348 14 L 366 14 L 366 32 M 14 328 L 14 346 L 32 346 M 348 346 L 366 346 L 366 328" />
                <text x="270" y="30" className={styles.sliceTag}>PLANE-04 // CORTICAL</text>
                <g className={styles.sliceBaseContour}>
                  <rect x="58" y="54" width="264" height="252" rx="42" />
                  <line x1="58" y1="180" x2="112" y2="180" />
                  <line x1="268" y1="180" x2="322" y2="180" />
                  <line x1="190" y1="54" x2="190" y2="104" />
                  <line x1="190" y1="256" x2="190" y2="306" />
                </g>
                <g className={styles.sliceLatentGroup}>
                  <path className={styles.sliceHighlightContour} d="M 88 124 C 118 82, 262 82, 292 124 M 88 236 C 118 278, 262 278, 292 236" />
                  <circle className={styles.sliceCyanContour} cx="190" cy="180" r="98" />
                  <circle className={styles.sliceNodeDot} cx="88" cy="124" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="292" cy="124" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="88" cy="236" r="2.8" />
                  <circle className={styles.sliceNodeDot} cx="292" cy="236" r="2.8" />
                </g>
              </svg>
            </div>

            {/* 切片 5：近端标定十字与曝光窗位刻度切片 */}
            <div className={`${styles.slicePlane} ${styles.slicePlane5}`} data-slice-plane data-slice-index="4">
              <svg className={styles.sliceSvg} viewBox="0 0 340 320">
                <path className={styles.sliceCornerMark} d="M 12 28 L 12 12 L 28 12 M 312 12 L 328 12 L 328 28 M 12 292 L 12 308 L 28 308 M 312 308 L 328 308 L 328 292" />
                <text x="24" y="28" className={styles.sliceTag}>PLANE-05 // FIDUCIAL</text>
                <g className={styles.sliceLatentGroup}>
                  <circle className={styles.sliceHighlightContour} cx="170" cy="160" r="108" strokeDasharray="16 24" />
                  <path className={styles.sliceCyanContour} d="M 44 160 L 82 160 M 258 160 L 296 160 M 170 36 L 170 72 M 170 248 L 170 284" />
                  <circle className={styles.sliceNodeDot} cx="170" cy="52" r="2.5" />
                  <circle className={styles.sliceNodeDot} cx="170" cy="268" r="2.5" />
                  <circle className={styles.sliceNodeDot} cx="62" cy="160" r="2.5" />
                  <circle className={styles.sliceNodeDot} cx="278" cy="160" r="2.5" />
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

          {/* 中央文字与按钮背景遮罩，保证主标题和 START 清晰醒目 */}
          <div className={styles.centralReadabilityShield} />
        </div>
      </div>

      {/* ==================== 3. 近景层：粒子画布、虚化景深光点与鼠标局部光晕 ==================== */}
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
              <svg
                className={styles.startHaloSvg}
                viewBox="0 0 260 260"
                aria-hidden="true"
              >
                <g className={styles.haloOuterRing}>
                  <circle
                    cx="130"
                    cy="130"
                    r="120"
                    fill="none"
                    stroke="rgba(94, 234, 212, 0.42)"
                    strokeWidth="1.2"
                    strokeDasharray="36 14 8 14 72 20"
                  />
                  <circle cx="130" cy="10" r="2.8" fill="#e6fffb" />
                  <circle cx="130" cy="250" r="2.4" fill="#5eead4" />
                </g>
                <g className={styles.haloInnerRing}>
                  <circle
                    cx="130"
                    cy="130"
                    r="106"
                    fill="none"
                    stroke="rgba(56, 189, 248, 0.36)"
                    strokeWidth="1"
                    strokeDasharray="18 12 4 12"
                  />
                  <circle cx="24" cy="130" r="2.2" fill="#38bdf8" />
                  <circle cx="236" cy="130" r="2.2" fill="#38bdf8" />
                </g>
              </svg>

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
                <span className={styles.startLabel}>START</span>
                <span className={styles.startHelper}>进入阅片工作台</span>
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
