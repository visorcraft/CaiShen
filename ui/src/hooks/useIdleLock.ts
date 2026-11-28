import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import type { LockReason } from "./appDefaults";

const ACTIVITY_EVENTS = [
  "mousemove",
  "mousedown",
  "keydown",
  "touchstart",
  "pointerdown",
  "wheel",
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
 * Enforces idle auto-lock (including sleep/wake clock-jump checks), mobile
 * background/app-switcher lock, and native Tauri `caishen://force-lock` handling
 * while unlocked.
 *
 * Activity listeners record only a numeric timestamp (zero `clearTimeout`/`setTimeout`
 * churn on mousemove, wheel, or keydown). If the OS suspended timers during sleep,
 * incoming wake/activity events lock immediately instead of resetting `lastActivity`.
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
  const onLockRef = useRef(onLock);

  useLayoutEffect(() => {
    onLockRef.current = onLock;
  }, [onLock]);

  const clearIdleTimer = useCallback(() => {
    if (activeTimerRef.current !== null) {
      window.clearTimeout(activeTimerRef.current);
      activeTimerRef.current = null;
    }
  }, [activeTimerRef]);

  // Idle auto-lock timer with OS sleep/wake clock-jump enforcement.
  // When `idleMinutes <= 0` (i.e. `0` = Never auto-lock), do not arm any idle timer
  // or activity listeners; manual lock and mobile background lock remain active.
  useEffect(() => {
    if (!unlocked || idleMinutes <= 0) {
      clearIdleTimer();
      return;
    }

    const timeoutMs = idleMinutes * 60 * 1000;
    let lastActivity = Date.now();
    let lockedForEffect = false;

    const triggerIdleLock = () => {
      if (lockedForEffect) {
        return;
      }
      lockedForEffect = true;
      clearIdleTimer();
      onLockRef.current("idle");
    };

    const scheduleCheck = (delayMs: number) => {
      if (lockedForEffect) {
        return;
      }
      if (activeTimerRef.current !== null) {
        window.clearTimeout(activeTimerRef.current);
      }
      activeTimerRef.current = window.setTimeout(() => {
        const elapsed = Date.now() - lastActivity;
        if (elapsed >= timeoutMs) {
          triggerIdleLock();
        } else {
          scheduleCheck(timeoutMs - elapsed);
        }
      }, Math.max(1, delayMs));
    };

    const recordActivity = () => {
      if (lockedForEffect) {
        return;
      }
      const now = Date.now();
      if (now - lastActivity >= timeoutMs) {
        triggerIdleLock();
        return;
      }
      lastActivity = now;
    };

    const handleDesktopVisibilityWake = () => {
      if (!document.hidden && Date.now() - lastActivity >= timeoutMs) {
        triggerIdleLock();
      }
    };

    for (const ev of ACTIVITY_EVENTS) {
      window.addEventListener(ev, recordActivity, { passive: true });
    }
    if (!isMobile) {
      document.addEventListener("visibilitychange", handleDesktopVisibilityWake);
    }
    scheduleCheck(timeoutMs);

    return () => {
      for (const ev of ACTIVITY_EVENTS) {
        window.removeEventListener(ev, recordActivity);
      }
      if (!isMobile) {
        document.removeEventListener("visibilitychange", handleDesktopVisibilityWake);
      }
      clearIdleTimer();
    };
  }, [unlocked, idleMinutes, isMobile, activeTimerRef, clearIdleTimer]);

  // Mobile background/app-switcher lock: leaving foreground or losing focus immediately locks.
  useEffect(() => {
    if (!unlocked || !isMobile) {
      return;
    }
    const handleVisibilityChange = () => {
      if (document.hidden) {
        onLockRef.current("background");
      }
    };
    const handlePageHide = () => {
      onLockRef.current("background");
    };
    const handleWindowBlur = () => {
      onLockRef.current("background");
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [unlocked, isMobile]);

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
        onLockRef.current("background");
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
  }, [unlocked]);

  return { clearIdleTimer };
}
