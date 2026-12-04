// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator, parseStrictBigInt } from "@/i18n/format";
import type {
  NetWorthOverviewDto,
  PersonDto,
  SnapshotDto,
  SnapshotGapDto,
} from "@/ipc/types";
import { copyPlainText, useContextMenu } from "../ContextMenu";
import { computeDeltaPctBps, formatDeltaPctBps } from "../NetWorthDeltaKpiStrip";
import { localizeSnapshotBucket } from "../StalenessBadge";
import { MaskedValue } from "../MaskedValue";
import { useTableColumns, type TableColumnDef } from "../TableColumns";
import {
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareStrings,
  useSheetSort,
} from "./SpreadsheetPrimitives";

const STANDARD_BUCKETS = [
  "cash",
  "invested",
  "retirement",
  "real_estate",
  "other_asset",
  "liability",
] as const;

type BucketKey = (typeof STANDARD_BUCKETS)[number];

type NetWorthSortCol =
  | "date"
  | "origin"
  | "entities"
  | "cash"
  | "invested"
  | "retirement"
  | "real_estate"
  | "other_asset"
  | "unallocated"
  | "liability"
  | "total"
  | "delta"
  | "gaps";

export interface SnapshotDelta {
  deltaMinor: bigint | null;
  deltaPctBps: bigint | null;
}

/**
 * Computes exact BigInt period-over-period delta for each snapshot against its
 * chronologically immediately preceding snapshot (sorted ascending by `as_of`,
 * tie-broken by `id`). The earliest snapshot has `deltaMinor: null`.
 */
export function computeSnapshotDeltas(
  snapshots: readonly SnapshotDto[],
): Map<number, SnapshotDelta> {
  const sorted = [...snapshots].sort((a, b) =>
    a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of),
  );
  const map = new Map<number, SnapshotDelta>();
  let prevTotal: bigint | null = null;
  for (const snap of sorted) {
    const currTotal = parseStrictBigInt(snap.total_minor);
    if (currTotal === null) {
      map.set(snap.id, { deltaMinor: null, deltaPctBps: null });
      continue;
    }
    if (prevTotal === null) {
      map.set(snap.id, { deltaMinor: null, deltaPctBps: null });
    } else {
      const deltaMinor = currTotal - prevTotal;
      const deltaPctBps = computeDeltaPctBps(deltaMinor, prevTotal);
      map.set(snap.id, { deltaMinor, deltaPctBps });
    }
    prevTotal = currTotal;
  }
  return map;
}

function deltaToneClass(delta: bigint): "nw-delta--up" | "nw-delta--down" | "nw-delta--flat" {
  if (delta > 0n) return "nw-delta--up";
  if (delta < 0n) return "nw-delta--down";
  return "nw-delta--flat";
}

function safeBigInt(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  return parseStrictBigInt(raw) ?? 0n;
}

function bucketMinorForSnapshot(snap: SnapshotDto, bucket: BucketKey): string | null {
  let found = false;
  let total = 0n;
  for (const b of snap.buckets) {
    if (b.bucket === bucket) {
      found = true;
      total += safeBigInt(b.total_minor);
    }
  }
  return found ? total.toString() : null;
}

function bucketMinorForLive(
  buckets: readonly { bucket: string; total_minor: string }[],
  bucket: BucketKey,
): string | null {
  let found = false;
  let total = 0n;
  for (const b of buckets) {
    if (b.bucket === bucket) {
      found = true;
      total += safeBigInt(b.total_minor);
    }
  }
  return found ? total.toString() : null;
}

export interface NetWorthSpreadsheetProps {
  overview: NetWorthOverviewDto;
  snapshots?: readonly SnapshotDto[];
  allSnapshots?: readonly SnapshotDto[];
  timeframeControls?: ReactNode;
  isTimeframeEmpty?: boolean;
  onResetTimeframe?: () => void;
  activePerson: PersonDto | null;
  effectiveIncludeEntities: boolean;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  lockEpoch?: number;
  busy?: boolean;
  onRevise: (asOf: string) => void | Promise<void>;
  onDelete: (snap: SnapshotDto) => void | Promise<void>;
}

