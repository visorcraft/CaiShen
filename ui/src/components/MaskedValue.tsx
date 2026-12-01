// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { createContext, memo, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { MaskAmountsMode, MinorUnitsString } from "@/ipc/types";

export const MASKED_DOTS = "••••";

export interface PrivacyMaskState {
  readonly maskAmounts: boolean;
  readonly maskMode: MaskAmountsMode;
  /** True when masked values may reveal cleanly on hover or keyboard focus. */
  readonly allowPeek: boolean;
}

const DEFAULT_PRIVACY_MASK: PrivacyMaskState = {
  maskAmounts: false,
  maskMode: "hover_peek",
  allowPeek: true,
};

const PrivacyMaskContext = createContext<PrivacyMaskState>(DEFAULT_PRIVACY_MASK);

export interface PrivacyMaskProviderProps {
  maskAmounts: boolean;
  maskMode?: MaskAmountsMode;
  children: ReactNode;
}

export const PrivacyMaskProvider = memo(function PrivacyMaskProvider({
  maskAmounts,
  maskMode = "hover_peek",
  children,
}: PrivacyMaskProviderProps) {
  const value = useMemo<PrivacyMaskState>(
    () => ({
      maskAmounts,
      maskMode,
      allowPeek: maskMode !== "no_peek",
    }),
    [maskAmounts, maskMode],
  );
  return <PrivacyMaskContext.Provider value={value}>{children}</PrivacyMaskContext.Provider>;
});

export function usePrivacyMask(): PrivacyMaskState {
  return useContext(PrivacyMaskContext);
}

/**
 * Prevents pre-populated monetary `<input>` fields from leaking real server
 * values in DOM `value` attributes when strict `"no_peek"` Privacy Mode is on.
 * Untouched fields bind `value=""` + `placeholder="••••"` until the user types
 * into that field; state resets synchronously on lockEpoch or mode changes.
 */
export function useNoPeekInputMask(maskAmounts: boolean, lockEpoch = 0) {
  const { allowPeek } = usePrivacyMask();
  const strictNoPeek = maskAmounts && !allowPeek;
  const resetKey = `${strictNoPeek}:${lockEpoch}`;
  const [editedState, setEditedState] = useState<{ key: string; keys: ReadonlySet<string> }>({
    key: resetKey,
    keys: new Set(),
  });
  const activeKeys = editedState.key === resetKey ? editedState.keys : null;

  const isHidden = useCallback(
    (fieldKey: string): boolean => strictNoPeek && !(activeKeys?.has(fieldKey) ?? false),
    [activeKeys, strictNoPeek],
  );

  const markEdited = useCallback(
    (fieldKey: string) => {
      if (!strictNoPeek) {
        return;
      }
      setEditedState((prev) => {
        const base = prev.key === resetKey ? prev.keys : new Set<string>();
        if (base.has(fieldKey)) {
          return prev.key === resetKey ? prev : { key: resetKey, keys: base };
        }
        const next = new Set(base);
        next.add(fieldKey);
        return { key: resetKey, keys: next };
      });
    },
    [resetKey, strictNoPeek],
  );

  return { strictNoPeek, isHidden, markEdited };
}

export interface MaskedValueProps {
  value: string;
  masked?: boolean;
  className?: string;
  as?: "span" | "div" | "strong";
  testId?: string;
  title?: string;
  ariaLabel?: string;
  /** Safe accessible label used when masked and not peek-revealed (never reveals real values). */
  maskedAriaLabel?: string;
  dotsText?: string;
  /** Set false when rendered inside an interactive control such as `<button>` (WCAG 4.1.2). */
  focusable?: boolean;
}

/**
 * Canonical privacy-masked display primitive for monetary figures, totals,
 * deltas, points, and financial ratios.
 *
 * - `hover_peek` (default): renders crisp `••••` (`data-mask-dots="true"`),
 *   revealing the real value on mouse hover or keyboard focus.
 * - `no_peek`: renders strict static `••••` (`data-mask-no-peek="true"`) with
 *   hover/focus peeking completely disabled and real text excluded from DOM.
 */
