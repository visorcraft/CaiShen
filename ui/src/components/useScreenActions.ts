import { useCallback, useLayoutEffect, useRef } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { isStaleSessionError, normalizeIpcError, type CaiShenClient } from "@/ipc/client";

export interface UseScreenActionsOptions {
  client: CaiShenClient;
  onLockedError: () => void;
  /** Receives localized error banners when `onErrorText` is omitted. */
  onBanner?: (banner: { kind: "error"; text: string }) => void;
  /** Optional raw error-string sink (e.g. dialogs/drawers with `errorText` state). */
  onErrorText?: (text: string) => void;
  /** Optional silent refresh callback invoked when an optimistic-concurrency conflict occurs. */
  onConflict?: () => void | Promise<void>;
}

export interface ScreenActions {
  /** Normalizes an IPC/client error, locking on `"locked"`, silently refreshing on `"conflict"`, or showing a localized error banner. */
  handleError: (err: unknown) => void;
  /** Safely opens an allowlisted external login/portal URL via the host client. */
  openExternalUrl: (url: string) => Promise<void>;
}

/**
 * Shared screen-level IPC error normalization and safe external URL opener.
 * Uses `useLayoutEffect`-synced refs so returned handlers stay referentially stable
 * across renders without mutating refs during render (React StrictMode-safe).
 */
export function useScreenActions({
  client,
  onLockedError,
  onBanner,
  onErrorText,
  onConflict,
}: UseScreenActionsOptions): ScreenActions {
  const { formatError } = useI18n();
  const onLockedErrorRef = useRef(onLockedError);
  const onBannerRef = useRef(onBanner);
  const onErrorTextRef = useRef(onErrorText);
  const onConflictRef = useRef(onConflict);
  const formatErrorRef = useRef(formatError);

  useLayoutEffect(() => {
    onLockedErrorRef.current = onLockedError;
    onBannerRef.current = onBanner;
    onErrorTextRef.current = onErrorText;
    onConflictRef.current = onConflict;
    formatErrorRef.current = formatError;
  });

  const handleError = useCallback((err: unknown) => {
    if (isStaleSessionError(err)) {
      return;
    }
    const ipcErr = normalizeIpcError(err);
    if (ipcErr.code === "locked") {
      onLockedErrorRef.current();
      return;
    }
    if (ipcErr.code === "conflict") {
      Promise.resolve(onConflictRef.current?.()).catch((refreshErr) => {
        if (!isStaleSessionError(refreshErr) && normalizeIpcError(refreshErr).code === "locked") {
          onLockedErrorRef.current();
        }
      });
      return;
    }
    const text = formatErrorRef.current(ipcErr.code);
    if (onErrorTextRef.current) {
      onErrorTextRef.current(text);
    } else {
      onBannerRef.current?.({ kind: "error", text });
    }
  }, []);

  const openExternalUrl = useCallback(
    async (url: string) => {
      try {
        await client.openLoginUrl(url);
      } catch (err) {
        handleError(err);
      }
    },
    [client, handleError],
  );

  return { handleError, openExternalUrl };
}
