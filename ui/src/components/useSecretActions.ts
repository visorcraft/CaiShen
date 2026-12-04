import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { SecretFieldReq } from "@/ipc/types";
import type { BannerMessage } from "./StatusBanner";

export const REVEAL_AUTO_HIDE_SECONDS = 30;

export function secretKeyOf(req: SecretFieldReq): string {
  return `${req.entity}:${req.id}:${req.field}`;
}

export interface UseSecretActionsOptions {
  client: CaiShenClient;
  lockEpoch: number;
  /** Optional scoped identifier (e.g. active row ID) that wipes secrets on change. */
  contextKey?: string | number | null;
  /** Seconds before a revealed plaintext secret auto-hides in memory (defaults to 30). */
  revealAutoHideSeconds?: number;
  onLockedError: () => void;
  /** Receives clipboard feedback notices (and reveal errors when `onError` is omitted). */
  onNotice: (notice: BannerMessage) => void;
  /** Optional dedicated error sink for reveal failures (e.g. drawer error banner). */
  onError?: (errorText: string | null) => void;
}

export interface SecretActionsController {
  revealed: Readonly<Record<string, string | null>>;
  copiedKey: string | null;
  clipboardSecondsLeft: number | null;
  copiedSecondsLeftFor: (target: SecretFieldReq | string) => number | null;
  revealedSecondsLeftFor: (target: SecretFieldReq | string) => number | null;
  isRevealed: (req: SecretFieldReq) => boolean;
  getValue: (req: SecretFieldReq) => string | null | undefined;
  isRevealBusy: (req: SecretFieldReq) => boolean;
  isCopyBusy: (req: SecretFieldReq) => boolean;
  /**
   * Reveals a secret (or hides it when already revealed). `opts.autoHide === false` keeps it
   * revealed until hidden or locked. The result says what happened:
   * - `revealed`: the plaintext is now in memory;
   * - `hidden`: it was revealed and this call hid it;
   * - `busy`: another call is already revealing it;
   * - `failed`: this field could not be read (retriable);
   * - `invalidated`: this one value was hidden or cleared while the read was in flight;
   * - `stale`: the book locked or the scope changed, so nothing from this call still applies.
   */
  toggleReveal: (
    req: SecretFieldReq,
    opts?: { autoHide?: boolean },
  ) => Promise<"revealed" | "hidden" | "busy" | "failed" | "invalidated" | "stale">;
  copySecret: (req: SecretFieldReq) => Promise<void>;
  /** Hides one or more revealed secrets and invalidates any in-flight reveals for them. */
  hide: (...reqs: SecretFieldReq[]) => void;
  clearRevealed: () => void;
}

interface SecretActionState {
  lockEpoch: number;
  contextKey: string | number | null;
  revealed: Record<string, string | null>;
  revealSecondsLeftByKey: Record<string, number>;
  busyReveal: Record<string, boolean>;
  busyCopy: Record<string, boolean>;
  copiedKey: string | null;
  clipboardSecondsLeft: number | null;
}

const EMPTY_SECRETS: Readonly<Record<string, string | null>> = {};
const EMPTY_REVEAL_COUNTDOWNS: Readonly<Record<string, number>> = {};
const EMPTY_BUSY: Readonly<Record<string, boolean>> = {};

function makeEmptyState(
  lockEpoch: number,
  contextKey: string | number | null,
): SecretActionState {
  return {
    lockEpoch,
    contextKey,
    revealed: {},
    revealSecondsLeftByKey: {},
    busyReveal: {},
    busyCopy: {},
    copiedKey: null,
    clipboardSecondsLeft: null,
  };
}

/**
 * Shared secret reveal + clipboard copy hook with:
 * - Pure, StrictMode-safe scoped state (`lockEpoch` + `contextKey`) so stale secrets never flash across render retries
 * - Per-key monotonic generation guards (fast Reveal -> Hide -> Reveal race safety)
 * - In-flight deduplication and unmount guards
 * - Uniform localized clipboard auto-clear / manual-clear / failure notices
 */
