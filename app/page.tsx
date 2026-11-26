"use client";

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowRight, Download, LoaderCircle, ScanLine } from "lucide-react";
import LoginForm from "@/components/login-form";
import styles from "./landing.module.css";

// GSAP initializes a timer on import. Keep its module out of Workers SSR.
const LandingMotion = dynamic(() => import("@/components/landing-motion"), { ssr: false });

// Static strands keep the composition intact before WebGL starts or when it is
// unavailable. Fixed precision gives identical server and browser markup.
const PARTICLE_POSTER = Array.from({ length: 44 }, (_, strand) => {
  const lane = ((strand + 0.5) * 0.618033988749895) % 1;
  const v = Math.sin((lane - 0.5) * Math.PI) * 0.5;
  const points = Array.from({ length: 100 }, (_, index) => {
    const u = index / 99 - 0.5;
    const x = u * 5.45;
    const taper = 0.22 + 0.78 * Math.pow(Math.max(0, Math.cos(u * Math.PI)), 1.8);
    const y = v * 2.05 * taper * (1 + 0.12 * Math.sin(u * 2.8));
    const z = Math.sin(u * 5.6 + v * 1.2) * 0.25 + Math.cos(v * Math.PI) * 0.38
      + Math.sin(u * Math.PI * 1.7 + 0.4) * 0.88;
    const twist = u * 3.2;
    let py = y * Math.cos(twist) - z * Math.sin(twist) + Math.sin(u * Math.PI * 1.7) * 0.62;
    let pz = y * Math.sin(twist) + z * Math.cos(twist);
    [py, pz] = [py * Math.cos(0.32) - pz * Math.sin(0.32), py * Math.sin(0.32) + pz * Math.cos(0.32)];
    const px = x * Math.cos(-0.3) - py * Math.sin(-0.3) + 1.36;
    py = x * Math.sin(-0.3) + py * Math.cos(-0.3) + 0.08;
    const depth = 6.45 - pz;
    return `${(720 + px * 2.52 * 450 / depth).toFixed(2)},${(450 - py * 2.52 * 450 / depth).toFixed(2)}`;
  }).join(" ");
  return { points, opacity: (0.16 + lane * 0.24).toFixed(2) };
});