export const MaskedValue = memo(function MaskedValue({
  value,
  masked,
  className,
  as = "span",
  testId,
  title,
  ariaLabel,
  maskedAriaLabel,
  dotsText = MASKED_DOTS,
  focusable = true,
}: MaskedValueProps) {
  const { maskAmounts: ctxMaskAmounts, allowPeek } = usePrivacyMask();
  const resolvedMasked = masked ?? ctxMaskAmounts;
  const [revealed, setRevealed] = useState(false);

  const maskKey = `${resolvedMasked}:${allowPeek}`;
  const [prevMaskKey, setPrevMaskKey] = useState(maskKey);
  if (prevMaskKey !== maskKey) {
    setPrevMaskKey(maskKey);
    if (revealed) {
      setRevealed(false);
    }
  }

  const Tag = as;
  const baseClass = className ? className : "mono-num";

  if (!resolvedMasked) {
    return (
      <Tag className={baseClass} data-testid={testId} title={title} aria-label={ariaLabel}>
        {value}
      </Tag>
    );
  }

  const isRevealed = allowPeek && revealed && prevMaskKey === maskKey;
  const maskedClass = baseClass.includes("amount-masked")
    ? baseClass
    : `${baseClass} amount-masked`;

  if (!allowPeek) {
    return (
      <Tag
        className={maskedClass}
        data-masked="true"
        data-mask-dots="true"
        data-mask-no-peek="true"
        data-testid={testId}
        aria-label={maskedAriaLabel}
      >
        {dotsText}
      </Tag>
    );
  }

  return (
    <Tag
      className={maskedClass}
      tabIndex={focusable ? 0 : undefined}
      data-masked="true"
      data-mask-dots={isRevealed ? undefined : "true"}
      data-testid={testId}
      aria-label={isRevealed ? ariaLabel : maskedAriaLabel}
      onMouseEnter={() => setRevealed(true)}
      onMouseLeave={() => setRevealed(false)}
      onFocus={focusable ? () => setRevealed(true) : undefined}
      onBlur={focusable ? () => setRevealed(false) : undefined}
    >
      {isRevealed ? value : dotsText}
    </Tag>
  );
});

export interface MaskedMoneyValueProps {
  valueMinor: MinorUnitsString | null | undefined;
  currency: string;
  scale: number;
  maskAmounts?: boolean;
  className?: string;
  as?: "span" | "div" | "strong";
  testId?: string;
  prefix?: string;
  suffix?: string;
  dotsText?: string;
  focusable?: boolean;
}

/**
 * Read-only formatted money primitive that renders crisp `••••` when
 * `maskAmounts` is enabled, honoring the user's Privacy Mode behavior setting
 * (`hover_peek` vs. `no_peek`).
 */
export const MaskedMoneyValue = memo(function MaskedMoneyValue({
  valueMinor,
  currency,
  scale,
  maskAmounts,
  className,
  as = "span",
  testId,
  prefix = "",
  suffix = "",
  dotsText,
  focusable = true,
}: MaskedMoneyValueProps) {
  const { formatMoney } = useI18n();
  const { maskAmounts: ctxMaskAmounts } = usePrivacyMask();
  const effectiveMask = maskAmounts ?? ctxMaskAmounts;
  const formatted = formatMoney(valueMinor, currency, scale);
  const fullText = `${prefix}${formatted}${suffix}`;
  const isEmpty = valueMinor === null || valueMinor === undefined || valueMinor.trim() === "";
  const resolvedClass = className ? `mono-num ${className}` : "mono-num";

  return (
    <MaskedValue
      value={fullText}
      masked={effectiveMask && !isEmpty}
      className={resolvedClass}
      as={as}
      testId={testId}
      dotsText={dotsText}
      focusable={focusable}
    />
  );
});

export interface MaskedPercentValueProps {
  value: string;
  maskAmounts?: boolean;
  className?: string;
  as?: "span" | "div" | "strong";
  testId?: string;
  dotsText?: string;
  focusable?: boolean;
}

export const MaskedPercentValue = memo(function MaskedPercentValue({
  value,
  maskAmounts,
  className,
  as = "span",
  testId,
  dotsText,
  focusable = true,
}: MaskedPercentValueProps) {
  const { maskAmounts: ctxMaskAmounts } = usePrivacyMask();
  const effectiveMask = maskAmounts ?? ctxMaskAmounts;
  const resolvedClass = className ? `mono-num ${className}` : "mono-num";
  return (
    <MaskedValue
      value={value}
      masked={effectiveMask && value.trim().length > 0}
      className={resolvedClass}
      as={as}
      testId={testId}
      dotsText={dotsText}
      focusable={focusable}
    />
  );
});
