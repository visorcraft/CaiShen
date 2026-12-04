import { useLedgerReadOnly } from "../LedgerWriteControls";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  computeUtilizationDecimalString,
  defaultCurrencyScale,
  formatUtilizationFromMinorUnits,
  getCachedCollator,
  parseStrictBigInt,
} from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CardRowDto,
  SecretFieldReq,
  SignupBonusViewDto,
} from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { SecretFieldControl } from "../SecretFieldControl";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { useSecretActions, type SecretActionsController } from "../useSecretActions";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import { buildAccountContextMenuEntries, useContextMenu } from "../ContextMenu";
import { useToast } from "../ToastProvider";
import { AnnualFeeCountdownPill } from "../AnnualFeeCountdownPill";
import {
  CardAutopayBadge,
  CardStatementClosePill,
  classifyAutopayBadge,
  daysUntilStatementClose,
} from "../CardAutopayAndCloseBadges";
import { CardDueCountdownPill } from "../CardDueCountdownPill";
import { CreditCardUtilizationBar } from "../CreditCardUtilizationBar";
import { Last4CopyPill } from "../Last4CopyPill";
import { MaskedPercentValue } from "../MaskedValue";
import { ownerAccentColor } from "../formHelpers";
import {
  InlineMoneyCell,
  InlineNotesCell,
  InlineUrlCell,
  MaskedMoneyValue,
  QuickConfirmCell,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetAccountEmpty,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareNullableNumbers,
  compareStrings,
  isZeroMinorUnits,
  sumMinorUnits,
  useSheetSort,
} from "./SpreadsheetPrimitives";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  localizeSheetAutopay,
  openInlineLoginUrl,
  reopenInlineAccount,
  reportingAmountForAccount,
  saveInlineAccountBalance,
  saveInlineAccountNotes,
  summarizeActiveSignupBonus,
} from "./sheetActions";

type CardSortCol =
  | "card"
  | "last4"
  | "owner"
  | "due"
  | "limit"
  | "balance"
  | "util"
  | "checked"
  | "opened"
  | "af"
  | "autopay"
  | "sub"
  | "notes"
  | "status";

/** Exportable columns in `buildTsv` order. Secret-backed columns are never exported. */
const TSV_COLUMN_IDS = [
  "card",
  "last4",
  "owner",
  "due",
  "limit",
  "balance",
  "util",
  "checked",
  "opened",
  "af",
  "autopay",
  "sub",
  "notes",
  "status",
] as const satisfies readonly CardSortCol[];

/**
 * Secret loads kept in flight at once while Privacy Mode is off. The counter is module-level
 * because leaving the sheet and coming back must not start a second batch on top of reads
 * that are still running. A sheet that finds no free slot waits here and is woken when one
 * is released, including when the reads belong to a sheet that has already unmounted.
 */
const MAX_SECRET_LOADS = 8;
let inFlightSecretReads = 0;
const secretSlotWaiters = new Set<() => void>();

function releaseSecretReadSlot(): void {
  inFlightSecretReads -= 1;
  for (const wake of [...secretSlotWaiters]) {
    wake();
  }
}

export interface CreditCardsSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly CardRowDto[];
  signupBonuses?: readonly SignupBonusViewDto[];
  today: string;
  lockEpoch?: number;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  emptyMessage?: string;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onUpdateLoginUrl?: (row: AccountRowDto, nextUrl: string | null) => Promise<void | boolean>;
  onOpenLogin?: (url: string) => void;
  onSelectRow?: (row: AccountRowDto) => void;
  onEditCard?: (row: CardRowDto) => void;
  /**
   * Optional shared secret controller. The screen passes its own so a card edit that hides the
   * screen's revealed secrets also clears the ones revealed in this sheet.
   */
  secretActions?: SecretActionsController;
}