export default function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const launchingRef = useRef(false);
  const launchTimerRef = useRef<number | null>(null);
  const sessionRequestRef = useRef<AbortController | null>(null);
  const instantLaunchRef = useRef(false);
  const mountedRef = useRef(false);

  const [paused, setPaused] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [checkingSession, setCheckingSession] = useState(false);
  const [loginScenePaused, setLoginScenePaused] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    const url = new URL(window.location.href);
    if (url.searchParams.get("login") === "1") {
      setLoginOpen(true);
      url.searchParams.delete("login");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }

    const resetLaunchState = (event: Event) => {
      if (event.type === "pageshow" && !(event as PageTransitionEvent).persisted) return;
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
      launchingRef.current = false;
      sessionRequestRef.current?.abort();
      sessionRequestRef.current = null;
      setLaunching(false);
      setLoginOpen(false);
      setCheckingSession(false);
    };

    window.addEventListener("pageshow", resetLaunchState);
    window.addEventListener("popstate", resetLaunchState);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("pageshow", resetLaunchState);
      window.removeEventListener("popstate", resetLaunchState);
      sessionRequestRef.current?.abort();
      if (launchTimerRef.current !== null) {
        window.clearTimeout(launchTimerRef.current);
        launchTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!loginOpen) { setLoginScenePaused(false); return; }
    // Let the silk continue while the dialog settles, then stop work behind it.
    const timer = window.setTimeout(() => setLoginScenePaused(true), 280);
    return () => window.clearTimeout(timer);
  }, [loginOpen]);

  function startWorkbench(fromLogin = false) {
    if (launchingRef.current) return;
    launchingRef.current = true;
    setLaunching(true);
    if ((!fromLogin && instantLaunchRef.current) || paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      try { window.sessionStorage.removeItem("landing-workbench-light"); } catch { /* Storage can be unavailable. */ }
      window.location.assign("/workbench");
      return;
    }
    launchTimerRef.current = window.setTimeout(() => {
      launchTimerRef.current = null;
      try {
        window.sessionStorage.setItem("landing-workbench-light", String(Date.now()));
      } catch { /* Navigation must also work when session storage is disabled. */ }
      // A fresh request prevents a previously cached anonymous redirect being reused.
      window.location.assign("/workbench");
    }, fromLogin ? 300 : 780);
  }

  async function handleStartClick(event: ReactMouseEvent<HTMLAnchorElement>) {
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

    event.preventDefault();
    if (launchingRef.current || sessionRequestRef.current || loginOpen) return;
    instantLaunchRef.current = event.detail === 0;
    const controller = new AbortController();
    sessionRequestRef.current = controller;
    setCheckingSession(true);
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch("/api/auth/session", { cache: "no-store", credentials: "same-origin", signal: controller.signal });
      const session: unknown = await response.json();
      if (!mountedRef.current || sessionRequestRef.current !== controller) return;
      if (response.ok && session && typeof session === "object" && "authenticated" in session && session.authenticated === true) startWorkbench();
      else setLoginOpen(true);
    } catch {
      if (mountedRef.current && sessionRequestRef.current === controller) setLoginOpen(true);
    } finally {
      window.clearTimeout(timeout);
      if (sessionRequestRef.current === controller) {
        sessionRequestRef.current = null;
        if (mountedRef.current) setCheckingSession(false);
      }
    }
  }

  return (
    <div
      ref={rootRef}
      className={`${styles.landingRoot} ${paused ? styles.paused : ""}`}
      data-landing-root
      data-auth-state={launching ? "leaving" : loginOpen ? "login" : checkingSession ? "checking" : "idle"}
      data-login-open={loginOpen || undefined}
    >
      <LandingMotion
        rootRef={rootRef}
        canvasRef={canvasRef}
        paused={paused || loginScenePaused || (launching && loginOpen)}
        launching={launching && !loginOpen}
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
          {PARTICLE_POSTER.map((strand, index) => (
            <polyline key={index} points={strand.points} fill="none" stroke="#5a8998" strokeWidth="1" opacity={strand.opacity} />
          ))}
        </svg>
        <canvas ref={canvasRef} className={styles.particleCanvas} />
        <div className={styles.launchLight} data-launch-light />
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
              prefetch={false}
              className={`${styles.startButton} ${launching ? styles.startButtonLaunching : ""}`}
              onClick={handleStartClick}
              aria-disabled={checkingSession || launching}
              aria-haspopup="dialog"
              data-start-control
            >
              <span className={styles.startTextCol}>
                <span className={styles.startLabel}>START</span>
                <span className={styles.startDivider} aria-hidden="true" />
                <span className={styles.startHelper} aria-live="polite">{checkingSession ? "正在验证登录…" : "进入阅片工作台"}</span>
              </span>
              <span className={styles.startIconBadge} aria-hidden="true" data-start-badge>
                {checkingSession ? <LoaderCircle size={18} className={styles.sessionSpinner} /> : <ArrowRight size={18} />}
              </span>
            </Link>
            <div className={styles.downloadLinks}>
              <a className={styles.motionToggle} href="https://github.com/SonnyHC/yuepiandazi-site/releases/latest/download/YuepianDazi-macOS-arm64.dmg" title="macOS · Apple 芯片">
                <Download size={15} aria-hidden="true" />下载macOS版
              </a>
              <a className={styles.motionToggle} href="https://github.com/SonnyHC/yuepiandazi-site/releases/latest/download/YuepianDazi-Windows-x64.exe" title="Windows · x64">
                <Download size={15} aria-hidden="true" />下载windows版
              </a>
            </div>
          </div>
        </main>

        <footer className={styles.bottomBar} data-bottom-bar>
          <p className={styles.footerNote} data-intro-item>
            教学科研原型 · 结果需由专业医师复核
          </p>
        </footer>
      </div>

      {/* 光幕展开再收成顶部光带，以工作台底色衔接 */}
      <div
        className={`${styles.transitionVeil} ${launching ? styles.transitionVeilActive : ""} ${launching && loginOpen ? styles.transitionVeilFromLogin : ""}`}
        aria-hidden="true"
      />
      {loginOpen && <LoginForm
        leaving={launching}
        onClose={() => setLoginOpen(false)}
        onSuccess={() => startWorkbench(true)}
      />}
    </div>
  );
}
