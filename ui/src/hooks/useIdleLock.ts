import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import type { LockReason } from "./appDefaults";

const ACTIVITY_EVENTS = [
  "mousemove",
  "mousedown",
  "keydown",
  "touchstart",
  "focus",
] as const;

export interface UseIdleLockOptions {
  unlocked: boolean;
  idleMinutes: number;
  isMobile: boolean;
  onLock: (reason: LockReason) => void;
  timerRef?: MutableRefObject<number | null>;
}

export interface UseIdleLockResult {
  clearIdleTimer: () => void;
}

/**
 * Enforces idle auto-lock, mobile background/app-switcher lock, and native Tauri
 * `caishen://force-lock` event handling while unlocked.
 *
 * Activity listeners record only a numeric timestamp (zero `clearTimeout`/`setTimeout`
 * churn on mousemove or keydown). The timer checks elapsed inactivity on wake and
 * reschedules for the remaining window if recent activity occurred.
 */
export function useIdleLock({
  unlocked,
  idleMinutes,
  isMobile,
  onLock,
  timerRef,
}: UseIdleLockOptions): UseIdleLockResult {
  const internalTimerRef = useRef<number | null>(null);
  const activeTimerRef = timerRef ?? internalTimerRef;

  const clearIdleTimer = useCallback(() => {
    if (activeTimerRef.current !== null) {
      window.clearTimeout(activeTimerRef.current);
      activeTimerRef.current = null;
    }
  }, [activeTimerRef]);

  // Idle auto-lock timer.
  useEffect(() => {
    if (!unlocked) {
      clearIdleTimer();
      return;
    }

    const minutes = idleMinutes > 0 ? idleMinutes : 5;
    const timeoutMs = minutes * 60 * 1000;
    let lastActivity = Date.now();

    const scheduleCheck = (delayMs: number) => {
      if (activeTimerRef.current !== null) {
        window.clearTimeout(activeTimerRef.current);
      }
      activeTimerRef.current = window.setTimeout(() => {
        const elapsed = Date.now() - lastActivity;
        if (elapsed >= timeoutMs) {
          activeTimerRef.current = null;
          onLock("idle");
        } else {
          scheduleCheck(timeoutMs - elapsed);
        }
      }, Math.max(1, delayMs));
    };

    const recordActivity = () => {
      lastActivity = Date.now();
    };

    for (const ev of ACTIVITY_EVENTS) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }
    scheduleCheck(timeoutMs);

    return () => {
      for (const ev of ACTIVITY_EVENTS) {
        window.removeEventListener(ev, recordActivity);
      }
      clearIdleTimer();
    };
  }, [unlocked, idleMinutes, onLock, activeTimerRef, clearIdleTimer]);

  // Mobile background/app-switcher lock: leaving foreground or losing focus immediately locks.
  useEffect(() => {
    if (!unlocked || !isMobile) {
      return;
    }
    const handleVisibilityChange = () => {
      if (document.hidden) {
        onLock("background");
      }
    };
    const handlePageHide = () => {
      onLock("background");
    };
    const handleWindowBlur = () => {
      onLock("background");
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [unlocked, isMobile, onLock]);

  // Native Tauri force-lock event (`apps/mobile/src/lib.rs` & `platform.rs`).
  useEffect(() => {
    if (
      !unlocked ||
      typeof window === "undefined" ||
      !("__TAURI_INTERNALS__" in window)
    ) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen("caishen://force-lock", () => {
      if (!cancelled) {
        onLock("background");
      }
    })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore event subscription error outside full Tauri runtime.
      });
    return () => {
      cancelled = true;
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
    };
  }, [unlocked, onLock]);

  return { clearIdleTimer };
}