export const CreditCardsSpreadsheet = memo(function CreditCardsSpreadsheet({
  client,
  rows,
  signupBonuses,
  today,
  lockEpoch = 0,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  emptyMessage,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onSelectRow,
  onUpdateLoginUrl,
  onOpenLogin,
  onEditCard,
  secretActions: sharedSecretActions,
}: CreditCardsSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const readOnly = useLedgerReadOnly();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const [queryState, setQueryState] = useState<{ epoch: number; value: string }>({
    epoch: lockEpoch,
    value: "",
  });
  const query = queryState.epoch === lockEpoch ? queryState.value : "";
  const setQuery = useCallback(
    (next: string) => setQueryState({ epoch: lockEpoch, value: next }),
    [lockEpoch],
  );
  const { sortCol, sortDir, toggleSort } = useSheetSort<CardSortCol>("card");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const { pushToast } = useToast();
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "card", label: t("sheet-col-card"), locked: true },
      { id: "last4", label: t("sheet-col-account-number") },
      // Secret-backed columns: never sortable, searchable, or exported. With Privacy Mode off
      // their values load automatically and show in plain text; with it on they stay masked.
      { id: "expiration", label: t("sheet-col-expiration"), secret: true },
      { id: "cvv", label: t("sheet-col-cvv"), secret: true },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "due", label: t("sheet-col-due") },
      { id: "limit", label: t("sheet-col-limit") },
      { id: "balance", label: t("sheet-col-balance") },
      { id: "util", label: t("sheet-col-util") },
      { id: "checked", label: t("sheet-col-checked") },
      { id: "opened", label: t("sheet-col-opened") },
      { id: "af", label: t("sheet-col-af") },
      { id: "autopay", label: t("sheet-col-autopay") },
      { id: "sub", label: t("sheet-col-sub") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "status", label: t("sheet-col-status") },
      { id: "login", label: t("sheet-col-login") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("credit-cards", columns, lockEpoch);

  const ownSecretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: (notice) => {
      if (onBanner) {
        onBanner(notice);
      } else {
        pushToast(notice);
      }
    },
  });
  const secretActions = sharedSecretActions ?? ownSecretActions;

  const secretActionsRef = useRef(secretActions);
  useEffect(() => {
    secretActionsRef.current = secretActions;
  }, [secretActions]);

  const renderSecretCell = useCallback(
    (req: SecretFieldReq, hasSecret: boolean, testId: string, columnLabel: string, name: string) => {
      const revealed = hasSecret && secretActions.isRevealed(req);
      const loaded = hasSecret ? secretActions.getValue(req) : null;
      const suffix = ` ${columnLabel} - ${name}`;
      return (
        <SecretFieldControl
          hasSecret={hasSecret}
          isRevealed={revealed}
          revealedValue={loaded}
          unmaskedValue={maskAmounts || !hasSecret ? null : loaded}
          emptyText={dash}
          revealBusy={secretActions.isRevealBusy(req)}
          copyBusy={secretActions.isCopyBusy(req)}
          revealedSecondsLeft={secretActions.revealedSecondsLeftFor(req)}
          copiedSecondsLeft={secretActions.copiedSecondsLeftFor(req)}
          valueTestId={`${testId}-value`}
          revealTestId={`${testId}-reveal`}
          copyTestId={`${testId}-copy`}
          revealAriaLabel={`${revealed ? t("secret-hide") : t("secret-reveal")}${suffix}`}
          copyAriaLabel={`${t("secret-copy")}${suffix}`}
          managedCopy
          onToggleReveal={() => void secretActions.toggleReveal(req, { autoHide: maskAmounts })}
          onCopy={() => void secretActions.copySecret(req)}
        />
      );
    },
    [dash, maskAmounts, secretActions, t],
  );

  const mutationCtx = useMemo(
    () => ({
      client,
      today,
      onDataUpdated,
      onLockedError,
      onBanner,
      pushToast,
      t,
      formatError,
    }),
    [client, formatError, onBanner, onDataUpdated, onLockedError, pushToast, t, today],
  );

  const buildRowMenuEntries = useCallback(
    (row: CardRowDto) => {
      const { account } = row;
      return buildAccountContextMenuEntries({
        account,
        today,
        maskAmounts,
        formatMoney,
        t,
        onConfirmUnchanged: () => confirmInlineAccountUnchanged(mutationCtx, account),
        onClearBalance: () => saveInlineAccountBalance(mutationCtx, account, null),
        onOpenDetails: onSelectRow ? () => onSelectRow(account) : undefined,
        onEdit: onEditCard ? () => onEditCard(row) : undefined,
        onOpenLogin: (url) => openInlineLoginUrl(mutationCtx, url),
        onCloseAccount: () => closeInlineAccount(mutationCtx, account),
        onReopenAccount: () => reopenInlineAccount(mutationCtx, account),
      });
    },
    [formatMoney, maskAmounts, mutationCtx, onEditCard, onSelectRow, t, today],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: CardRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.account.owner_names.join(" "),
          row.account.last4 ?? "",
          row.network ?? "",
          row.product ?? "",
          row.account.notes ?? "",
          row.signup_bonus_reward_text ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) {
          continue;
        }
      }
      filtered.push(row);
    }

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "card":
          cmp = compareStrings(a.account.name, b.account.name, collator);
          break;
        case "last4":
          cmp = compareStrings(a.account.last4, b.account.last4, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.account.owner_names.join(", "),
            b.account.owner_names.join(", "),
            collator,
          );
          break;
        case "due":
          cmp = compareNullableNumbers(a.account.due_day, b.account.due_day);
          break;
        case "limit":
          cmp = compareMinorUnits(a.account.credit_limit_minor, b.account.credit_limit_minor);
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "util": {
          const ua = computeUtilizationDecimalString(
            a.account.balance_minor,
            a.account.credit_limit_minor,
            4,
          );
          const ub = computeUtilizationDecimalString(
            b.account.balance_minor,
            b.account.credit_limit_minor,
            4,
          );
          cmp = compareNullableNumbers(
            ua !== null ? Number(ua) : null,
            ub !== null ? Number(ub) : null,
          );
          break;
        }
        case "checked":
          cmp = compareStrings(a.account.last_checked, b.account.last_checked, collator);
          break;
        case "opened":
          cmp = compareStrings(a.account.opened_on, b.account.opened_on, collator);
          break;
        case "af":
          cmp = compareMinorUnits(a.account.annual_fee_minor, b.account.annual_fee_minor);
          break;
        case "autopay":
          cmp = compareStrings(a.autopay_kind, b.autopay_kind, collator);
          break;
        case "sub":
          cmp = compareStrings(
            summarizeActiveSignupBonus(a.account.id, signupBonuses, t, a).text,
            summarizeActiveSignupBonus(b.account.id, signupBonuses, t, b).text,
            collator,
          );
          break;
        case "notes":
          cmp = compareStrings(a.account.notes, b.account.notes, collator);
          break;
        case "status":
          cmp =
            Number(isClosedOnDate(a.account.closed_on, today)) -
            Number(isClosedOnDate(b.account.closed_on, today));
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.account.name, b.account.name, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, query, rows, showZeroBalances, signupBonuses, sortCol, sortDir, t, today]);

  // Privacy Mode off: the secret columns are shown in plaintext, so keep every rendered row's
  // value loaded instead of making the user click Reveal on each one. This is a deliberate
  // product choice (Privacy Mode off means "fully visible"): values still come only from
  // `reveal_secret`, stay out of sort/search/TSV/print, and are purged on lock and whenever
  // Privacy Mode is switched on.
  //
  // One pump owns the work: at most MAX_SECRET_LOADS requests are in flight at any time, it
  // re-reads the pending set after every batch (so a value the card editor just hid, or a row
  // that just became visible, is picked up), a field that cannot be read is skipped without
  // stopping the rest, and a lock or scope change abandons the pass.
  const pendingSecretKeys = useMemo(() => {
    if (maskAmounts) {
      return "";
    }
    const keys: string[] = [];
    for (const row of visibleRows) {
      const id = row.account.id;
      if (cols.isVisible("expiration") && row.has_expiration) {
        const req: SecretFieldReq = { entity: "card_extras", id, field: "expiration" };
        if (!secretActions.isRevealed(req)) {
          keys.push(`expiration:${id}`);
        }
      }
      if (cols.isVisible("cvv") && row.has_cvv) {
        const req: SecretFieldReq = { entity: "card_extras", id, field: "cvv" };
        if (!secretActions.isRevealed(req)) {
          keys.push(`cvv:${id}`);
        }
      }
    }
    return keys.join(",");
  }, [cols.isVisible, maskAmounts, secretActions, visibleRows]);

  const pendingSecretKeysRef = useRef(pendingSecretKeys);
  const failedSecretKeysRef = useRef(new Set<string>());
  const pumpingRef = useRef(false);
  const rerunRef = useRef(false);
  const mountedRef = useRef(true);
  const slotWaitCancelRef = useRef<(() => void) | null>(null);

  const waitForSecretSlot = useCallback(
    () =>
      new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          secretSlotWaiters.delete(finish);
          if (slotWaitCancelRef.current === finish) {
            slotWaitCancelRef.current = null;
          }
          resolve();
        };
        secretSlotWaiters.add(finish);
        slotWaitCancelRef.current = finish;
        if (inFlightSecretReads < MAX_SECRET_LOADS || !mountedRef.current) {
          finish();
        }
      }),
    [],
  );

  /** One pass: every pending key is attempted at most once, in batches of MAX_SECRET_LOADS. */
  const runSecretPass = useCallback(async () => {
    const attempted = new Set<string>();
    for (;;) {
      if (!mountedRef.current) {
        return;
      }
      const todo = pendingSecretKeysRef.current
        .split(",")
        .filter(
          (key) =>
            key.length > 0 && !attempted.has(key) && !failedSecretKeysRef.current.has(key),
        );
      if (todo.length === 0) {
        return;
      }
      if (MAX_SECRET_LOADS - inFlightSecretReads <= 0) {
        // Reads still running may belong to a sheet that already unmounted, so this one
        // waits for a free slot instead of assuming its own pending set will change.
        await waitForSecretSlot();
        continue;
      }
      const slots = MAX_SECRET_LOADS - inFlightSecretReads;
      const batch = todo.slice(0, slots);
      for (const key of batch) {
        attempted.add(key);
      }
      const outcomes = await Promise.all(
        batch.map(async (key) => {
          const [field, id] = key.split(":");
          const req: SecretFieldReq = {
            entity: "card_extras",
            id: Number(id),
            field: field as SecretFieldReq["field"],
          };
          const actions = secretActionsRef.current;
          if (actions.isRevealed(req)) {
            return { key, outcome: "revealed" as const };
          }
          inFlightSecretReads += 1;
          try {
            return { key, outcome: await actions.toggleReveal(req, { autoHide: false }) };
          } finally {
            releaseSecretReadSlot();
          }
        }),
      );
      if (!mountedRef.current) {
        return;
      }
      if (outcomes.some((entry) => entry.outcome === "stale")) {
        // Lock or a scope reset. The pending set may already belong to a newer pass,
        // so discard this batch without marking those keys failed.
        return;
      }
      for (const entry of outcomes) {
        if (entry.outcome === "failed") {
          failedSecretKeysRef.current.add(entry.key);
        }
        if (entry.outcome === "invalidated") {
          // This one value was hidden or cleared mid-read (a card save, say): read it again.
          rerunRef.current = true;
        }
      }
    }
  }, [waitForSecretSlot]);

  const pumpSecrets = useCallback(async () => {
    if (pumpingRef.current) {
      // A value was hidden or a row appeared mid-pass; run one more pass when this one ends.
      rerunRef.current = true;
      return;
    }
    pumpingRef.current = true;
    try {
      do {
        rerunRef.current = false;
        await runSecretPass();
      } while (rerunRef.current && mountedRef.current);
    } finally {
      pumpingRef.current = false;
    }
  }, [runSecretPass]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      // Before the parent paints Boxes, so an in-flight pass cannot start another read
      // after the screen has already hidden the spreadsheet's automatic reveals.
      mountedRef.current = false;
      slotWaitCancelRef.current?.();
    };
  }, []);

  // A lock or an unlock starts a fresh pass: what failed before may be readable again.
  useEffect(() => {
    failedSecretKeysRef.current.clear();
  }, [lockEpoch]);

  useEffect(() => {
    if (maskAmounts) {
      // Privacy Mode on: drop every plaintext value so the cells fall back to asterisks.
      secretActionsRef.current.clearRevealed();
      failedSecretKeysRef.current.clear();
      pendingSecretKeysRef.current = "";
      return;
    }
    pendingSecretKeysRef.current = pendingSecretKeys;
    void pumpSecrets();
  }, [lockEpoch, maskAmounts, pendingSecretKeys, pumpSecrets]);

  // `account.version` moves when card extras are saved, including from another client.
  // The row itself never carries the secret, so a refresh has to drop the cached plaintext
  // and read it again. A deleted CVV or expiration must not keep rendering the old value.
  const secretFreshness = useMemo(
    () =>
      rows
        .map(
          (row) =>
            `${row.account.id}:${row.account.version}:${row.has_expiration ? 1 : 0}:${row.has_cvv ? 1 : 0}`,
        )
        .join("|"),
    [rows],
  );
  const seenSecretFreshnessRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = seenSecretFreshnessRef.current;
    seenSecretFreshnessRef.current = secretFreshness;
    if (prev === null || prev === secretFreshness || maskAmounts) {
      return;
    }
    const parse = (signature: string) => {
      const map = new Map<string, string>();
      for (const part of signature.split("|")) {
        if (!part) continue;
        const splitAt = part.indexOf(":");
        if (splitAt <= 0) continue;
        map.set(part.slice(0, splitAt), part.slice(splitAt + 1));
      }
      return map;
    };
    const before = parse(prev);
    const after = parse(secretFreshness);
    const hides: SecretFieldReq[] = [];
    const drop = (id: string) => {
      const numericId = Number(id);
      if (!Number.isInteger(numericId)) return;
      hides.push(
        { entity: "card_extras", id: numericId, field: "expiration" },
        { entity: "card_extras", id: numericId, field: "cvv" },
      );
    };
    for (const [id, fingerprint] of before) {
      if (after.get(id) !== fingerprint) {
        drop(id);
      }
    }
    if (hides.length > 0) {
      secretActionsRef.current.hide(...hides);
    }
  }, [maskAmounts, secretFreshness]);

  const totals = useMemo(() => {
    const repUpper = reportingCurrency.toUpperCase();
    const balanceMinor = sumMinorUnits(
      visibleRows.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
    );
    const sameCurrencyRows = visibleRows.filter(
      (r) => r.account.currency.toUpperCase() === repUpper,
    );
    const limitMinor = sumMinorUnits(sameCurrencyRows.map((r) => r.account.credit_limit_minor));
    const afMinor = sumMinorUnits(sameCurrencyRows.map((r) => r.account.annual_fee_minor));

    // Aggregate utilization over visible cards with positive credit limits in reporting currency.
    let utilBal = 0n;
    let utilLim = 0n;
    for (const r of sameCurrencyRows) {
      const lim = r.account.credit_limit_minor
        ? parseStrictBigInt(r.account.credit_limit_minor)
        : null;
      if (lim !== null && lim > 0n) {
        utilLim += lim;
        const bal = r.account.balance_minor ? parseStrictBigInt(r.account.balance_minor) : null;
        if (bal !== null) {
          utilBal += bal;
        }
      }
    }
    const aggregateUtil =
      utilLim > 0n
        ? formatUtilizationFromMinorUnits(utilBal.toString(), utilLim.toString(), locale, dash)
        : dash;

    return { balanceMinor, limitMinor, afMinor, aggregateUtil };
  }, [dash, locale, reportingCurrency, visibleRows]);

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["limit", "balance", "util", "af"]);

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-card"),
          t("sheet-col-account-number"),
          t("sheet-col-owner"),
          t("sheet-col-due"),
          t("sheet-col-limit"),
          t("sheet-col-balance"),
          t("sheet-col-util"),
          t("sheet-col-checked"),
          t("sheet-col-opened"),
          t("sheet-col-af"),
          t("sheet-col-autopay"),
          t("sheet-col-sub"),
          t("sheet-col-notes"),
          t("sheet-col-status"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const { account } = row;
          const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
          const closed = isClosedOnDate(account.closed_on, today);
          const utilStr = formatUtilizationFromMinorUnits(
            account.balance_minor,
            account.credit_limit_minor,
            locale,
            dash,
          );
          const sub = summarizeActiveSignupBonus(account.id, signupBonuses, t, row);
          return [
            account.name,
            account.last4 ? `••••${account.last4}` : dash,
            account.owner_names.join(", ") || dash,
            account.due_day != null ? String(account.due_day) : dash,
            formatMoney(account.credit_limit_minor, account.currency, scale),
            formatMoney(account.balance_minor, account.currency, scale),
            utilStr,
            account.last_checked ? formatDate(account.last_checked) : t("sheet-never"),
            account.opened_on ? formatDate(account.opened_on) : dash,
            formatMoney(account.annual_fee_minor, account.currency, scale),
            localizeSheetAutopay(row.autopay_kind, row.autopay_day, t),
            sub.text,
            (account.notes ?? "").trim() || dash,
            closed ? t("badge-closed") : t("status-filter-open"),
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, formatMoney, locale, signupBonuses, t, today, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="credit-cards-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="credit-cards-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="credit-cards">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "card":
                    return <SortableHeader key={colId} column="card" label={t("sheet-col-card")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "last4":
                    return <SortableHeader key={colId} column="last4" label={t("sheet-col-account-number")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "due":
                    return <SortableHeader key={colId} column="due" label={t("sheet-col-due")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "limit":
                    return <SortableHeader key={colId} column="limit" label={t("sheet-col-limit")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "balance":
                    return <SortableHeader key={colId} column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "util":
                    return <SortableHeader key={colId} column="util" label={t("sheet-col-util")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "checked":
                    return <SortableHeader key={colId} column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "opened":
                    return <SortableHeader key={colId} column="opened" label={t("sheet-col-opened")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "af":
                    return <SortableHeader key={colId} column="af" label={t("sheet-col-af")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "autopay":
                    return <SortableHeader key={colId} column="autopay" label={t("sheet-col-autopay")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "sub":
                    return <SortableHeader key={colId} column="sub" label={t("sheet-col-sub")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "expiration":
                    return <th key={colId} scope="col">{t("sheet-col-expiration")}</th>;
                  case "cvv":
                    return <th key={colId} scope="col">{t("sheet-col-cvv")}</th>;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "status":
                    return <SortableHeader key={colId} column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "login":
                    return <th key={colId} scope="col">{t("sheet-col-login")}</th>;
                  case "actions":
                    return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                  default:
                    return null;
                }
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={cols.visibleCount} className="spreadsheet-empty-cell">
                  <SpreadsheetAccountEmpty message={query.trim() ? undefined : emptyMessage} />
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const { account } = row;
                const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
                const closed = isClosedOnDate(account.closed_on, today);
                const accent = ownerAccentColor(account.is_joint, account.primary_owner_color);
                const sub = summarizeActiveSignupBonus(account.id, signupBonuses, t, row);
                const handleNameClick = () => {
                  if (!readOnly && onEditCard) {
                    onEditCard(row);
                  } else {
                    onSelectRow?.(account);
                  }
                };

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`cc-sheet-row-${account.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildRowMenuEntries(row))}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "card":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <button
                                type="button"
                                className="spreadsheet-link-btn"
                                title={!readOnly && onEditCard ? t("sheet-edit-row") : t("ctx-open-details")}
                                onClick={handleNameClick}
                              >
                                <span className="spreadsheet-name-text">{account.name}</span>
                              </button>
                            </td>
                          );
                        case "last4":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                              <Last4CopyPill
                                last4={account.last4}
                                fullNumber={row.full_number ?? account.account_number}
                                cardAccountId={account.id}
                                client={client}
                                privacyMode={maskAmounts}
                                accountName={account.name}
                                lockEpoch={lockEpoch}
                                compact
                                emptyText={dash}
                                testId={`sheet-last4-pill-${account.id}`}
                              />
                            </td>
                          );
                        case "owner":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              <span className="spreadsheet-owner-cell">
                                <span
                                  className="owner-dot"
                                  style={{ background: accent }}
                                  aria-hidden="true"
                                />
                                <span>{account.owner_names.join(", ") || dash}</span>
                              </span>
                            </td>
                          );
                        case "due":
                          return (
                            <td key={colId} className="spreadsheet-td--num spreadsheet-td--due mono-num">
                              {account.due_day != null ||
                              (!closed &&
                                daysUntilStatementClose(account.statement_close_day, today) !== null) ? (
                                <span className="spreadsheet-due-cell">
                                  {account.due_day != null && (
                                    <>
                                      <span>{account.due_day}</span>
                                      <CardDueCountdownPill
                                        dueDay={account.due_day}
                                        today={today}
                                        closed={closed}
                                        compact
                                        testId={`sheet-card-due-countdown-${account.id}`}
                                      />
                                    </>
                                  )}
                                  <CardStatementClosePill
                                    closeDay={account.statement_close_day}
                                    today={today}
                                    closed={closed}
                                    compact
                                    testId={`sheet-card-close-pill-${account.id}`}
                                  />
                                </span>
                              ) : (
                                dash
                              )}
                            </td>
                          );
                        case "limit":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={account.credit_limit_minor}
                                currency={account.currency}
                                scale={scale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "balance":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineMoneyCell
                                valueMinor={account.balance_minor}
                                currency={account.currency}
                                scale={scale}
                                ariaLabel={`${account.name} ${t("sheet-col-balance")}`}
                                maskAmounts={maskAmounts}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="balance"
                                rowIndex={idx}
                                testId={`cc-sheet-balance-${account.id}`}
                                onSave={(nextMinor, expectedVersion) =>
                                  saveInlineAccountBalance(mutationCtx, account, nextMinor, expectedVersion)
                                }
                              />
                            </td>
                          );
                        case "util":
                          return (
                            <td key={colId} className="spreadsheet-td--num spreadsheet-td--util">
                              <CreditCardUtilizationBar
                                balanceMinor={account.balance_minor}
                                creditLimitMinor={account.credit_limit_minor}
                                cardName={account.name}
                                compact
                                maskAmounts={maskAmounts}
                                testId={`sheet-card-util-bar-${account.id}`}
                              />
                            </td>
                          );
                        case "checked":
                          return (
                            <td key={colId} className="spreadsheet-td--compact">
                              <QuickConfirmCell
                                lastChecked={account.last_checked}
                                staleness={account.staleness}
                                itemLabel={account.name}
                                disabled={closed}
                                testId={`cc-sheet-confirm-${account.id}`}
                                onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                              />
                            </td>
                          );
                        case "opened":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                              {account.opened_on ? formatDate(account.opened_on) : dash}
                            </td>
                          );
                        case "af":
                          return (
                            <td key={colId} className="spreadsheet-td--num spreadsheet-td--af">
                              <span className="spreadsheet-af-cell">
                                <MaskedMoneyValue
                                  valueMinor={account.annual_fee_minor}
                                  currency={account.currency}
                                  scale={scale}
                                  maskAmounts={maskAmounts}
                                />
                                <AnnualFeeCountdownPill
                                  annualFeeDueOn={row.annual_fee_due_on}
                                  today={today}
                                  closed={closed}
                                  compact
                                  testId={`sheet-card-af-countdown-${account.id}`}
                                />
                              </span>
                            </td>
                          );
                        case "autopay":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {(() => {
                                const apClass = classifyAutopayBadge(row, today);
                                if (!apClass) {
                                  return localizeSheetAutopay(row.autopay_kind, row.autopay_day, t);
                                }
                                return (
                                  <span className="spreadsheet-autopay-cell">
                                    <CardAutopayBadge
                                      card={row}
                                      today={today}
                                      compact
                                      testId={`sheet-card-autopay-badge-${account.id}`}
                                    />
                                    {apClass.status === "autopay" && (
                                      <span className="spreadsheet-autopay-detail">
                                        {localizeSheetAutopay(row.autopay_kind, row.autopay_day, t)}
                                      </span>
                                    )}
                                  </span>
                                );
                              })()}
                            </td>
                          );
                        case "sub":
                          return (
                            <td key={colId} className="spreadsheet-cell-sub">
                              {sub.active ? (
                                <span
                                  className={
                                    sub.urgent
                                      ? "badge badge--stale"
                                      : "badge badge--aging"
                                  }
                                  title={sub.text}
                                >
                                  {sub.text}
                                </span>
                              ) : (
                                <span className="spreadsheet-muted">{sub.text}</span>
                              )}
                            </td>
                          );
                        case "expiration":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {renderSecretCell(
                                { entity: "card_extras", id: account.id, field: "expiration" },
                                row.has_expiration,
                                `cc-sheet-expiration-${account.id}`,
                                t("sheet-col-expiration"),
                                account.name,
                              )}
                            </td>
                          );
                        case "cvv":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {renderSecretCell(
                                { entity: "card_extras", id: account.id, field: "cvv" },
                                row.has_cvv,
                                `cc-sheet-cvv-${account.id}`,
                                t("sheet-col-cvv"),
                                account.name,
                              )}
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={account.notes}
                                ariaLabel={`${account.name} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`cc-sheet-notes-${account.id}`}
                                onSave={(nextNotes) =>
                                  saveInlineAccountNotes(mutationCtx, account, nextNotes)
                                }
                              />
                            </td>
                          );
                        case "status":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {closed ? (
                                <ClosedBadge closedOn={account.closed_on} compact />
                              ) : (
                                <span className="badge badge--fresh">
                                  {t("status-filter-open")}
                                </span>
                              )}
                            </td>
                          );
                        case "login":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap" data-copy-value={account.login_url ?? ""}>
                              <InlineUrlCell
                                value={account.login_url}
                                ariaLabel={`${account.name} ${t("detail-login-url")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                testId={`sheet-account-login-${account.id}`}
                                rowIndex={idx}
                                allowEmpty
                                onOpenUrl={onOpenLogin}
                                onSave={onUpdateLoginUrl && ((url) => onUpdateLoginUrl(account, url))}
                              />
                            </td>
                          );
                        case "actions":
                          return (
                            <td key={colId} className="spreadsheet-td--actions">
                              <div className="spreadsheet-action-group">
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                  title={t("sheet-more-actions")}
                                  aria-label={`${account.name} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  data-testid={`cc-sheet-more-${account.id}`}
                                  onClick={(e) => openMenuAtElement(e.currentTarget, buildRowMenuEntries(row))}
                                >
                                  ⋯
                                </button>
                              </div>
                            </td>
                          );
                        default:
                          return null;
                      }
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleRows.length > 0 && (
            <tfoot className="spreadsheet-tfoot" data-testid="cc-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="cc-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the first total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td key={colId} className="spreadsheet-col-sticky" colSpan={totalsLabelSpan}>
                        <strong>{t("sheet-total-rows", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  switch (colId) {
                    case "limit":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totals.limitMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "balance":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totals.balanceMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    case "util":
                      return (
                        <td key={colId} className="spreadsheet-td--num mono-num">
                          <MaskedPercentValue
                            value={totals.aggregateUtil}
                            maskAmounts={maskAmounts && totals.aggregateUtil !== dash}
                          />
                        </td>
                      );
                    case "af":
                      return (
                        <td key={colId} className="spreadsheet-td--num">
                          <MaskedMoneyValue
                            valueMinor={totals.afMinor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                      );
                    default:
                      return <td key={colId} />;
                  }
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
