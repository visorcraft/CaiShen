// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { CopySecretDto } from "@/ipc/types";
import { copyPlainText } from "./ContextMenu";
import { useToast } from "./ToastProvider";

const COPY_FEEDBACK_MS = 1500;

export interface Last4CopyPillProps {
  last4: string | null | undefined;
  /** Full account/card/policy/document number when available. Shown in full when privacyMode is false and copied on click. */
  fullNumber?: string | null;
  /** When true (Privacy Mode enabled), masks display down to only the last 4 digits. */
  privacyMode?: boolean;
  accountName?: string;
  lockEpoch?: number;
  compact?: boolean;
  emptyText?: string;
  showUnmaskedSuffix?: boolean;
  cardAccountId?: number;
  client?: Pick<CaiShenClient, "copySecretToClipboard">;
  testId?: string;
}

export const Last4CopyPill = memo(function Last4CopyPill({
  last4,
  fullNumber,
  privacyMode = false,
  accountName,
  lockEpoch = 0,
  compact = false,
  emptyText,
  showUnmaskedSuffix = false,
  cardAccountId,
  client,
  testId,
}: Last4CopyPillProps) {
  const { t, formatError } = useI18n();
  const { pushToast } = useToast();
  const cleanedFull = fullNumber?.trim() ?? "";
  const cleanedLast4 = last4?.trim() ?? "";
  const tail4 = showUnmaskedSuffix
    ? Array.from(cleanedFull.replace(/\s/g, "")).slice(-4).join("") || cleanedLast4
    : cleanedLast4 || cleanedFull.slice(-4);
  const copyValue = cleanedFull || cleanedLast4;
  const hasFull = cleanedFull.length > 0;
  const showFull = !privacyMode && hasFull;
  const displayValue = showFull
    ? cleanedFull
    : showUnmaskedSuffix && !privacyMode
      ? tail4
      : `••••${tail4}`;

  const mountedRef = useRef(true);
  const scopeRef = useRef<{ lockEpoch: number; copyValue: string; privacyMode: boolean }>({
    lockEpoch,
    copyValue,
    privacyMode,
  });
  const copyReqGenRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copyReqGenRef.current += 1;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (
      scopeRef.current.lockEpoch !== lockEpoch ||
      scopeRef.current.copyValue !== copyValue ||
      scopeRef.current.privacyMode !== privacyMode
    ) {
      scopeRef.current = { lockEpoch, copyValue, privacyMode };
      copyReqGenRef.current += 1;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
    }
  }, [lockEpoch, copyValue, privacyMode]);

  if (!copyValue) {
    return emptyText ?? null;
  }

  const managedCardCopy = hasFull && cardAccountId !== undefined && client !== undefined;
  const titleText = managedCardCopy
    ? t("copy-full-card-number")
    : showFull
    ? t("account-number-copy-pill-title", { number: cleanedFull })
    : hasFull
      ? t("drawer-copy-account-number")
      : t("last4-copy-pill-title", { last4: tail4 });
  const ariaLabel = accountName ? `${accountName}: ${titleText}` : titleText;

  const handleClick = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const targetEpoch = lockEpoch;
    const targetValue = copyValue;
    const targetHasFull = hasFull;
    const reqGen = copyReqGenRef.current + 1;
    copyReqGenRef.current = reqGen;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    let managed: CopySecretDto | undefined;
    let copyError: string | undefined;
    let ok = false;
    try {
      if (managedCardCopy) {
        managed = await client.copySecretToClipboard({
          entity: "card_extras",
          id: cardAccountId,
          field: "full_number",
        });
        ok = managed.copied;
      } else {
        ok = await copyPlainText(targetValue);
      }
    } catch (error) {
      const normalized = normalizeIpcError(error);
      copyError = formatError(normalized.code, normalized.details);
    }
    if (
      !mountedRef.current ||
      scopeRef.current.lockEpoch !== targetEpoch ||
      scopeRef.current.copyValue !== targetValue ||
      copyReqGenRef.current !== reqGen
    ) {
      return;
    }

    if (!ok) {
      setCopied(false);
      pushToast({ kind: "error", text: copyError ?? t("drawer-copy-failed") });
      return;
    }

    setCopied(true);
    if (managed) {
      pushToast({
        kind: managed.auto_clear_supported ? "success" : "warning",
        text: t(managed.auto_clear_supported ? "secret-copied-auto-clear" : "secret-copied-manual-clear", {
          seconds: managed.clear_after_seconds,
        }),
      });
    } else {
      pushToast({
        kind: "success",
        text: targetHasFull ? t("drawer-copied-account-number") : t("drawer-copied-last4"),
      });
    }

    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (
        mountedRef.current &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.copyValue === targetValue &&
        copyReqGenRef.current === reqGen
      ) {
        setCopied(false);
      }
    }, COPY_FEEDBACK_MS);
  };

  const className = [
    "last4-copy-pill",
    compact ? "last4-copy-pill--compact" : "",
    copied ? "last4-copy-pill--copied" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={className}
      title={titleText}
      aria-label={ariaLabel}
      data-testid={testId}
      data-sheet-managed-copy={managedCardCopy && !privacyMode ? "true" : undefined}
      data-copied={copied ? "true" : "false"}
      onClick={(e) => void handleClick(e)}
    >
      {copied ? (
        <span>✓ {t("drawer-copied-inline")}</span>
      ) : (
        <span className="mono-num">{displayValue}</span>
      )}
    </button>
  );
});
