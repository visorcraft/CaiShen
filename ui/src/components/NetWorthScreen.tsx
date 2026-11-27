import { useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  NetWorthFilterDto,
  NetWorthOverviewDto,
  PersonDto,
  SnapshotDto,
  SnapshotGapDto,
} from "@/ipc/types";
import { localizeSnapshotBucket } from "./StalenessBadge";

const BUCKET_SERIES = [
  { key: "cash", color: "var(--chart-cash)" },
  { key: "invested", color: "var(--chart-invested)" },
  { key: "retirement", color: "var(--chart-retirement)" },
  { key: "real_estate", color: "var(--chart-real-estate)" },
  { key: "other_asset", color: "var(--chart-other-asset)" },
  { key: "unallocated", color: "var(--chart-unallocated)" },
  { key: "liability", color: "var(--chart-liability)" },
] as const;

const CHART_WIDTH = 760;
const CHART_HEIGHT = 260;
const PAD_LEFT = 48;
const PAD_RIGHT = 24;
const PAD_TOP = 20;
const PAD_BOTTOM = 34;
const PLOT_W = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;

function safeBigInt(raw: string | null | undefined): bigint {
  if (!raw) return 0n;
  try {
    return BigInt(raw.trim());
  } catch {
    return 0n;
  }
}

function snapshotBucketMap(snap: SnapshotDto): Map<string, bigint> {
  const map = new Map<string, bigint>();
  for (const b of snap.buckets) {
    map.set(b.bucket, (map.get(b.bucket) ?? 0n) + safeBigInt(b.total_minor));
  }
  const unalloc = safeBigInt(snap.unallocated_minor);
  if (unalloc !== 0n) {
    map.set("unallocated", (map.get("unallocated") ?? 0n) + unalloc);
  }
  return map;
}

export interface NetWorthScreenProps {
  client: CaiShenClient;
  overview: NetWorthOverviewDto;
  people: PersonDto[];
  filter: NetWorthFilterDto;
  onFilterChange: (next: NetWorthFilterDto) => void;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export function NetWorthScreen({
  client,
  overview,
  people,
  filter,
  onFilterChange,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: NetWorthScreenProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );

  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const activePerson = useMemo(
    () => activePeople.find((p) => p.id === filter.person_id) ?? null,
    [activePeople, filter.person_id],
  );
  const effectiveIncludeEntities =
    filter.include_entities !== null && filter.include_entities !== undefined
      ? filter.include_entities
      : overview.live.include_entities;

  const chronological = useMemo(
    () =>
      [...overview.snapshots].sort((a, b) =>
        a.as_of === b.as_of ? a.id - b.id : a.as_of.localeCompare(b.as_of),
      ),
    [overview.snapshots],
  );

  const newestFirst = useMemo(() => [...chronological].reverse(), [chronological]);

  const hasUnallocated = useMemo(
    () => chronological.some((s) => safeBigInt(s.unallocated_minor) !== 0n),
    [chronological],
  );

  const chartModel = useMemo(() => {
    if (chronological.length === 0) {
      return null;
    }

    let maxPos = 0n;
    let minNeg = 0n;

    const prepared = chronological.map((snap) => {
      const bMap = snapshotBucketMap(snap);
      let posSum = 0n;
      let negSum = 0n;
      for (const series of BUCKET_SERIES) {
        const val = bMap.get(series.key) ?? 0n;
        if (val > 0n) posSum += val;
        if (val < 0n) negSum += val;
      }
      const total = safeBigInt(snap.total_minor);
      if (posSum > maxPos) maxPos = posSum;
      if (total > maxPos) maxPos = total;
      if (negSum < minNeg) minNeg = negSum;
      if (total < minNeg) minNeg = total;
      return { snap, bMap, total };
    });

    const span = maxPos - minNeg > 0n ? maxPos - minNeg : 1n;
    const toY = (val: bigint): number => {
      const frac = Number(((maxPos - val) * 10000n) / span) / 10000;
      return PAD_TOP + frac * PLOT_H;
    };

    const zeroY = toY(0n);
    const count = prepared.length;
    const slotW = PLOT_W / Math.max(count, 1);
    const barW = Math.min(44, Math.max(14, slotW * 0.55));

    const points = prepared.map((item, idx) => {
      const cx = PAD_LEFT + slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      let posAcc = 0n;
      let negAcc = 0n;

      const segments: Array<{
        key: string;
        color: string;
        y: number;
        height: number;
        value: bigint;
      }> = [];

      for (const series of BUCKET_SERIES) {
        const val = item.bMap.get(series.key) ?? 0n;
        if (val === 0n) continue;
        if (val > 0n) {
          const yTop = toY(posAcc + val);
          const yBot = toY(posAcc);
          segments.push({
            key: series.key,
            color: series.color,
            y: yTop,
            height: Math.max(1, yBot - yTop),
            value: val,
          });
          posAcc += val;
        } else {
          const yTop = toY(negAcc);
          const yBot = toY(negAcc + val);
          segments.push({
            key: series.key,
            color: series.color,
            y: yTop,
            height: Math.max(1, yBot - yTop),
            value: val,
          });
          negAcc += val;
        }
      }

      return {
        snap: item.snap,
        cx,
        x,
        barW,
        totalY: toY(item.total),
        segments,
      };
    });

    const polylinePoints = points.map((p) => `${p.cx.toFixed(1)},${p.totalY.toFixed(1)}`).join(" ");
    return { zeroY, points, polylinePoints };
  }, [chronological]);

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
    return t("balance-unknown-dash");
  };

