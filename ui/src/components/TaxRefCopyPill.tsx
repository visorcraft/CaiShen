// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { CopySecretDto } from "@/ipc/types";
import { copyPlainText } from "./ContextMenu";
import { CheckIcon } from "./NavIcons";
import { useToast } from "./ToastProvider";

const COPY_FEEDBACK_MS = 1500;

export type TaxRefCopyField = "confirmation_number" | "eft_number";

export interface TaxRefCopyPillProps {
  /**
   * Whether the selected secret is stored on the backend.
   * Confirmation copies pass the confirmation flag; EFT copies pass the EFT flag.
   */
  hasConfirmationNumber: boolean;
  /** Tax payment ID for secure `copySecretToClipboard` invocation. */
  paymentId: number;
  /**
   * Secret field to copy. Defaults to the confirmation number so existing callers stay compatible.
   * EFT copies use the same secure clipboard path and never place plaintext in the DOM.
   */
  field?: TaxRefCopyField;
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
  field = "confirmation_number",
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
  const isEft = field === "eft_number";

  const mountedRef = useRef(true);
  const scopeRef = useRef<{
    lockEpoch: number;
    paymentId: number;
    revealed: string;
    field: TaxRefCopyField;
  }>({
    lockEpoch,
    paymentId,
    revealed: cleanedRevealed,
    field,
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
      scopeRef.current.revealed !== cleanedRevealed ||
      scopeRef.current.field !== field
    ) {
      scopeRef.current = { lockEpoch, paymentId, revealed: cleanedRevealed, field };
      copyReqGenRef.current += 1;
      busyRef.current = false;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
    }
  }, [lockEpoch, paymentId, cleanedRevealed, field]);

  if (!hasRef) {
    return null;
  }

  const titleText = t(isEft ? "tax-copy-eft-title" : "tax-copy-ref-title");
  const maskedText = t(isEft ? "tax-eft-pill-masked" : "tax-ref-pill-masked");
  const successToastText = t(isEft ? "tax-copied-eft" : "tax-copied-ref");

  const handleClick = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (busyRef.current) {
      return;
    }

    const targetEpoch = lockEpoch;
    const targetPaymentId = paymentId;
    const targetRevealed = cleanedRevealed;
    const targetField = field;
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
      scopeRef.current.field === targetField &&
      copyReqGenRef.current === reqGen;

    busyRef.current = true;
    let managed: CopySecretDto | undefined;
    let ok = false;
    try {
      if (client && hasConfirmationNumber) {
        managed = await client.copySecretToClipboard({
          entity: "tax_payment",
          id: targetPaymentId,
          field: targetField,
        });
        ok = managed.copied;
      } else if (targetRevealed && targetField !== "eft_number") {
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
    if (managed) {
      pushToast({
        kind: managed.auto_clear_supported ? "success" : "warning",
        text: t(
          managed.auto_clear_supported ? "secret-copied-auto-clear" : "secret-copied-manual-clear",
          { seconds: managed.clear_after_seconds },
        ),
      });
    } else {
      pushToast({ kind: "success", text: successToastText });
    }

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
        <span className="copy-pill-copied">
          <CheckIcon /> {t("drawer-copied-inline")}
        </span>
      ) : (
        <span className="mono-num">
          {isEft ? maskedText : cleanedRevealed || maskedText}
        </span>
      )}
    </button>
  );
});