export const NetWorthSpreadsheet = memo(function NetWorthSpreadsheet({
  overview,
  snapshots,
  allSnapshots,
  timeframeControls,
  isTimeframeEmpty = false,
  onResetTimeframe,
  activePerson,
  effectiveIncludeEntities,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  lockEpoch = 0,
  busy = false,
  onRevise,
  onDelete,
}: NetWorthSpreadsheetProps) {
  const { locale, t, formatDate, formatMoney } = useI18n();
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<NetWorthSortCol>("date", "desc");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const activeSnapshots = snapshots ?? overview.snapshots;
  const deltaSourceSnapshots = allSnapshots ?? activeSnapshots;

  const deltaMap = useMemo(
    () => computeSnapshotDeltas(deltaSourceSnapshots),
    [deltaSourceSnapshots],
  );

  const formatSignedMoney = useCallback(
    (minor: bigint): string => {
      const formatted = formatMoney(minor.toString(), reportingCurrency, reportingScale);
      return minor > 0n ? `+${formatted}` : formatted;
    },
    [formatMoney, reportingCurrency, reportingScale],
  );

  const hasUnallocated = useMemo(
    () => activeSnapshots.some((s) => safeBigInt(s.unallocated_minor) !== 0n),
    [activeSnapshots],
  );

  const columns = useMemo<readonly TableColumnDef[]>(() => {
    const defs: TableColumnDef[] = [
      { id: "date", label: t("sheet-col-date"), locked: true },
      { id: "origin", label: t("sheet-col-origin") },
      { id: "entities", label: t("sheet-col-entities") },
      { id: "cash", label: localizeSnapshotBucket("cash", t) },
      { id: "invested", label: localizeSnapshotBucket("invested", t) },
      { id: "retirement", label: localizeSnapshotBucket("retirement", t) },
      { id: "real_estate", label: localizeSnapshotBucket("real_estate", t) },
      { id: "other_asset", label: localizeSnapshotBucket("other_asset", t) },
    ];
    if (hasUnallocated) {
      defs.push({ id: "unallocated", label: localizeSnapshotBucket("unallocated", t) });
    }
    defs.push(
      { id: "liability", label: localizeSnapshotBucket("liability", t) },
      { id: "total", label: t("snapshot-total") },
      { id: "delta", label: t("nw-sheet-col-delta") },
      { id: "gaps", label: t("sheet-col-gaps") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    );
    return defs;
  }, [hasUnallocated, t]);
  const cols = useTableColumns("net-worth", columns, lockEpoch);

  const formatGapReason = (reason: string): string => {
    if (reason === "unknown_balance") return t("nw-gap-reason-unknown");
    if (reason === "missing_quote") return t("nw-gap-reason-missing-quote");
    return reason;
  };

  const formatGapLabel = (gap: SnapshotGapDto): string => {
    if (gap.label && gap.label.trim()) {
      return gap.label;
    }
    if (gap.property_id != null) {
      return t("nw-gap-item-property", { id: gap.property_id });
    }
    if (gap.account_id != null) {
      return t("nw-gap-item-account", { id: gap.account_id });
    }
    return dash;
  };

  const visibleSnapshots = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = activeSnapshots.filter((snap) => {
      if (!q) {
        return true;
      }
      const hay = [
        snap.as_of,
        formatDate(snap.as_of),
        snap.origin,
        snap.revised ? "revised" : "",
        snap.gaps.map((g) => g.label ?? "").join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      if (sortCol === "delta") {
        const da = deltaMap.get(a.id)?.deltaMinor ?? null;
        const db = deltaMap.get(b.id)?.deltaMinor ?? null;
        if (da === null && db === null) {
          const tie = a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of);
          return tie * dir;
        }
        if (da === null) return 1;
        if (db === null) return -1;
        if (da < db) return -1 * dir;
        if (da > db) return 1 * dir;
        const tie = a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of);
        return tie * dir;
      }

      let cmp = 0;
      switch (sortCol) {
        case "date":
          cmp = compareStrings(a.as_of, b.as_of, collator);
          break;
        case "origin":
          cmp = compareStrings(a.origin, b.origin, collator);
          break;
        case "entities":
          cmp = Number(a.include_entities) - Number(b.include_entities);
          break;
        case "cash":
        case "invested":
        case "retirement":
        case "real_estate":
        case "other_asset":
        case "liability":
          cmp = compareMinorUnits(
            bucketMinorForSnapshot(a, sortCol),
            bucketMinorForSnapshot(b, sortCol),
          );
          break;
        case "unallocated":
          cmp = compareMinorUnits(a.unallocated_minor, b.unallocated_minor);
          break;
        case "total":
          cmp = compareMinorUnits(a.total_minor, b.total_minor);
          break;
        case "gaps":
          cmp = a.gaps.length - b.gaps.length;
          break;
      }
      if (cmp === 0) {
        cmp = a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of);
      }
      return cmp * dir;
    });

    return filtered;
  }, [activeSnapshots, collator, deltaMap, formatDate, query, sortCol, sortDir]);

  const buildTsv = useCallback(() => {
    const tsvColumnIds: NetWorthSortCol[] = [
      "date",
      "origin",
      "entities",
      "cash",
      "invested",
      "retirement",
      "real_estate",
      "other_asset",
    ];
    if (hasUnallocated) {
      tsvColumnIds.push("unallocated");
    }
    tsvColumnIds.push("liability", "total", "delta", "gaps");
    const keep = tsvColumnIds.map((colId) => cols.isVisible(colId));

    const headers: string[] = [
      t("sheet-col-date"),
      t("sheet-col-origin"),
      t("sheet-col-entities"),
      localizeSnapshotBucket("cash", t),
      localizeSnapshotBucket("invested", t),
      localizeSnapshotBucket("retirement", t),
      localizeSnapshotBucket("real_estate", t),
      localizeSnapshotBucket("other_asset", t),
    ];
    if (hasUnallocated) {
      headers.push(localizeSnapshotBucket("unallocated", t));
    }
    headers.push(
      localizeSnapshotBucket("liability", t),
      t("snapshot-total"),
      t("nw-sheet-col-delta"),
      t("sheet-col-gaps"),
    );

    const rows = visibleSnapshots.map((snap) => {
      const originBase =
        snap.origin === "imported" ? t("nw-origin-imported") : t("nw-origin-computed");
      const origin = snap.revised ? `${originBase} (${t("nw-badge-revised")})` : originBase;
      const unalloc = safeBigInt(snap.unallocated_minor);
      const snapDelta = deltaMap.get(snap.id);
      const deltaText =
        snapDelta && snapDelta.deltaMinor !== null
          ? formatSignedMoney(snapDelta.deltaMinor)
          : dash;
      const cells: string[] = [
        formatDate(snap.as_of),
        origin,
        snap.include_entities ? t("ccol-bool-true") : t("ccol-bool-false"),
        formatMoney(bucketMinorForSnapshot(snap, "cash"), reportingCurrency, reportingScale),
        formatMoney(bucketMinorForSnapshot(snap, "invested"), reportingCurrency, reportingScale),
        formatMoney(bucketMinorForSnapshot(snap, "retirement"), reportingCurrency, reportingScale),
        formatMoney(bucketMinorForSnapshot(snap, "real_estate"), reportingCurrency, reportingScale),
        formatMoney(bucketMinorForSnapshot(snap, "other_asset"), reportingCurrency, reportingScale),
      ];
      if (hasUnallocated) {
        cells.push(
          formatMoney(
            unalloc !== 0n ? snap.unallocated_minor : null,
            reportingCurrency,
            reportingScale,
          ),
        );
      }
      cells.push(
        formatMoney(bucketMinorForSnapshot(snap, "liability"), reportingCurrency, reportingScale),
        formatMoney(snap.total_minor, reportingCurrency, reportingScale),
        deltaText,
        String(snap.gaps.length),
      );
      return cells.filter((_, index) => keep[index]);
    });

    return { headers: headers.filter((_, index) => keep[index]), rows };
  }, [
    cols,
    dash,
    deltaMap,
    formatDate,
    formatMoney,
    formatSignedMoney,
    hasUnallocated,
    reportingCurrency,
    reportingScale,
    t,
    visibleSnapshots,
  ]);

  return (
    <div className="spreadsheet-section" data-testid="net-worth-spreadsheet">
      {/* Compact dense live net-worth bucket strip/table */}
      <SpreadsheetScrollFrame data-testid="nw-sheet-live-card">
        <table className="spreadsheet-table" data-testid="nw-sheet-live-table">
          <thead>
            <tr>
              <th scope="col" className="spreadsheet-col-sticky">
                {t("nw-live-heading", { date: formatDate(overview.live.as_of) })}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {localizeSnapshotBucket("cash", t)}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {localizeSnapshotBucket("invested", t)}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {localizeSnapshotBucket("retirement", t)}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {localizeSnapshotBucket("real_estate", t)}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {localizeSnapshotBucket("other_asset", t)}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {localizeSnapshotBucket("liability", t)}
              </th>
              <th scope="col" className="spreadsheet-th--num">
                {t("snapshot-total")}
              </th>
              <th scope="col">{t("sheet-col-gaps")}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="spreadsheet-row spreadsheet-totals-row">
              <td className="spreadsheet-col-sticky spreadsheet-cell-nowrap">
                <div className="inline-meta">
                  <span className="tag-badge" data-testid="nw-live-scope">
                    {activePerson
                      ? t("nw-live-scope-person", { person: activePerson.preferred_name })
                      : t("nw-live-scope-household")}
                  </span>
                  <span className="tag-badge">
                    {effectiveIncludeEntities
                      ? t("nw-badge-entities-on")
                      : t("nw-badge-entities-off")}
                  </span>
                </div>
              </td>
              {STANDARD_BUCKETS.map((bucket) => {
                const minor = bucketMinorForLive(overview.live.buckets, bucket);
                return (
                  <td
                    key={bucket}
                    className="spreadsheet-td--num"
                    data-testid={`nw-live-bucket-${bucket}`}
                  >
                    <MaskedMoneyValue
                      valueMinor={minor}
                      currency={reportingCurrency}
                      scale={reportingScale}
                      maskAmounts={maskAmounts}
                    />
                  </td>
                );
              })}
              <td className="spreadsheet-td--num" data-testid="nw-live-total">
                <strong>
                  <MaskedMoneyValue
                    valueMinor={overview.live.total_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </strong>
              </td>
              <td className="spreadsheet-cell-truncate">
                {overview.live.gaps.length === 0 ? (
                  <span className="spreadsheet-muted">{t("nw-gaps-empty")}</span>
                ) : (
                  <span
                    className="status-badge status-badge--unknown"
                    data-testid="nw-live-gaps"
                    title={overview.live.gaps
                      .map((g) => `${formatGapLabel(g)} (${formatGapReason(g.reason)})`)
                      .join(", ")}
                  >
                    {t("snapshot-gaps", { count: overview.live.gaps.length })}
                  </span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </SpreadsheetScrollFrame>

      {/* Dense Excel Track-sheet style stored snapshots table */}
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleSnapshots.length}
        totalCount={overview.snapshots.length}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="net-worth-sheet-toolbar"
      >
        {timeframeControls}
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="net-worth">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "date":
                    return (
                      <SortableHeader
                        key={colId}
                        column="date"
                        label={t("sheet-col-date")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        className="spreadsheet-col-sticky"
                      />
                    );
                  case "origin":
                    return (
                      <SortableHeader
                        key={colId}
                        column="origin"
                        label={t("sheet-col-origin")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                    );
                  case "entities":
                    return (
                      <SortableHeader
                        key={colId}
                        column="entities"
                        label={t("sheet-col-entities")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                    );
                  case "cash":
                    return (
                      <SortableHeader
                        key={colId}
                        column="cash"
                        label={localizeSnapshotBucket("cash", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "invested":
                    return (
                      <SortableHeader
                        key={colId}
                        column="invested"
                        label={localizeSnapshotBucket("invested", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "retirement":
                    return (
                      <SortableHeader
                        key={colId}
                        column="retirement"
                        label={localizeSnapshotBucket("retirement", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "real_estate":
                    return (
                      <SortableHeader
                        key={colId}
                        column="real_estate"
                        label={localizeSnapshotBucket("real_estate", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "other_asset":
                    return (
                      <SortableHeader
                        key={colId}
                        column="other_asset"
                        label={localizeSnapshotBucket("other_asset", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "unallocated":
                    // Declared only while the current snapshots have unallocated value, so its
                    // presence in `visibleIds` is the guard.
                    return (
                      <SortableHeader
                        key={colId}
                        column="unallocated"
                        label={localizeSnapshotBucket("unallocated", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "liability":
                    return (
                      <SortableHeader
                        key={colId}
                        column="liability"
                        label={localizeSnapshotBucket("liability", t)}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "total":
                    return (
                      <SortableHeader
                        key={colId}
                        column="total"
                        label={t("snapshot-total")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "delta":
                    return (
                      <SortableHeader
                        key={colId}
                        column="delta"
                        label={t("nw-sheet-col-delta")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "gaps":
                    return (
                      <SortableHeader
                        key={colId}
                        column="gaps"
                        label={t("sheet-col-gaps")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        numeric
                      />
                    );
                  case "actions":
                    return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                  default:
                    return null;
                }
              })}
            </tr>
          </thead>
          <tbody>
            {visibleSnapshots.length === 0 ? (
              <tr>
                <td colSpan={cols.visibleCount} className="spreadsheet-empty-cell">
                  {overview.snapshots.length === 0 ? (
                    t("nw-history-empty")
                  ) : isTimeframeEmpty && query.trim() === "" ? (
                    <div className="nw-tf-empty-notice">
                      <span>{t("nw-tf-empty")}</span>
                      {onResetTimeframe && (
                        <button
                          type="button"
                          className="btn-sm"
                          data-testid="nw-tf-reset-btn"
                          onClick={onResetTimeframe}
                        >
                          {t("nw-tf-show-all")}
                        </button>
                      )}
                    </div>
                  ) : (
                    t("sheet-empty")
                  )}
                </td>
              </tr>
            ) : (
              visibleSnapshots.map((snap) => {
                const unalloc = safeBigInt(snap.unallocated_minor);
                const gapSummary = snap.gaps
                  .map((g) => `${formatGapLabel(g)} (${formatGapReason(g.reason)})`)
                  .join(", ");
                const buildSnapMenuEntries = () => [
                  {
                    id: "revise",
                    requiresWrite: true,
                    label: t("ctx-revise"),
                    disabled: busy,
                    onSelect: () => onRevise(snap.as_of),
                  },
                  {
                    id: "copy-total",
                    label: t("ctx-copy-total"),
                    disabled: maskAmounts,
                    onSelect: () => {
                      if (maskAmounts) {
                        return;
                      }
                      void copyPlainText(
                        formatMoney(snap.total_minor, reportingCurrency, reportingScale),
                      );
                    },
                  },
                  { id: "div-del", kind: "divider" as const },
                  {
                    id: "delete",
                    requiresWrite: true,
                    label: t("ctx-delete"),
                    danger: true,
                    disabled: busy,
                    onSelect: () => onDelete(snap),
                  },
                ];

                return (
                  <tr
                    key={snap.id}
                    className="spreadsheet-row"
                    data-testid={`nw-snapshot-row-${snap.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildSnapMenuEntries())}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "date":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-nowrap mono-num">
                              <strong>{formatDate(snap.as_of)}</strong>
                            </td>
                          );
                        case "origin":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              <div className="inline-meta">
                                <span
                                  className={`status-badge ${
                                    snap.origin === "imported"
                                      ? "status-badge--aging"
                                      : "status-badge--fresh"
                                  }`}
                                  data-testid={`nw-origin-${snap.id}`}
                                >
                                  {snap.origin === "imported"
                                    ? t("nw-origin-imported")
                                    : t("nw-origin-computed")}
                                </span>
                                {snap.revised && (
                                  <span className="tag-badge" data-testid={`nw-revised-${snap.id}`}>
                                    {t("nw-badge-revised")}
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        case "entities":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {snap.include_entities ? t("ccol-bool-true") : t("ccol-bool-false")}
                            </td>
                          );
                        case "cash":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={bucketMinorForSnapshot(snap, "cash")}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "invested":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={bucketMinorForSnapshot(snap, "invested")}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "retirement":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={bucketMinorForSnapshot(snap, "retirement")}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "real_estate":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={bucketMinorForSnapshot(snap, "real_estate")}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "other_asset":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={bucketMinorForSnapshot(snap, "other_asset")}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "unallocated":
                          // Declared only while the current snapshots have unallocated value, so
                          // its presence in `visibleIds` is the guard.
                          return (
                            <td
                              key={colId}
                              className="spreadsheet-td--num"
                              data-testid={unalloc !== 0n ? `nw-unallocated-${snap.id}` : undefined}
                            >
                              <MaskedMoneyValue
                                valueMinor={unalloc !== 0n ? snap.unallocated_minor : null}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "liability":
                          return (
                            <td key={colId} className="spreadsheet-td--num">
                              <MaskedMoneyValue
                                valueMinor={bucketMinorForSnapshot(snap, "liability")}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </td>
                          );
                        case "total":
                          return (
                            <td
                              key={colId}
                              className="spreadsheet-td--num"
                              data-testid={`nw-snap-total-${snap.id}`}
                            >
                              <strong>
                                <MaskedMoneyValue
                                  valueMinor={snap.total_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  maskAmounts={maskAmounts}
                                />
                              </strong>
                            </td>
                          );
                        case "delta":
                          return (() => {
                            const snapDelta = deltaMap.get(snap.id);
                            const deltaMinor = snapDelta?.deltaMinor ?? null;
                            const deltaPctBps = snapDelta?.deltaPctBps ?? null;
                            if (deltaMinor === null) {
                              return (
                                <td
                                  key={colId}
                                  className="spreadsheet-td--num mono-num spreadsheet-cell-nowrap"
                                  data-testid={`nw-sheet-delta-${snap.id}`}
                                >
                                  <span className="spreadsheet-muted">{dash}</span>
                                </td>
                              );
                            }
                            const toneClass = maskAmounts ? "" : deltaToneClass(deltaMinor);
                            const signedText = formatSignedMoney(deltaMinor);
                            const pctText =
                              deltaPctBps !== null
                                ? formatDeltaPctBps(deltaPctBps, deltaMinor)
                                : null;
                            if (maskAmounts) {
                              return (
                                <td
                                  key={colId}
                                  className="spreadsheet-td--num mono-num spreadsheet-cell-nowrap"
                                  data-testid={`nw-sheet-delta-${snap.id}`}
                                >
                                  <MaskedValue
                                    value={pctText !== null ? `${signedText} (${pctText})` : signedText}
                                    masked
                                    className="mono-num"
                                  />
                                </td>
                              );
                            }
                            return (
                              <td
                                key={colId}
                                className={`spreadsheet-td--num mono-num spreadsheet-cell-nowrap ${toneClass}`}
                                data-testid={`nw-sheet-delta-${snap.id}`}
                              >
                                <span>{signedText}</span>
                                {pctText !== null && (
                                  <span className="nw-sheet-delta-pct"> ({pctText})</span>
                                )}
                              </td>
                            );
                          })();
                        case "gaps":
                          return (
                            <td key={colId} className="spreadsheet-td--num mono-num" title={gapSummary || undefined}>
                              {snap.gaps.length > 0 ? (
                                <span className="status-badge status-badge--unknown">
                                  {t("snapshot-gaps", { count: snap.gaps.length })}
                                </span>
                              ) : (
                                <span className="spreadsheet-muted">0</span>
                              )}
                            </td>
                          );
                        case "actions":
                          return (
                            <td key={colId} className="spreadsheet-td--actions">
                              <div className="spreadsheet-action-group">
                                <LedgerWriteButton
                                  type="button"
                                  className="spreadsheet-action-btn"
                                  disabled={busy}
                                  data-sheet-row-edit="true"
                                  onClick={() => void onRevise(snap.as_of)}
                                >
                                  {t("nw-action-revise")}
                                </LedgerWriteButton>
                                <LedgerWriteButton
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                  disabled={busy}
                                  onClick={() => void onDelete(snap)}
                                >
                                  {t("nw-action-delete")}
                                </LedgerWriteButton>
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                  title={t("sheet-more-actions")}
                                  aria-label={`${formatDate(snap.as_of)} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  data-testid={`nw-sheet-more-${snap.id}`}
                                  onClick={(e) => openMenuAtElement(e.currentTarget, buildSnapMenuEntries())}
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
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
