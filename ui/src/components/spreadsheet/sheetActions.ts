import type { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import {
  createIdempotencyKey,
  isConflictIpcError,
  isLockedIpcError,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type {
  AccountRowDto,
  CardRowDto,
  MinorUnitsString,
  SignupBonusViewDto,
} from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import type { ToastController } from "../ToastProvider";

type TranslateFn = ReturnType<typeof useI18n>["t"];
type FormatErrorFn = ReturnType<typeof useI18n>["formatError"];

export interface AccountMutationContext {
  client: CaiShenClient;
  today: string;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  pushToast?: ToastController["pushToast"];
  getToastEpoch?: ToastController["getToastEpoch"];
  t: TranslateFn;
  formatError: FormatErrorFn;
}

export async function saveInlineAccountBalance(
  ctx: AccountMutationContext,
  account: AccountRowDto,
  amountMinor: MinorUnitsString | null,
  expectedVersion?: number,
): Promise<boolean | void> {
  try {
    const res = await ctx.client.saveBalance(
      {
        account_id: account.id,
        expected_version: expectedVersion ?? account.version,
        idempotency_key: createIdempotencyKey(),
        edit: { kind: "set", amount_minor: amountMinor, as_of: ctx.today },
      },
      account,
    );
    ctx.onBanner?.(null);
    await ctx.onDataUpdated();
    if (res.outcome === "conflict") {
      return false;
    }
  } catch (err) {
    if (isStaleSessionError(err)) {
      return false;
    }
    if (isLockedIpcError(err)) {
      ctx.onLockedError();
    } else if (isConflictIpcError(err)) {
      ctx.onBanner?.(null);
      await ctx.onDataUpdated();
      return false;
    } else {
      const normalized = normalizeIpcError(err);
      ctx.onBanner?.({ kind: "error", text: ctx.formatError(normalized.code) });
    }
    throw err;
  }
}

export async function confirmInlineAccountUnchanged(
  ctx: AccountMutationContext,
  account: AccountRowDto,
): Promise<boolean | void> {
  try {
    const res = await ctx.client.saveBalance(
      {
        account_id: account.id,
        expected_version: account.version,
        idempotency_key: createIdempotencyKey(),
        edit: { kind: "confirm_unchanged" },
      },
      account,
    );
    ctx.onBanner?.(null);
    await ctx.onDataUpdated();
    if (res.outcome === "conflict") {
      return false;
    }
  } catch (err) {
    if (isStaleSessionError(err)) {
      return false;
    }
    if (isLockedIpcError(err)) {
      ctx.onLockedError();
    } else if (isConflictIpcError(err)) {
      ctx.onBanner?.(null);
      await ctx.onDataUpdated();
      return false;
    } else {
      const normalized = normalizeIpcError(err);
      ctx.onBanner?.({ kind: "error", text: ctx.formatError(normalized.code) });
    }
    throw err;
  }
}

export async function saveInlineAccountLoginUrl(
  { client, onDataUpdated, onLockedError }: Pick<
    AccountMutationContext, "client" | "onDataUpdated" | "onLockedError"
  >,
  account: AccountRowDto,
  login_url: string | null,
): Promise<void | boolean> {
  try {
    await client.updateAccount(account.id, { expected_version: account.version, login_url });
    await onDataUpdated();
  } catch (err) {
    if (isStaleSessionError(err)) {
      return false;
    }
    if (isLockedIpcError(err)) {
      onLockedError();
      return false;
    }
    if (isConflictIpcError(err)) {
      await onDataUpdated();
      return false;
    }
    throw err;
  }
}

export async function saveInlineAccountNotes(
  ctx: AccountMutationContext,
  account: AccountRowDto,
  notes: string | null,
): Promise<boolean | void> {
  try {
    await ctx.client.updateAccountNotes(account.id, notes, account.version);
    await ctx.onDataUpdated();
  } catch (err) {
    if (isStaleSessionError(err)) {
      return false;
    }
    if (isLockedIpcError(err)) {
      ctx.onLockedError();
    } else if (isConflictIpcError(err)) {
      ctx.onBanner?.(null);
      await ctx.onDataUpdated();
      return false;
    } else {
      const normalized = normalizeIpcError(err);
      ctx.onBanner?.({ kind: "error", text: ctx.formatError(normalized.code) });
    }
    throw err;
  }
}

export async function closeInlineAccount(
  ctx: AccountMutationContext,
  account: AccountRowDto,
): Promise<void> {
  const startToastEpoch = ctx.getToastEpoch?.();
  try {
    const updated = await ctx.client.closeAccount(account.id, ctx.today, account.version);
    await ctx.onDataUpdated();
    if (startToastEpoch !== undefined && ctx.getToastEpoch && ctx.getToastEpoch() !== startToastEpoch) {
      return;
    }
    let undone = false;
    ctx.pushToast?.({
      kind: "success",
      text: ctx.t("detail-closed-success", { name: updated.name }),
      durationMs: 6000,
      expectedEpoch: startToastEpoch,
      actionLabel: ctx.t("register-undo-btn"),
      onAction: () => {
        if (
          undone ||
          (startToastEpoch !== undefined &&
            ctx.getToastEpoch &&
            ctx.getToastEpoch() !== startToastEpoch)
        ) {
          return;
        }
        undone = true;
        void reopenInlineAccount(ctx, updated).catch(() => {});
      },
    });
  } catch (err) {
    if (isStaleSessionError(err)) {
      return;
    }
    if (isLockedIpcError(err)) {
      ctx.onLockedError();
    } else if (isConflictIpcError(err)) {
      ctx.onBanner?.(null);
      await ctx.onDataUpdated();
      return;
    } else {
      const normalized = normalizeIpcError(err);
      ctx.onBanner?.({ kind: "error", text: ctx.formatError(normalized.code) });
    }
  }
}

export async function reopenInlineAccount(
  ctx: AccountMutationContext,
  account: AccountRowDto,
): Promise<void> {
  try {
    await ctx.client.reopenAccount(account.id, account.version);
    await ctx.onDataUpdated();
  } catch (err) {
    if (isStaleSessionError(err)) {
      return;
    }
    if (isLockedIpcError(err)) {
      ctx.onLockedError();
    } else if (isConflictIpcError(err)) {
      ctx.onBanner?.(null);
      await ctx.onDataUpdated();
      return;
    } else {
      const normalized = normalizeIpcError(err);
      ctx.onBanner?.({ kind: "error", text: ctx.formatError(normalized.code) });
    }
  }
}

export async function openInlineLoginUrl(
  ctx: AccountMutationContext,
  url: string,
): Promise<void> {
  try {
    await ctx.client.openLoginUrl(url);
  } catch (err) {
    if (isLockedIpcError(err)) {
      ctx.onLockedError();
    } else {
      const normalized = normalizeIpcError(err);
      ctx.onBanner?.({ kind: "error", text: ctx.formatError(normalized.code) });
    }
  }
}

const CADENCE_KEYS: Record<string, StaticMessageId> = {
  weekly: "cadence-weekly",
  biweekly: "cadence-biweekly",
  semimonthly: "cadence-semimonthly",
  monthly: "cadence-monthly",
  quarterly: "cadence-quarterly",
  annual: "cadence-annual",
  yearly: "bgt-cadence-yearly",
  times_per_year: "bgt-cadence-times-per-year",
};

export function localizeSheetCadence(
  cadence: string | null | undefined,
  t: TranslateFn,
): string {
  if (!cadence) {
    return t("balance-unknown-dash");
  }
  const key = CADENCE_KEYS[cadence.toLowerCase()];
  return key ? t(key) : cadence;
}

const AUTOPAY_KEYS: Record<string, StaticMessageId> = {
  none: "cc-autopay-none",
  minimum: "cc-autopay-minimum",
  statement: "cc-autopay-statement",
  fixed: "cc-autopay-fixed",
};

export function localizeSheetAutopay(
  kind: string | null | undefined,
  day: number | null | undefined,
  t: TranslateFn,
): string {
  if (!kind) {
    return t("balance-unknown-dash");
  }
  const key = AUTOPAY_KEYS[kind.toLowerCase()];
  const label = key ? t(key) : kind;
  if (kind.toLowerCase() !== "none" && typeof day === "number" && day > 0) {
    return `${label} (${day})`;
  }
  return label;
}

const BONUS_STATUS_KEYS: Record<string, StaticMessageId> = {
  unknown: "cc-bonus-status-unknown",
  in_progress: "cc-bonus-status-in-progress",
  met: "cc-bonus-status-met",
  posted: "cc-bonus-status-posted",
  expired: "cc-bonus-status-expired",
  not_applicable: "cc-bonus-status-not-applicable",
};

export function summarizeActiveSignupBonus(
  accountId: number,
  signupBonuses: readonly SignupBonusViewDto[] | undefined,
  t: TranslateFn,
  legacyCard?: CardRowDto,
): { text: string; urgent: boolean; active: boolean } {
  const activeBonuses = (signupBonuses ?? []).filter(
    (b) => b.account_id === accountId && (b.status === "active" || b.status === "met"),
  );
  if (activeBonuses.length > 0) {
    const primary = activeBonuses[0]!;
    const suffix = activeBonuses.length > 1 ? ` (+${activeBonuses.length - 1})` : "";
    const days =
      typeof primary.days_remaining === "number"
        ? ` · ${t("settings-reminders-preview-days-badge", { days: primary.days_remaining })}`
        : "";
    const urgent =
      primary.status === "active" &&
      typeof primary.days_remaining === "number" &&
      primary.days_remaining <= 14;
    return {
      text: `${primary.title}${days}${suffix}`,
      urgent,
      active: true,
    };
  }

  if (legacyCard) {
    const st = (legacyCard.signup_bonus_status || "").toLowerCase();
    if (st && st !== "not_applicable" && st !== "unknown") {
      const reward = legacyCard.signup_bonus_reward_text?.trim();
      const statusKey = BONUS_STATUS_KEYS[st];
      const statusLabel = statusKey ? t(statusKey) : st;
      return {
        text: reward ? `${reward} (${statusLabel})` : statusLabel,
        urgent: legacyCard.signup_bonus_urgent,
        active: st === "in_progress" || st === "met",
      };
    }
  }

  return { text: t("balance-unknown-dash"), urgent: false, active: false };
}

export function reportingAmountForAccount(
  account: AccountRowDto,
  reportingCurrency: string,
): MinorUnitsString | null {
  if (account.converted_balance_minor !== null && account.converted_balance_minor !== undefined) {
    return account.converted_balance_minor;
  }
  if (account.currency.toUpperCase() === reportingCurrency.toUpperCase()) {
    return account.balance_minor ?? null;
  }
  return null;
}