export function useSecretActions({
  client,
  lockEpoch,
  contextKey = null,
  revealAutoHideSeconds = REVEAL_AUTO_HIDE_SECONDS,
  onLockedError,
  onNotice,
  onError,
}: UseSecretActionsOptions): SecretActionsController {
  const { t, formatError } = useI18n();
  const mountedRef = useRef(true);
  const contextGenRef = useRef(0);
  const keyGenRef = useRef<Record<string, number>>({});
  const revealBusyRef = useRef<Set<string>>(new Set());
  const copyBusyRef = useRef<Set<string>>(new Set());
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const revealTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const revealCountdownRef = useRef<Record<string, number>>({});
  const revealAutoHideSecondsRef = useRef(revealAutoHideSeconds);
  const latestScopeRef = useRef<{ lockEpoch: number; contextKey: string | number | null }>({
    lockEpoch,
    contextKey,
  });

  const onLockedErrorRef = useRef(onLockedError);
  const onNoticeRef = useRef(onNotice);
  const onErrorRef = useRef(onError);
  const tRef = useRef(t);
  const formatErrorRef = useRef(formatError);

  const [state, setState] = useState<SecretActionState>(() =>
    makeEmptyState(lockEpoch, contextKey),
  );

  // Pure render-time derivation: idempotent across StrictMode double-renders and concurrent retries.
  const scopeMatches = state.lockEpoch === lockEpoch && state.contextKey === contextKey;
  const effectiveRevealed = scopeMatches ? state.revealed : EMPTY_SECRETS;
  const effectiveRevealSecondsLeftByKey = scopeMatches
    ? state.revealSecondsLeftByKey
    : EMPTY_REVEAL_COUNTDOWNS;
  const effectiveBusyReveal = scopeMatches ? state.busyReveal : EMPTY_BUSY;
  const effectiveBusyCopy = scopeMatches ? state.busyCopy : EMPTY_BUSY;
  const effectiveCopiedKey = scopeMatches ? state.copiedKey : null;
  const effectiveClipboardSecondsLeft = scopeMatches ? state.clipboardSecondsLeft : null;

  const revealedRef = useRef<Readonly<Record<string, string | null>>>(effectiveRevealed);

  const stopCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  const stopRevealTimer = useCallback(() => {
    if (revealTimerRef.current !== null) {
      clearInterval(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    onLockedErrorRef.current = onLockedError;
    onNoticeRef.current = onNotice;
    onErrorRef.current = onError;
    tRef.current = t;
    formatErrorRef.current = formatError;
    revealAutoHideSecondsRef.current = revealAutoHideSeconds;
    revealedRef.current = effectiveRevealed;
  });

  useLayoutEffect(() => {
    const prevScope = latestScopeRef.current;
    if (prevScope.lockEpoch !== lockEpoch || prevScope.contextKey !== contextKey) {
      latestScopeRef.current = { lockEpoch, contextKey };
      contextGenRef.current += 1;
      keyGenRef.current = {};
      revealBusyRef.current.clear();
      copyBusyRef.current.clear();
      revealCountdownRef.current = {};
      stopCountdownTimer();
      stopRevealTimer();
      revealedRef.current = EMPTY_SECRETS;
      setState(makeEmptyState(lockEpoch, contextKey));
    }
  }, [lockEpoch, contextKey, stopCountdownTimer, stopRevealTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      contextGenRef.current += 1;
      revealCountdownRef.current = {};
      // In-flight reads can no longer clear their own flags (their `finally` sees a new
      // generation), so drop them here; a remount must be able to read those keys again.
      revealBusyRef.current.clear();
      copyBusyRef.current.clear();
      stopCountdownTimer();
      stopRevealTimer();
    };
  }, [stopCountdownTimer, stopRevealTimer]);

  const reportRevealError = useCallback((text: string) => {
    if (onErrorRef.current) {
      onErrorRef.current(text);
    } else {
      onNoticeRef.current({ kind: "error", text });
    }
  }, []);

  const isScopeStillActive = useCallback(
    (targetEpoch: number, targetContext: string | number | null, ctxGen: number): boolean =>
      mountedRef.current &&
      contextGenRef.current === ctxGen &&
      latestScopeRef.current.lockEpoch === targetEpoch &&
      latestScopeRef.current.contextKey === targetContext,
    [],
  );

  const hide = useCallback(
    (...reqs: SecretFieldReq[]) => {
      if (reqs.length === 0) return;
      const keys = reqs.map(secretKeyOf);
      for (const key of keys) {
        keyGenRef.current[key] = (keyGenRef.current[key] ?? 0) + 1;
        revealBusyRef.current.delete(key);
        delete revealCountdownRef.current[key];
      }
      if (Object.keys(revealCountdownRef.current).length === 0) {
        stopRevealTimer();
      }
      setState((prev) => {
        let revealedChanged = false;
        let countdownChanged = false;
        let busyChanged = false;
        const nextRevealed = { ...prev.revealed };
        const nextRevealCountdowns = { ...prev.revealSecondsLeftByKey };
        const nextBusyReveal = { ...prev.busyReveal };
        for (const key of keys) {
          if (key in nextRevealed) {
            delete nextRevealed[key];
            revealedChanged = true;
          }
          if (key in nextRevealCountdowns) {
            delete nextRevealCountdowns[key];
            countdownChanged = true;
          }
          if (key in nextBusyReveal) {
            delete nextBusyReveal[key];
            busyChanged = true;
          }
        }
        if (!revealedChanged && !countdownChanged && !busyChanged) {
          return prev;
        }
        return {
          ...prev,
          revealed: revealedChanged ? nextRevealed : prev.revealed,
          revealSecondsLeftByKey: countdownChanged
            ? nextRevealCountdowns
            : prev.revealSecondsLeftByKey,
          busyReveal: busyChanged ? nextBusyReveal : prev.busyReveal,
        };
      });
    },
    [stopRevealTimer],
  );

  const clearRevealed = useCallback(() => {
    contextGenRef.current += 1;
    keyGenRef.current = {};
    revealBusyRef.current.clear();
    copyBusyRef.current.clear();
    revealCountdownRef.current = {};
    stopCountdownTimer();
    stopRevealTimer();
    revealedRef.current = EMPTY_SECRETS;
    const { lockEpoch: curEpoch, contextKey: curContext } = latestScopeRef.current;
    setState(makeEmptyState(curEpoch, curContext));
  }, [stopCountdownTimer, stopRevealTimer]);

  const ensureRevealTimer = useCallback(
    (targetEpoch: number, targetContext: string | number | null, ctxGen: number) => {
      if (revealTimerRef.current !== null) {
        return;
      }
      revealTimerRef.current = setInterval(() => {
        if (!isScopeStillActive(targetEpoch, targetContext, ctxGen)) {
          revealCountdownRef.current = {};
          stopRevealTimer();
          return;
        }
        const entries = Object.entries(revealCountdownRef.current);
        if (entries.length === 0) {
          stopRevealTimer();
          return;
        }
        const nextCountdowns: Record<string, number> = {};
        const expiredKeys: string[] = [];
        for (const [k, sec] of entries) {
          const nextSec = sec - 1;
          if (nextSec <= 0) {
            expiredKeys.push(k);
          } else {
            nextCountdowns[k] = nextSec;
          }
        }
        revealCountdownRef.current = nextCountdowns;
        if (Object.keys(nextCountdowns).length === 0) {
          stopRevealTimer();
        }
        for (const k of expiredKeys) {
          keyGenRef.current[k] = (keyGenRef.current[k] ?? 0) + 1;
        }
        setState((prev) => {
          if (prev.lockEpoch !== targetEpoch || prev.contextKey !== targetContext) {
            return prev;
          }
          let nextRevealed = prev.revealed;
          if (expiredKeys.length > 0) {
            let removedAny = false;
            const copy = { ...prev.revealed };
            for (const k of expiredKeys) {
              if (k in copy) {
                delete copy[k];
                removedAny = true;
              }
            }
            if (removedAny) {
              nextRevealed = copy;
            }
          }
          const filteredCountdowns: Record<string, number> = {};
          for (const [k, sec] of Object.entries(nextCountdowns)) {
            if (k in nextRevealed) {
              filteredCountdowns[k] = sec;
            }
          }
          return {
            ...prev,
            revealed: nextRevealed,
            revealSecondsLeftByKey: filteredCountdowns,
          };
        });
      }, 1000);
    },
    [isScopeStillActive, stopRevealTimer],
  );

  const startCountdown = useCallback(
    (
      key: string,
      seconds: number,
      targetEpoch: number,
      targetContext: string | number | null,
      ctxGen: number,
    ) => {
      stopCountdownTimer();
      const initialSeconds = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
      if (initialSeconds <= 0) {
        setState((prev) => {
          if (
            prev.lockEpoch !== targetEpoch ||
            prev.contextKey !== targetContext ||
            (prev.copiedKey === null && prev.clipboardSecondsLeft === null)
          ) {
            return prev;
          }
          return { ...prev, copiedKey: null, clipboardSecondsLeft: null };
        });
        return;
      }

      setState((prev) => {
        if (prev.lockEpoch !== targetEpoch || prev.contextKey !== targetContext) {
          return prev;
        }
        return {
          ...prev,
          copiedKey: key,
          clipboardSecondsLeft: initialSeconds,
        };
      });

      let remaining = initialSeconds;
      countdownTimerRef.current = setInterval(() => {
        if (!isScopeStillActive(targetEpoch, targetContext, ctxGen)) {
          stopCountdownTimer();
          return;
        }
        remaining -= 1;
        if (remaining <= 0) {
          stopCountdownTimer();
          setState((prev) => {
            if (
              prev.lockEpoch !== targetEpoch ||
              prev.contextKey !== targetContext ||
              prev.copiedKey !== key
            ) {
              return prev;
            }
            return { ...prev, copiedKey: null, clipboardSecondsLeft: null };
          });
          return;
        }
        const nextSeconds = remaining;
        setState((prev) => {
          if (
            prev.lockEpoch !== targetEpoch ||
            prev.contextKey !== targetContext ||
            prev.copiedKey !== key
          ) {
            return prev;
          }
          return { ...prev, clipboardSecondsLeft: nextSeconds };
        });
      }, 1000);
    },
    [isScopeStillActive, stopCountdownTimer],
  );

  const toggleReveal = useCallback(
    async (
      req: SecretFieldReq,
      opts?: { autoHide?: boolean },
    ): Promise<"revealed" | "hidden" | "busy" | "failed" | "invalidated" | "stale"> => {
      const key = secretKeyOf(req);
      const { lockEpoch: targetEpoch, contextKey: targetContext } = latestScopeRef.current;
      const ctxGen = contextGenRef.current;

      if (key in revealedRef.current) {
        keyGenRef.current[key] = (keyGenRef.current[key] ?? 0) + 1;
        revealBusyRef.current.delete(key);
        delete revealCountdownRef.current[key];
        if (Object.keys(revealCountdownRef.current).length === 0) {
          stopRevealTimer();
        }
        setState((prev) => {
          if (prev.lockEpoch !== targetEpoch || prev.contextKey !== targetContext) {
            return prev;
          }
          if (
            !(key in prev.revealed) &&
            !(key in prev.busyReveal) &&
            !(key in prev.revealSecondsLeftByKey)
          ) {
            return prev;
          }
          const nextRevealed = { ...prev.revealed };
          delete nextRevealed[key];
          const nextRevealCountdowns = { ...prev.revealSecondsLeftByKey };
          delete nextRevealCountdowns[key];
          const nextBusyReveal = { ...prev.busyReveal };
          delete nextBusyReveal[key];
          return {
            ...prev,
            revealed: nextRevealed,
            revealSecondsLeftByKey: nextRevealCountdowns,
            busyReveal: nextBusyReveal,
          };
        });
        return "hidden";
      }

      if (revealBusyRef.current.has(key)) {
        // Another caller is already revealing this key; do not treat it as a failure.
        return "busy";
      }

      const nextKeyGen = (keyGenRef.current[key] ?? 0) + 1;
      keyGenRef.current[key] = nextKeyGen;
      revealBusyRef.current.add(key);
      setState((prev) => {
        if (prev.lockEpoch !== targetEpoch || prev.contextKey !== targetContext) {
          return prev;
        }
        return {
          ...prev,
          busyReveal: { ...prev.busyReveal, [key]: true },
        };
      });
      onErrorRef.current?.(null);

      try {
        const res = await client.revealSecret(req);
        if (!isScopeStillActive(targetEpoch, targetContext, ctxGen)) {
          return "stale";
        }
        if (keyGenRef.current[key] !== nextKeyGen) {
          return "invalidated";
        }
        const rawSeconds = opts?.autoHide === false ? 0 : revealAutoHideSecondsRef.current;
        const autoHideSeconds = Number.isFinite(rawSeconds)
          ? Math.floor(rawSeconds)
          : REVEAL_AUTO_HIDE_SECONDS;
        if (autoHideSeconds > 0) {
          revealCountdownRef.current = {
            ...revealCountdownRef.current,
            [key]: autoHideSeconds,
          };
          ensureRevealTimer(targetEpoch, targetContext, ctxGen);
        }
        setState((prev) => {
          if (prev.lockEpoch !== targetEpoch || prev.contextKey !== targetContext) {
            return prev;
          }
          return {
            ...prev,
            revealed: { ...prev.revealed, [key]: res.value },
            revealSecondsLeftByKey:
              autoHideSeconds > 0
                ? { ...prev.revealSecondsLeftByKey, [key]: autoHideSeconds }
                : prev.revealSecondsLeftByKey,
          };
        });
        return "revealed";
      } catch (err) {
        if (!isScopeStillActive(targetEpoch, targetContext, ctxGen)) {
          return "stale";
        }
        if (keyGenRef.current[key] !== nextKeyGen) {
          return "invalidated";
        }
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedErrorRef.current();
          return "stale";
        }
        reportRevealError(formatErrorRef.current(ipcErr.code));
        return "failed";
      } finally {
        if (
          contextGenRef.current === ctxGen &&
          latestScopeRef.current.lockEpoch === targetEpoch &&
          latestScopeRef.current.contextKey === targetContext &&
          keyGenRef.current[key] === nextKeyGen
        ) {
          revealBusyRef.current.delete(key);
          if (mountedRef.current) {
            setState((prev) => {
              if (
                prev.lockEpoch !== targetEpoch ||
                prev.contextKey !== targetContext ||
                !(key in prev.busyReveal)
              ) {
                return prev;
              }
              const nextBusyReveal = { ...prev.busyReveal };
              delete nextBusyReveal[key];
              return { ...prev, busyReveal: nextBusyReveal };
            });
          }
        }
      }
    },
    [client, ensureRevealTimer, isScopeStillActive, reportRevealError, stopRevealTimer],
  );

  const copySecret = useCallback(
    async (req: SecretFieldReq) => {
      const key = secretKeyOf(req);
      if (copyBusyRef.current.has(key)) {
        return;
      }

      const { lockEpoch: targetEpoch, contextKey: targetContext } = latestScopeRef.current;
      const ctxGen = contextGenRef.current;
      copyBusyRef.current.add(key);
      setState((prev) => {
        if (prev.lockEpoch !== targetEpoch || prev.contextKey !== targetContext) {
          return prev;
        }
        return {
          ...prev,
          busyCopy: { ...prev.busyCopy, [key]: true },
        };
      });
      onErrorRef.current?.(null);

      try {
        const res = await client.copySecretToClipboard(req);
        if (!isScopeStillActive(targetEpoch, targetContext, ctxGen)) {
          return;
        }
        if (!res.copied) {
          onNoticeRef.current({ kind: "error", text: tRef.current("secret-copy-failed") });
        } else if (res.auto_clear_supported) {
          startCountdown(key, res.clear_after_seconds, targetEpoch, targetContext, ctxGen);
          onNoticeRef.current({
            kind: "success",
            text: tRef.current("secret-copied-auto-clear", {
              seconds: res.clear_after_seconds,
            }),
          });
        } else {
          startCountdown(key, 0, targetEpoch, targetContext, ctxGen);
          onNoticeRef.current({
            kind: "warning",
            text: tRef.current("secret-copied-manual-clear", {
              seconds: res.clear_after_seconds,
            }),
          });
        }
      } catch (err) {
        if (!isScopeStillActive(targetEpoch, targetContext, ctxGen)) {
          return;
        }
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedErrorRef.current();
          return;
        }
        onNoticeRef.current({ kind: "error", text: formatErrorRef.current(ipcErr.code) });
      } finally {
        if (
          contextGenRef.current === ctxGen &&
          latestScopeRef.current.lockEpoch === targetEpoch &&
          latestScopeRef.current.contextKey === targetContext
        ) {
          copyBusyRef.current.delete(key);
          if (mountedRef.current) {
            setState((prev) => {
              if (
                prev.lockEpoch !== targetEpoch ||
                prev.contextKey !== targetContext ||
                !(key in prev.busyCopy)
              ) {
                return prev;
              }
              const nextBusyCopy = { ...prev.busyCopy };
              delete nextBusyCopy[key];
              return { ...prev, busyCopy: nextBusyCopy };
            });
          }
        }
      }
    },
    [client, isScopeStillActive, startCountdown],
  );

  const copiedSecondsLeftFor = useCallback(
    (target: SecretFieldReq | string): number | null => {
      const key = typeof target === "string" ? target : secretKeyOf(target);
      if (
        effectiveCopiedKey !== key ||
        effectiveClipboardSecondsLeft === null ||
        effectiveClipboardSecondsLeft <= 0
      ) {
        return null;
      }
      return effectiveClipboardSecondsLeft;
    },
    [effectiveCopiedKey, effectiveClipboardSecondsLeft],
  );

  const revealedSecondsLeftFor = useCallback(
    (target: SecretFieldReq | string): number | null => {
      const key = typeof target === "string" ? target : secretKeyOf(target);
      if (!(key in effectiveRevealed)) {
        return null;
      }
      const seconds = effectiveRevealSecondsLeftByKey[key];
      if (seconds === undefined || seconds <= 0) {
        return null;
      }
      return seconds;
    },
    [effectiveRevealed, effectiveRevealSecondsLeftByKey],
  );

  const isRevealed = useCallback(
    (req: SecretFieldReq) => secretKeyOf(req) in effectiveRevealed,
    [effectiveRevealed],
  );

  const getValue = useCallback(
    (req: SecretFieldReq) => effectiveRevealed[secretKeyOf(req)],
    [effectiveRevealed],
  );

  const isRevealBusy = useCallback(
    (req: SecretFieldReq) => Boolean(effectiveBusyReveal[secretKeyOf(req)]),
    [effectiveBusyReveal],
  );

  const isCopyBusy = useCallback(
    (req: SecretFieldReq) => Boolean(effectiveBusyCopy[secretKeyOf(req)]),
    [effectiveBusyCopy],
  );

  return {
    revealed: effectiveRevealed,
    copiedKey: effectiveCopiedKey,
    clipboardSecondsLeft: effectiveClipboardSecondsLeft,
    copiedSecondsLeftFor,
    revealedSecondsLeftFor,
    isRevealed,
    getValue,
    isRevealBusy,
    isCopyBusy,
    toggleReveal,
    copySecret,
    hide,
    clearRevealed,
  };
}
