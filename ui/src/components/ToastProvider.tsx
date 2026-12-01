// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { BannerToneIcon } from "./StatusBanner";
import { CloseIcon } from "./NavIcons";

export type ToastKind = "success" | "info" | "warning" | "error";

export interface PushToastInput {
  readonly kind: ToastKind;
  readonly text: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly durationMs?: number;
  /** Optional epoch captured before an async operation; drops push if clearToasts() ran since. */
  readonly expectedEpoch?: number;
}

export interface ToastItem extends PushToastInput {
  readonly id: number;
  readonly repeatCount: number;
  readonly revision: number;
  readonly resolvedDurationMs: number;
  readonly paused: boolean;
}

export interface ToastController {
  pushToast: (input: PushToastInput) => number;
  dismissToast: (id: number) => void;
  clearToasts: () => void;
  getToastEpoch: () => number;
  setLocked: (locked: boolean) => void;
}

const MAX_VISIBLE_TOASTS = 3;
const DEFAULT_TOAST_DURATION_MS = 3500;
const MIN_RESUME_DURATION_MS = 250;

const NOOP_TOAST_CONTROLLER: ToastController = {
  pushToast: () => 0,
  dismissToast: () => {},
  clearToasts: () => {},
  getToastEpoch: () => 0,
  setLocked: () => {},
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

interface ToastStore {
  readonly controller: ToastController;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => readonly ToastItem[];
  pauseToast: (id: number, reason: "hover" | "focus") => void;
  resumeToast: (id: number, reason: "hover" | "focus") => void;
  dispose: () => void;
}

function createToastStore(): ToastStore {
  let toasts: ToastItem[] = [];
  let nextId = 1;
  let toastEpoch = 0;
  let locked = false;
  const timers = new Map<number, ToastTimerEntry>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const clearTimerFor = (id: number) => {
    const entry = timers.get(id);
    if (entry?.timerId !== null && entry?.timerId !== undefined) {
      clearTimeout(entry.timerId);
    }
    timers.delete(id);
  };

  const dismissToast = (id: number) => {
    clearTimerFor(id);
    if (!toasts.some((item) => item.id === id)) {
      return;
    }
    toasts = toasts.filter((item) => item.id !== id);
    emit();
  };

  const scheduleAutoDismiss = (id: number, delayMs: number) => {
    if (delayMs <= 0) {
      return;
    }
    const existing = timers.get(id);
    if (existing?.timerId !== null && existing?.timerId !== undefined) {
      clearTimeout(existing.timerId);
    }
    const timerId = setTimeout(() => {
      dismissToast(id);
    }, delayMs);
    timers.set(id, {
      timerId,
      remainingMs: delayMs,
      startedAt: Date.now(),
      hovered: existing?.hovered ?? false,
      focused: existing?.focused ?? false,
    });
  };

  const pauseToast = (id: number, reason: "hover" | "focus") => {
    const entry = timers.get(id);
    if (!entry) {
      return;
    }
    const wasPaused = entry.hovered || entry.focused;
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
    if (!wasPaused) {
      toasts = toasts.map((item) => (item.id === id ? { ...item, paused: true } : item));
      emit();
    }
  };

  const resumeToast = (id: number, reason: "hover" | "focus") => {
    const entry = timers.get(id);
    if (!entry) {
      return;
    }
    const wasPaused = entry.hovered || entry.focused;
    if (reason === "hover") {
      entry.hovered = false;
    } else {
      entry.focused = false;
    }
    const stillPaused = entry.hovered || entry.focused;
    if (!stillPaused && entry.timerId === null && entry.remainingMs > 0) {
      scheduleAutoDismiss(id, entry.remainingMs);
    }
    if (wasPaused && !stillPaused) {
      toasts = toasts.map((item) => (item.id === id ? { ...item, paused: false } : item));
      emit();
    }
  };

  const pushToast = (input: PushToastInput): number => {
    if (locked) {
      return 0;
    }
    if (input.expectedEpoch !== undefined && input.expectedEpoch !== toastEpoch) {
      return 0;
    }
    const actionKey = input.actionLabel ?? "";
    const existingIdx = toasts.findIndex(
      (item) =>
        item.kind === input.kind &&
        item.text === input.text &&
        (item.actionLabel ?? "") === actionKey,
    );

    if (existingIdx !== -1) {
      const existing = toasts[existingIdx]!;
      const durationMs = input.durationMs ?? existing.resolvedDurationMs;
      const updated: ToastItem = {
        ...existing,
        onAction: input.onAction ?? existing.onAction,
        durationMs: input.durationMs ?? existing.durationMs,
        resolvedDurationMs: durationMs,
        repeatCount: existing.repeatCount + 1,
        revision: existing.revision + 1,
      };
      toasts = toasts.map((item, idx) => (idx === existingIdx ? updated : item));

      const timerEntry = timers.get(existing.id);
      if (durationMs > 0) {
        if (timerEntry && (timerEntry.hovered || timerEntry.focused)) {
          if (timerEntry.timerId !== null) {
            clearTimeout(timerEntry.timerId);
            timerEntry.timerId = null;
          }
          timerEntry.remainingMs = durationMs;
          timerEntry.startedAt = Date.now();
        } else {
          scheduleAutoDismiss(existing.id, durationMs);
        }
      } else {
        clearTimerFor(existing.id);
      }

      emit();
      return existing.id;
    }

    const id = nextId++;
    const durationMs = input.durationMs ?? DEFAULT_TOAST_DURATION_MS;
    const item: ToastItem = {
      ...input,
      id,
      repeatCount: 1,
      revision: 1,
      resolvedDurationMs: durationMs,
      paused: false,
    };
    const next = [...toasts, item];
    if (next.length > MAX_VISIBLE_TOASTS) {
      const overflow = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
      for (const dropped of overflow) {
        clearTimerFor(dropped.id);
      }
      toasts = next.slice(next.length - MAX_VISIBLE_TOASTS);
    } else {
      toasts = next;
    }
    if (durationMs > 0) {
      scheduleAutoDismiss(id, durationMs);
    }
    emit();
    return id;
  };

  const clearToasts = () => {
    toastEpoch += 1;
    for (const entry of timers.values()) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
      }
    }
    timers.clear();
    if (toasts.length === 0) {
      return;
    }
    toasts = [];
    emit();
  };

  const setLocked = (nextLocked: boolean) => {
    locked = nextLocked;
    if (nextLocked) {
      clearToasts();
    }
  };

  const dispose = () => {
    for (const entry of timers.values()) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
      }
    }
    timers.clear();
  };

  const controller: ToastController = {
    pushToast,
    dismissToast,
    clearToasts,
    getToastEpoch: () => toastEpoch,
    setLocked,
  };

  return {
    controller,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => toasts,
    pauseToast,
    resumeToast,
    dispose,
  };
}

