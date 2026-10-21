"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, ScanLine, X } from "lucide-react";
import styles from "./login-form.module.css";

function retryDelay(value: string | null): number {
  if (!value) return 0;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) ? seconds : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(delay) ? Math.max(0, Math.ceil(delay)) : 0;
}

export default function LoginForm({ onClose, onSuccess, leaving = false }: { onClose: () => void; onSuccess: () => void; leaving?: boolean }) {
  const [phase, setPhase] = useState<"opening" | "open" | "closing">("opening");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [invalidCredentials, setInvalidCredentials] = useState(false);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const backdropPointerRef = useRef(false);
  const pendingRef = useRef(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const requestRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    let enterFrame = 0;
    let readyFrame = 0;
    if (dialog && !dialog.open) dialog.showModal();
    usernameRef.current?.focus({ preventScroll: true });
    // Paint the initial hidden pose before promoting the card to its open pose.
    enterFrame = window.requestAnimationFrame(() => {
      readyFrame = window.requestAnimationFrame(() => {
        if (!closingRef.current) setPhase("open");
      });
    });
    return () => {
      mountedRef.current = false;
      window.cancelAnimationFrame(enterFrame);
      window.cancelAnimationFrame(readyFrame);
      window.clearTimeout(closeTimerRef.current);
      requestRef.current?.abort();
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    if (retrySeconds <= 0) return;
    const timer = window.setTimeout(() => setRetrySeconds((remaining) => Math.max(0, remaining - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [retrySeconds]);

  function requestClose() {
    if (closingRef.current || leaving) return;
    closingRef.current = true;
    setPhase("closing");
    requestRef.current?.abort();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
    } else {
      closeTimerRef.current = window.setTimeout(onClose, 160);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || closingRef.current || leaving || retrySeconds > 0) return;
    const formData = new FormData(event.currentTarget);
    const username = String(formData.get("username") ?? "");
    const password = String(formData.get("password") ?? "");
    pendingRef.current = true;
    setSubmitting(true);
    setError("");
    setInvalidCredentials(false);

    const controller = new AbortController();
    requestRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 15000);
    let authenticated = false;

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ username, password }),
        signal: controller.signal,
      });
      const data: unknown = await response.json().catch(() => null);
      if (!mountedRef.current || closingRef.current) return;

      if (response.status === 200 && data && typeof data === "object" && "ok" in data && data.ok === true) {
        authenticated = true;
        onSuccess();
        return;
      }

      if (response.status === 401) {
        setError("账号或密码错误，请输入管理员提供的账号密码。");
        setInvalidCredentials(true);
        if (passwordRef.current) {
          passwordRef.current.value = "";
          passwordRef.current.focus();
        }
      } else if (response.status === 429) {
        const message = data && typeof data === "object" && "error" in data && typeof data.error === "string"
          ? data.error.slice(0, 300)
          : "尝试次数较多，请稍后重试。";
        setError(message);
        setRetrySeconds(retryDelay(response.headers.get("Retry-After")));
      } else {
        setError("暂时无法登录，请稍后重试。");
      }
    } catch {
      if (mountedRef.current && !closingRef.current) {
        setError(controller.signal.aborted ? "连接超时，请重新登录。" : "连接未成功，请检查网络后重试。");
      }
    } finally {
      window.clearTimeout(timer);
      requestRef.current = null;
      if (!authenticated) {
        pendingRef.current = false;
        if (mountedRef.current) setSubmitting(false);
      }
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      data-state={leaving ? "leaving" : phase}
      aria-labelledby="login-title"
      aria-describedby="login-description"
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onPointerDown={(event) => { backdropPointerRef.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (event.target === event.currentTarget && backdropPointerRef.current) requestClose();
        backdropPointerRef.current = false;
      }}
    >
      <section className={styles.card}>
        <button className={styles.closeButton} type="button" aria-label="关闭登录" onClick={requestClose} disabled={phase === "closing" || leaving}>
          <X size={19} aria-hidden="true" />
        </button>
        <div className={styles.brand}>
          <span className={styles.brandMark}><ScanLine size={25} strokeWidth={1.6} aria-hidden="true" /></span>
          <span>阅片搭子</span>
        </div>
        <header className={styles.heading}>
          <div className={styles.eyebrow}><span /> 授权访问</div>
          <h2 id="login-title">登录阅片搭子</h2>
          <p id="login-description">请输入管理员提供的账号密码</p>
        </header>

        <form className={styles.form} onSubmit={handleSubmit} aria-busy={submitting || leaving}>
          <div className={styles.field}>
            <label htmlFor="login-username">账号</label>
            <input
              ref={usernameRef}
              id="login-username"
              name="username"
              type="text"
              placeholder="请输入账号"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={128}
              readOnly={submitting || phase === "closing" || leaving}
              aria-invalid={invalidCredentials || undefined}
              aria-describedby={error ? "login-description login-error" : "login-description"}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="login-password">密码</label>
            <div className={styles.passwordField}>
              <input
                ref={passwordRef}
                id="login-password"
                name="password"
                type={passwordVisible ? "text" : "password"}
                placeholder="请输入密码"
                autoComplete="current-password"
                required
                maxLength={1024}
                readOnly={submitting || phase === "closing" || leaving}
                aria-invalid={invalidCredentials || undefined}
                aria-describedby={error ? "login-description login-error" : "login-description"}
              />
              <button
                className={styles.visibilityButton}
                type="button"
                aria-label={passwordVisible ? "隐藏密码" : "显示密码"}
                aria-pressed={passwordVisible}
                aria-controls="login-password"
                disabled={submitting || phase === "closing" || leaving}
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                {passwordVisible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>
          {error && (
            <div className={styles.error}>
              <p id="login-error" role="alert">{error}</p>
              {retrySeconds > 0 && <p className={styles.retry}>可在 {retrySeconds} 秒后重试。</p>}
            </div>
          )}
          <button className={styles.submit} type="submit" disabled={submitting || phase === "closing" || leaving || retrySeconds > 0}>
            <span>{submitting ? "正在登录" : "登录"}</span>
            {submitting
              ? <LoaderCircle size={18} className={styles.spinner} aria-hidden="true" />
              : <ArrowRight size={18} aria-hidden="true" />}
          </button>
        </form>

        <footer className={styles.footer}>
          <LockKeyhole size={13} strokeWidth={1.8} aria-hidden="true" />
          <span>仅限授权访问</span>
        </footer>
      </section>
    </dialog>
  );
}
