"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import LandingMotion from "@/components/landing-motion";
import styles from "./landing.module.css";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

function subscribeMotion(update: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}

export default function LandingPage() {
  const router = useRouter();
  const reduced = useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(reducedMotionQuery).matches,
    () => false,
  );
  const [launching, setLaunching] = useState(false);
  const interactionRef = useRef<HTMLDivElement>(null);
  const launchTimer = useRef<number | null>(null);

  useEffect(() => {
    function clearLaunch() {
      if (launchTimer.current !== null) window.clearTimeout(launchTimer.current);
      launchTimer.current = null;
    }
    function reset() {
      clearLaunch();
      setLaunching(false);
    }
    function onShow(event: PageTransitionEvent) {
      if (event.persisted) reset();
    }
    window.addEventListener("pageshow", onShow);
    window.addEventListener("popstate", reset);
    return () => {
      clearLaunch();
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("popstate", reset);
    };
  }, []);

  function handleStartClick(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (launching || launchTimer.current !== null) {
      event.preventDefault();
      return;
    }
    if (event.detail === 0 || reduced) {
      try {
        window.sessionStorage.removeItem("landing-workbench-light");
      } catch {
        /* Optional transition. */
      }
      return;
    }

    event.preventDefault();
    setLaunching(true);
    launchTimer.current = window.setTimeout(() => {
      launchTimer.current = null;
      try {
        window.sessionStorage.setItem("landing-workbench-light", String(Date.now()));
      } catch {
        /* Optional transition. */
      }
      router.push("/workbench");
    }, 830);
  }

  return (
    <div className={styles.landingRoot} data-landing-root data-launching={launching}>
      <header className={styles.header}>
        <div className={styles.wrap}>
          <a href="#top" className={styles.skipLink}>
            跳到主要内容
          </a>
          <Link className={styles.brand} href="/" aria-label="阅片搭子首页">
            <svg
              viewBox="0 0 32 32"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M11 3H7a4 4 0 0 0-4 4v4m18-8h4a4 4 0 0 1 4 4v4M3 21v4a4 4 0 0 0 4 4h4m10 0h4a4 4 0 0 0 4-4v-4" />
              <path d="M9 16h14M16 9v14" strokeWidth="3.1" />
            </svg>
            阅片搭子
          </Link>
        </div>
      </header>
      <main id="top" className={styles.hero}>
        <div className={styles.wrap}>
          <div className={styles.turn} ref={interactionRef} aria-hidden="true" />
          <div className={styles.heroText}>
            <h1 aria-label="阅片搭子">
              <span>阅</span>
              <span>片</span>
              <span>搭</span>
              <span>子</span>
            </h1>
            <p className={styles.lead}>多部位 X 线影像辅助分析</p>
            <Link
              href="/workbench"
              prefetch={false}
              className={styles.start}
              onClick={handleStartClick}
              aria-disabled={launching || undefined}
              data-start-control
            >
              <span>进入阅片工作台</span>
              <ArrowRight className={styles.arrow} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <LandingMotion
          className={styles.flow}
          interactionRef={interactionRef}
          reducedMotion={reduced}
          launching={launching}
        />
      </main>
      <div className={styles.veil} aria-hidden="true" />
    </div>
  );
}
