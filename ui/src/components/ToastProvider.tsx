// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";

export type ToastKind = "success" | "info" | "warning" | "error";

export interface PushToastInput {
  readonly kind: ToastKind;
  readonly text: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly durationMs?: number;
}

export interface ToastItem extends PushToastInput {
  readonly id: number;
}

export interface ToastController {
  pushToast: (input: PushToastInput) => number;
  dismissToast: (id: number) => void;
  clearToasts: () => void;
}

const MAX_VISIBLE_TOASTS = 3;
const DEFAULT_TOAST_DURATION_MS = 3500;
const MIN_RESUME_DURATION_MS = 250;

const NOOP_TOAST_CONTROLLER: ToastController = {
  pushToast: () => 0,
  dismissToast: () => {},
  clearToasts: () => {},
};

const ToastContext = createContext<ToastController>(NOOP_TOAST_CONTROLLER);

export function useToast(): ToastController {
  return useContext(ToastContext);
}

interface ToastTimerEntry {
  timerId: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
  hovered: boolean;
  focused: boolean;
}

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, ToastTimerEntry>>(new Map());

  const clearTimerFor = useCallback((id: number) => {
    const entry = timersRef.current.get(id);
    if (entry?.timerId !== null && entry?.timerId !== undefined) {
      clearTimeout(entry.timerId);
    }
    timersRef.current.delete(id);
  }, []);

  const dismissToast = useCallback(
    (id: number) => {
      clearTimerFor(id);
      setToasts((prev) => {
        if (!prev.some((item) => item.id === id)) {
          return prev;
        }
        return prev.filter((item) => item.id !== id);
      });
    },
    [clearTimerFor],
  );

  const scheduleAutoDismiss = useCallback(
    (id: number, delayMs: number) => {
      if (delayMs <= 0) {
        return;
      }
      const existing = timersRef.current.get(id);
      if (existing?.timerId !== null && existing?.timerId !== undefined) {
        clearTimeout(existing.timerId);
      }
      const timerId = setTimeout(() => {
        dismissToast(id);
      }, delayMs);
      timersRef.current.set(id, {
        timerId,
        remainingMs: delayMs,
        startedAt: Date.now(),
        hovered: existing?.hovered ?? false,
        focused: existing?.focused ?? false,
      });
    },
    [dismissToast],
  );

  const pauseToast = useCallback((id: number, reason: "hover" | "focus") => {
    const entry = timersRef.current.get(id);
    if (!entry) {
      return;
    }
    if (reason === "hover") {
      entry.hovered = true;
    } else {
      entry.focused = true;
    }
    if (entry.timerId !== null) {
      clearTimeout(entry.timerId);
      entry.timerId = null;
      const elapsed = Date.now() - entry.startedAt;
      entry.remainingMs = Math.max(MIN_RESUME_DURATION_MS, entry.remainingMs - elapsed);
    }
  }, []);

  const resumeToast = useCallback(
    (id: number, reason: "hover" | "focus") => {
      const entry = timersRef.current.get(id);
      if (!entry) {
        return;
      }
      if (reason === "hover") {
        entry.hovered = false;
      } else {
        entry.focused = false;
      }
      if (!entry.hovered && !entry.focused && entry.timerId === null && entry.remainingMs > 0) {
        scheduleAutoDismiss(id, entry.remainingMs);
      }
    },
    [scheduleAutoDismiss],
  );

  const pushToast = useCallback(
    (input: PushToastInput): number => {
      const id = nextIdRef.current++;
      const durationMs = input.durationMs ?? DEFAULT_TOAST_DURATION_MS;
      const item: ToastItem = {
        ...input,
        id,
      };
      setToasts((prev) => {
        const next = [...prev, item];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const overflow = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
          for (const dropped of overflow) {
            clearTimerFor(dropped.id);
          }
          return next.slice(next.length - MAX_VISIBLE_TOASTS);
        }
        return next;
      });
      if (durationMs > 0) {
        scheduleAutoDismiss(id, durationMs);
      }
      return id;
    },
    [clearTimerFor, scheduleAutoDismiss],
  );

  const clearToasts = useCallback(() => {
    for (const entry of timersRef.current.values()) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
      }
    }
    timersRef.current.clear();
    setToasts((prev) => (prev.length === 0 ? prev : []));
  }, []);

  useEffect(() => {
    return () => {
      for (const entry of timersRef.current.values()) {
        if (entry.timerId !== null) {
          clearTimeout(entry.timerId);
        }
      }
      timersRef.current.clear();
    };
  }, []);

  const controller = useMemo<ToastController>(
    () => ({
      pushToast,
      dismissToast,
      clearToasts,
    }),
    [clearToasts, dismissToast, pushToast],
  );

  return (
    <ToastContext.Provider value={controller}>
      {children}
      <div
        className="toast-stack"
        data-testid="toast-stack"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast-card toast-card--${toast.kind}`}
            role={toast.kind === "error" ? "alert" : "status"}
            aria-live={toast.kind === "error" ? "assertive" : "polite"}
            data-testid="toast-card"
            data-toast-id={toast.id}
            data-toast-kind={toast.kind}
            onMouseEnter={() => pauseToast(toast.id, "hover")}
            onMouseLeave={() => resumeToast(toast.id, "hover")}
            onFocus={() => pauseToast(toast.id, "focus")}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                resumeToast(toast.id, "focus");
              }
            }}
          >
            <span className="toast-text">{toast.text}</span>
            <div className="toast-actions">
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  className="toast-action-btn"
                  data-testid="toast-action-btn"
                  onClick={() => {
                    const action = toast.onAction;
                    dismissToast(toast.id);
                    action?.();
                  }}
                >
                  {toast.actionLabel}
                </button>
              )}
              <button
                type="button"
                className="toast-dismiss-btn"
                data-testid="toast-dismiss-btn"
                aria-label={t("toast-dismiss")}
                onClick={() => dismissToast(toast.id)}
              >
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