  const handleSnapshotNow = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const snap = await client.snapshotNow();
      setBanner({
        kind: "success",
        text: t("nw-snapshot-created", { date: formatDate(snap.as_of) }),
      });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusy(false);
    }
  };

  const handleRevise = async (asOf: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const snap = await client.reviseSnapshot(asOf);
      setBanner({
        kind: "success",
        text: t("nw-snapshot-revised", { date: formatDate(snap.as_of) }),
      });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (snap: SnapshotDto) => {
    setBusy(true);
    setBanner(null);
    try {
      await client.deleteSnapshot(snap.id);
      setBanner({
        kind: "success",
        text: t("nw-snapshot-deleted", { date: formatDate(snap.as_of) }),
      });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEntitiesDefault = async () => {
    setBusy(true);
    setBanner(null);
    try {
      await client.setIncludeEntities(effectiveIncludeEntities);
      setBanner({ kind: "success", text: t("nw-entities-default-saved") });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 style={{ margin: 0 }}>{t("nw-title")}</h2>
          <div className="field-hint">{t("nw-subtitle")}</div>
        </div>
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void handleSnapshotNow()}
        >
          {t("nw-snapshot-now")}
        </button>
      </div>

      {/* Live Filters */}
      <div className="register-toolbar">
        <div className="register-toolbar-row">
          <div className="chip-group" role="group" aria-label={t("nav-people")}>
            <button
              type="button"
              className="chip"
              aria-pressed={filter.person_id == null}
              onClick={() => onFilterChange({ ...filter, person_id: null })}
            >
              {t("nw-filter-household")}
            </button>
            {activePeople.map((person) => (
              <button
                key={person.id}
                type="button"
                className="chip"
                aria-pressed={filter.person_id === person.id}
                data-nw-person-chip={person.id}
                onClick={() =>
                  onFilterChange({
                    ...filter,
                    person_id: filter.person_id === person.id ? null : person.id,
                  })
                }
              >
                <span
                  className="owner-dot"
                  style={{ background: person.color }}
                  aria-hidden="true"
                />
                <span>{person.preferred_name}</span>
              </button>
            ))}
          </div>

          <label className="checkbox-field" style={{ alignItems: "center" }}>
            <input
              type="checkbox"
              checked={effectiveIncludeEntities}
              onChange={(e) =>
                onFilterChange({ ...filter, include_entities: e.target.checked })
              }
            />
            <span>{t("nw-include-entities")}</span>
          </label>

          {effectiveIncludeEntities !== overview.default_include_entities && (
            <button
              type="button"
              className="btn-sm"
              disabled={busy}
              onClick={() => void handleSaveEntitiesDefault()}
            >
              {t("nw-save-entities-default")}
            </button>
          )}
        </div>
        <div className="field-hint">{t("nw-filter-note")}</div>
      </div>

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="nw-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div className="nw-scroll">
        {/* Live Net Worth Summary */}
        <section className="nw-chart-card" data-testid="nw-live-card">
          <div className="inv-card-header">
            <div className="review-card-title-row">
              <strong>
                {t("nw-live-heading", { date: formatDate(overview.live.as_of) })}
              </strong>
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
            <div className="metric-value" style={{ fontSize: "22px" }} data-testid="nw-live-total">
              {formatMoney(overview.live.total_minor, reportingCurrency, reportingScale)}
            </div>
          </div>

          <div className="footer-metrics" data-testid="nw-live-buckets">
            {overview.live.buckets.map((b) => (
              <div key={b.bucket} className="metric-item" data-testid={`nw-live-bucket-${b.bucket}`}>
                <span className="metric-label">{localizeSnapshotBucket(b.bucket, t)}</span>
                <span className="mono-num" style={{ fontWeight: 700 }}>
                  {formatMoney(b.total_minor, reportingCurrency, reportingScale)}
                </span>
              </div>
            ))}
          </div>

          <div style={{ paddingTop: "8px", borderTop: "1px solid var(--separator)" }}>
            <strong>{t("nw-gaps-title")}</strong>
            {overview.live.gaps.length === 0 ? (
              <div className="field-hint">{t("nw-gaps-empty")}</div>
            ) : (
              <div className="chip-group" style={{ marginTop: "6px" }} data-testid="nw-live-gaps">
                {overview.live.gaps.map((g, idx) => (
                  <span
                    key={`${g.account_id ?? "p"}-${g.property_id ?? "a"}-${idx}`}
                    className="status-badge status-badge--unknown"
                  >
                    {formatGapLabel(g)} · {formatGapReason(g.reason)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SVG Stacked-Bucket Chart + Total Line */}
        <section className="nw-chart-card" data-testid="nw-chart-section">
          <strong>{t("nw-chart-title")}</strong>
          <div className="nw-legend">
            {BUCKET_SERIES.filter((s) => s.key !== "unallocated" || hasUnallocated).map((s) => (
              <span key={s.key} className="nw-legend-item">
                <span className="nw-legend-swatch" style={{ background: s.color }} aria-hidden="true" />
                <span>{localizeSnapshotBucket(s.key, t)}</span>
              </span>
            ))}
            <span className="nw-legend-item">
              <span
                className="nw-legend-swatch"
                style={{ background: "var(--chart-total-line)", height: "3px" }}
                aria-hidden="true"
              />
              <span>{t("nw-chart-total-series")}</span>
            </span>
          </div>

          {!chartModel ? (
            <div className="field-hint">{t("nw-chart-empty")}</div>
          ) : (
            <svg
              className="nw-chart-svg"
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
              role="img"
              aria-label={t("nw-chart-title")}
              data-testid="nw-chart-svg"
            >
              {/* Zero baseline */}
              <line
                x1={PAD_LEFT}
                y1={chartModel.zeroY}
                x2={CHART_WIDTH - PAD_RIGHT}
                y2={chartModel.zeroY}
                stroke="var(--separator-strong)"
                strokeWidth="1.5"
              />

              {/* Stacked bars per existing snapshot date */}
              {chartModel.points.map((pt) => (
                <g key={pt.snap.id} data-snapshot-bar={pt.snap.as_of}>
                  {pt.segments.map((seg) => (
                    <rect
                      key={seg.key}
                      data-series={seg.key}
                      x={pt.x}
                      y={seg.y}
                      width={pt.barW}
                      height={seg.height}
                      fill={seg.color}
                      stroke="var(--surface-0)"
                      strokeWidth="1"
                    >
                      <title>
                        {formatDate(pt.snap.as_of)} - {localizeSnapshotBucket(seg.key, t)}:{" "}
                        {formatMoney(seg.value.toString(), reportingCurrency, reportingScale)}
                      </title>
                    </rect>
                  ))}
                  <text
                    x={pt.cx}
                    y={CHART_HEIGHT - 10}
                    textAnchor="middle"
                    fontSize="11"
                    fill="var(--text-secondary)"
                  >
                    {pt.snap.as_of}
                  </text>
                </g>
              ))}

              {/* Net worth total line connecting existing snapshot points */}
              {chartModel.points.length >= 2 && (
                <polyline
                  data-testid="nw-chart-total-line"
                  fill="none"
                  stroke="var(--chart-total-line)"
                  strokeWidth="2.5"
                  points={chartModel.polylinePoints}
                />
              )}

              {chartModel.points.map((pt) => (
                <circle
                  key={`total-${pt.snap.id}`}
                  data-testid={`nw-chart-total-dot-${pt.snap.as_of}`}
                  cx={pt.cx}
                  cy={pt.totalY}
                  r="4.5"
                  fill="var(--accent)"
                  stroke="var(--chart-total-line)"
                  strokeWidth="2"
                >
                  <title>
                    {formatDate(pt.snap.as_of)} - {t("snapshot-total")}:{" "}
                    {formatMoney(pt.snap.total_minor, reportingCurrency, reportingScale)}
                  </title>
                </circle>
              ))}
            </svg>
          )}
        </section>

        {/* Stored Household Snapshots History */}
        <section className="nw-chart-card" data-testid="nw-history-section">
          <strong>{t("nw-history-title")}</strong>
          {newestFirst.length === 0 ? (
            <div className="field-hint">{t("nw-history-empty")}</div>
          ) : (
            <div className="nw-snapshot-list">
              {newestFirst.map((snap) => {
                const unalloc = safeBigInt(snap.unallocated_minor);
                return (
                  <article
                    key={snap.id}
                    className="nw-snapshot-row"
                    data-testid={`nw-snapshot-row-${snap.id}`}
                  >
                    <div className="inv-card-header">
                      <div className="review-card-title-row">
                        <strong className="mono-num">{formatDate(snap.as_of)}</strong>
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
                        <span className="tag-badge">
                          {snap.include_entities
                            ? t("nw-badge-entities-on")
                            : t("nw-badge-entities-off")}
                        </span>
                        {snap.gaps.length > 0 && (
                          <span className="status-badge status-badge--unknown">
                            {t("snapshot-gaps", { count: snap.gaps.length })}
                          </span>
                        )}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <strong className="mono-num" data-testid={`nw-snap-total-${snap.id}`}>
                          {formatMoney(snap.total_minor, reportingCurrency, reportingScale)}
                        </strong>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={busy}
                          onClick={() => void handleRevise(snap.as_of)}
                        >
                          {t("nw-action-revise")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={busy}
                          onClick={() => void handleDelete(snap)}
                        >
                          {t("nw-action-delete")}
                        </button>
                      </div>
                    </div>

                    <div className="snapshot-buckets">
                      {snap.buckets.map((b) => (
                        <span key={b.bucket} className="tag-badge mono-num">
                          {localizeSnapshotBucket(b.bucket, t)}:{" "}
                          {formatMoney(b.total_minor, reportingCurrency, reportingScale)}
                        </span>
                      ))}
                      {unalloc !== 0n && (
                        <span
                          className="tag-badge mono-num"
                          data-testid={`nw-unallocated-${snap.id}`}
                        >
                          {localizeSnapshotBucket("unallocated", t)}:{" "}
                          {formatMoney(snap.unallocated_minor, reportingCurrency, reportingScale)}
                        </span>
                      )}
                    </div>

                    {snap.gaps.length > 0 && (
                      <div className="chip-group">
                        {snap.gaps.map((g, idx) => (
                          <span
                            key={`${snap.id}-gap-${idx}`}
                            className="field-hint"
                          >
                            {formatGapLabel(g)} ({formatGapReason(g.reason)})
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
