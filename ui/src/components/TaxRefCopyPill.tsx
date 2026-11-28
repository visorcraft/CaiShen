// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import { copyPlainText } from "./ContextMenu";
import { useToast } from "./ToastProvider";

const COPY_FEEDBACK_MS = 1500;

export interface TaxRefCopyPillProps {
  /** Whether the payment has an encrypted confirmation number stored on the backend. */
  hasConfirmationNumber: boolean;
  /** Tax payment ID for secure `copySecretToClipboard` invocation. */
  paymentId: number;
  /** Optional plaintext confirmation number if already revealed in memory. */
  revealedValue?: string | null;
  /** Optional IPC client for secure secret clipboard copy with OS auto-clear. */
  client?: CaiShenClient;
  /** Monotonic lock epoch; changing it immediately clears inline feedback and cancels timers. */
  lockEpoch?: number;
  /** Called if `copySecretToClipboard` fails with `locked`. */
  onLockedError?: () => void;
  /** Compact variant for single-line spreadsheet cells. */
  compact?: boolean;
  /** Stable test ID (`tax-copy-ref-${id}` in Boxes, `sheet-tax-copy-ref-${id}` in Spreadsheet). */
  testId?: string;
}

export const TaxRefCopyPill = memo(function TaxRefCopyPill({
  hasConfirmationNumber,
  paymentId,
  revealedValue,
  client,
  lockEpoch = 0,
  onLockedError,
  compact = false,
  testId,
}: TaxRefCopyPillProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const cleanedRevealed = revealedValue?.trim() ?? "";
  const hasRef = hasConfirmationNumber || cleanedRevealed.length > 0;

  const mountedRef = useRef(true);
  const scopeRef = useRef<{ lockEpoch: number; paymentId: number; revealed: string }>({
    lockEpoch,
    paymentId,
    revealed: cleanedRevealed,
  });
  const copyReqGenRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      busyRef.current = false;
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
      scopeRef.current.paymentId !== paymentId ||
      scopeRef.current.revealed !== cleanedRevealed
    ) {
      scopeRef.current = { lockEpoch, paymentId, revealed: cleanedRevealed };
      copyReqGenRef.current += 1;
      busyRef.current = false;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
    }
  }, [lockEpoch, paymentId, cleanedRevealed]);

  if (!hasRef) {
    return null;
  }

  const titleText = t("tax-copy-ref-title");

  const handleClick = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (busyRef.current) {
      return;
    }

    const targetEpoch = lockEpoch;
    const targetPaymentId = paymentId;
    const targetRevealed = cleanedRevealed;
    const reqGen = copyReqGenRef.current + 1;
    copyReqGenRef.current = reqGen;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    const isStillCurrent = (): boolean =>
      mountedRef.current &&
      scopeRef.current.lockEpoch === targetEpoch &&
      scopeRef.current.paymentId === targetPaymentId &&
      scopeRef.current.revealed === targetRevealed &&
      copyReqGenRef.current === reqGen;

    busyRef.current = true;
    let ok = false;
    try {
      if (client && hasConfirmationNumber) {
        const res = await client.copySecretToClipboard({
          entity: "tax_payment",
          id: targetPaymentId,
          field: "confirmation_number",
        });
        ok = res.copied;
      } else if (targetRevealed) {
        ok = await copyPlainText(targetRevealed);
      }
    } catch (err) {
      if (!isStillCurrent()) {
        return;
      }
      busyRef.current = false;
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError?.();
        return;
      }
      setCopied(false);
      pushToast({ kind: "error", text: t("drawer-copy-failed") });
      return;
    }

    if (!isStillCurrent()) {
      return;
    }
    busyRef.current = false;

    if (!ok) {
      setCopied(false);
      pushToast({ kind: "error", text: t("drawer-copy-failed") });
      return;
    }

    setCopied(true);
    pushToast({ kind: "success", text: t("tax-copied-ref") });

    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (isStillCurrent()) {
        setCopied(false);
      }
    }, COPY_FEEDBACK_MS);
  };

  const className = [
    "tax-ref-copy-pill",
    compact ? "tax-ref-copy-pill--compact" : "",
    copied ? "tax-ref-copy-pill--copied" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={className}
      title={titleText}
      aria-label={titleText}
      data-testid={testId}
      data-copied={copied ? "true" : "false"}
      onClick={(e) => void handleClick(e)}
    >
      {copied ? (
        <span>✓ {t("drawer-copied-inline")}</span>
      ) : (
        <span className="mono-num">
          {cleanedRevealed || t("tax-ref-pill-masked")}
        </span>
      )}
    </button>
  );
});
