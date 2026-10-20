"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, LogOut } from "lucide-react";
import styles from "./session-controls.module.css";

function returnToLogin() {
  // A full document navigation discards the workspace's in-memory images and reports.
  window.location.replace("/?login=1");
}

export async function authenticatedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, { ...init, credentials: "same-origin" });
  if (response.status === 401) {
    returnToLogin();
    throw new DOMException("登录已过期，请重新登录。", "AbortError");
  }
  return response;
}

export default function SessionControls() {
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");
  const loggingOutRef = useRef(false);
  const logoutRequestRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    let expiryTimer: number | undefined;
    let retryTimer: number | undefined;
    let requestTimer: number | undefined;
    let sessionRequest: AbortController | null = null;
    let knownExpiry = 0;

    function clearExpiry() {
      window.clearTimeout(expiryTimer);
      expiryTimer = undefined;
    }

    function scheduleExpiry(expiresAt: number) {
      clearExpiry();
      knownExpiry = expiresAt;
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        returnToLogin();
        return;
      }
      expiryTimer = window.setTimeout(() => {
        if (Date.now() >= expiresAt) returnToLogin();
        else scheduleExpiry(expiresAt);
      }, Math.min(remaining, 2_147_483_647));
    }

    function retrySession() {
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => { void checkSession(); }, 30_000);
    }

    async function checkSession() {
      if (!active || sessionRequest) return;
      if (knownExpiry && Date.now() >= knownExpiry) {
        returnToLogin();
        return;
      }
      window.clearTimeout(retryTimer);
      const controller = new AbortController();
      sessionRequest = controller;
      requestTimer = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch("/api/auth/session", {
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!active) return;
        if (response.status === 401) {
          returnToLogin();
          return;
        }
        if (!response.ok) {
          retrySession();
          return;
        }
        const data: unknown = await response.json();
        if (!active) return;
        if (data && typeof data === "object" && "expiresAt" in data && typeof data.expiresAt === "number"
          && Number.isFinite(data.expiresAt) && data.expiresAt > 0) {
          scheduleExpiry(data.expiresAt);
        } else {
          retrySession();
        }
      } catch {
        if (active) retrySession();
      } finally {
        window.clearTimeout(requestTimer);
        sessionRequest = null;
      }
    }

    function recheckWhenVisible() {
      if (document.visibilityState === "visible") void checkSession();
    }

    function recheckOnPageShow() {
      void checkSession();
    }

    void checkSession();
    document.addEventListener("visibilitychange", recheckWhenVisible);
    window.addEventListener("pageshow", recheckOnPageShow);
    return () => {
      active = false;
      mountedRef.current = false;
      clearExpiry();
      window.clearTimeout(retryTimer);
      window.clearTimeout(requestTimer);
      sessionRequest?.abort();
      logoutRequestRef.current?.abort();
      document.removeEventListener("visibilitychange", recheckWhenVisible);
      window.removeEventListener("pageshow", recheckOnPageShow);
    };
  }, []);

  async function handleLogout() {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);
    setError("");
    const controller = new AbortController();
    logoutRequestRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    let leaving = false;
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!mountedRef.current) return;
      if (response.status === 401) {
        leaving = true;
        returnToLogin();
        return;
      }
      const data: unknown = await response.json().catch(() => null);
      if (!mountedRef.current) return;
      if (response.ok && data && typeof data === "object" && "ok" in data && data.ok === true) {
        leaving = true;
        window.location.replace("/");
      } else {
        setError("退出未成功，请重试。");
      }
    } catch {
      if (mountedRef.current) setError("退出未成功，请检查网络后重试。");
    } finally {
      window.clearTimeout(timer);
      logoutRequestRef.current = null;
      if (!leaving) {
        loggingOutRef.current = false;
        if (mountedRef.current) setLoggingOut(false);
      }
    }
  }

  return (
    <div className={styles.controls}>
      <button
        className={styles.button}
        type="button"
        onClick={handleLogout}
        disabled={loggingOut}
        aria-busy={loggingOut}
        aria-label={loggingOut ? "正在退出登录" : "退出登录"}
        aria-describedby={error ? "session-logout-error" : undefined}
        title="退出登录"
      >
        {loggingOut
          ? <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
          : <LogOut size={16} aria-hidden="true" />}
        <span className={styles.label}>{loggingOut ? "正在退出" : "退出登录"}</span>
      </button>
      {error && <p className={styles.error} role="alert" id="session-logout-error">{error}</p>}
    </div>
  );
}