const ToastOverlay = memo(function ToastOverlay({ store }: { store: ToastStore }) {
  const { t } = useI18n();
  const toasts = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  return (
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
          tabIndex={-1}
          data-testid="toast-card"
          data-toast-id={toast.id}
          data-toast-kind={toast.kind}
          data-paused={toast.paused ? "true" : undefined}
          onMouseEnter={() => store.pauseToast(toast.id, "hover")}
          onMouseLeave={() => store.resumeToast(toast.id, "hover")}
          onFocus={() => store.pauseToast(toast.id, "focus")}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              store.resumeToast(toast.id, "focus");
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              store.controller.dismissToast(toast.id);
            }
          }}
        >
          <BannerToneIcon kind={toast.kind} className="toast-icon" testId="toast-tone-icon" size={16} />
          <span className="toast-text">{toast.text}</span>
          {toast.repeatCount > 1 && (
            <span
              className="toast-repeat-badge"
              data-testid="toast-repeat-badge"
              aria-label={t("toast-repeat-count", { count: toast.repeatCount })}
            >
              x{toast.repeatCount}
            </span>
          )}
          <div className="toast-actions">
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                className="toast-action-btn"
                data-testid="toast-action-btn"
                onClick={() => {
                  const action = toast.onAction;
                  store.controller.dismissToast(toast.id);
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
              onClick={() => store.controller.dismissToast(toast.id)}
            >
              <CloseIcon />
            </button>
          </div>
          {toast.resolvedDurationMs > 0 && (
            <span
              key={toast.revision}
              className="toast-progress-bar"
              data-testid="toast-progress-bar"
              aria-hidden="true"
              style={{ animationDuration: `${toast.resolvedDurationMs}ms` }}
            />
          )}
        </div>
      ))}
    </div>
  );
});

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const storeRef = useRef<ToastStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createToastStore();
  }
  const store = storeRef.current;

  useEffect(() => {
    return () => {
      store.dispose();
    };
  }, [store]);

  return (
    <ToastContext.Provider value={store.controller}>
      {children}
      <ToastOverlay store={store} />
    </ToastContext.Provider>
  );
}
