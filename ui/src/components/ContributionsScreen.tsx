import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  minorUnitsToEditableString,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionSource,
  ContributionsOverviewDto,
  PersonDto,
} from "@/ipc/types";
import { localizeKind } from "./StalenessBadge";

const CONTRIBUTION_SOURCES: readonly {
  readonly code: ContributionSource;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "employee", labelKey: "ctr-source-employee" },
  { code: "employer", labelKey: "ctr-source-employer" },
  { code: "rollover", labelKey: "ctr-source-rollover" },
];

function formatBpsPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "";
  const whole = Math.trunc(bps / 100);
  const rem = Math.abs(bps % 100);
  if (rem === 0) return `${whole}%`;
  return `${whole}.${String(rem).padStart(2, "0").replace(/0+$/, "")}%`;
}

export interface ContributionsScreenProps {
  client: CaiShenClient;
  overview: ContributionsOverviewDto;
  taxYear: number;
  onChangeTaxYear: (year: number) => void;
  people: PersonDto[];
  accounts: AccountRowDto[];
  subtypes: AccountSubtypeDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export function ContributionsScreen({
  client,
  overview,
  taxYear,
  onChangeTaxYear,
  people,
  accounts,
  subtypes,
  today,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: ContributionsScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();

  // Strictly match core validation:
  // - Upsert Limit person dropdown: non-entity people only
  // - Contribution Entry account dropdown: retirement & education accounts only
  const eligiblePeople = useMemo(
    () => people.filter((p) => !p.archived && p.kind !== "entity"),
    [people],
  );
  const eligibleAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => !a.closed_on && (a.kind === "retirement" || a.kind === "education"),
      ),
    [accounts],
  );

  const [tab, setTab] = useState<"rooms" | "limits" | "entries">("rooms");
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const [seedBusy, setSeedBusy] = useState(false);

  // Limit upsert form state
  const [limitPersonId, setLimitPersonId] = useState<number>(eligiblePeople[0]?.id ?? 0);
  const [limitSubtypeId, setLimitSubtypeId] = useState<number>(subtypes[0]?.id ?? 0);
  const [limitAmount, setLimitAmount] = useState("");
  const [limitNote, setLimitNote] = useState("");
  const [limitBusy, setLimitBusy] = useState(false);

  // Contribution entry form state
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);
  const [editingEntryVersion, setEditingEntryVersion] = useState(1);
  const [entryAccountId, setEntryAccountId] = useState<number>(eligibleAccounts[0]?.id ?? 0);
  const [entryDate, setEntryDate] = useState(today || `${taxYear}-01-01`);
  const [entryTaxYear, setEntryTaxYear] = useState(String(taxYear));
  const [entryAmount, setEntryAmount] = useState("");
  const [entrySource, setEntrySource] = useState<string>("employee");
  const [entryNotes, setEntryNotes] = useState("");
  const [entryBusy, setEntryBusy] = useState(false);

  useEffect(() => {
    if (eligiblePeople.length > 0 && !eligiblePeople.some((p) => p.id === limitPersonId)) {
      setLimitPersonId(eligiblePeople[0]!.id);
    }
  }, [eligiblePeople, limitPersonId]);

  useEffect(() => {
    if (subtypes.length > 0 && !subtypes.some((s) => s.id === limitSubtypeId)) {
      setLimitSubtypeId(subtypes[0]!.id);
    }
  }, [subtypes, limitSubtypeId]);

  useEffect(() => {
    if (eligibleAccounts.length > 0 && !eligibleAccounts.some((a) => a.id === entryAccountId)) {
      setEntryAccountId(eligibleAccounts[0]!.id);
    }
  }, [eligibleAccounts, entryAccountId]);

  useEffect(() => {
    if (editingEntryId === null) {
      setEntryTaxYear(String(taxYear));
    }
  }, [taxYear, editingEntryId]);

  const handleError = (err: unknown) => {
    const ipcErr = normalizeIpcError(err);
    if (ipcErr.code === "locked") {
      onLockedError();
      return;
    }
    setBanner({ kind: "error", text: formatError(ipcErr.code) });
  };

  const localizeSource = (source: string): string => {
    const found = CONTRIBUTION_SOURCES.find((s) => s.code === source);
    return found ? t(found.labelKey) : source;
  };

  const handleSeedStarterLimits = async () => {
    setSeedBusy(true);
    setBanner(null);
    try {
      const res = await client.seedStarterContributionLimits(taxYear);
      await onDataUpdated();
      setBanner({
        kind: "success",
        text:
          res.inserted_count > 0
            ? t("ctr-seed-done", { count: res.inserted_count, year: res.tax_year })
            : t("ctr-seed-none", { year: res.tax_year }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setSeedBusy(false);
    }
  };

  const handleDismissStarterNotice = async () => {
    setSeedBusy(true);
    setBanner(null);
    try {
      await client.acknowledgeContributionStarterNotice(taxYear);
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setSeedBusy(false);
    }
  };

  const handleSaveLimit = async (e: FormEvent) => {
    e.preventDefault();
    if (!limitPersonId || !limitSubtypeId) return;
    const sanitized = trySanitizeMoneyInput(limitAmount, locale);
    if (!sanitized.ok || !sanitized.value) {
      setBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }
    const parsed = parseSanitizedDecimalToMinor(sanitized.value, reportingScale);
    if (!parsed.ok) {
      setBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }
    setLimitBusy(true);
    setBanner(null);
    try {
      const amountMinor = parsed.minorUnits;
      const saved = await client.upsertContributionLimit({
        person_id: limitPersonId,
        subtype_id: limitSubtypeId,
        tax_year: taxYear,
        limit_amount_minor: amountMinor,
        note: limitNote.trim() || null,
      });
      setLimitAmount("");
      setLimitNote("");
      await onDataUpdated();
      setBanner({
        kind: "success",
        text: t("ctr-limit-saved", {
          year: saved.tax_year,
          person: saved.person_name,
          subtype: saved.subtype_label,
        }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setLimitBusy(false);
    }
  };

  const startEditLimit = (lim: ContributionLimitDto) => {
    setLimitPersonId(lim.person_id);
    setLimitSubtypeId(lim.subtype_id);
    setLimitAmount(minorUnitsToEditableString(lim.limit_amount_minor, reportingScale));
    setLimitNote(lim.note ?? "");
  };

  const handleDeleteLimit = async (id: number) => {
    setLimitBusy(true);
    setBanner(null);
    try {
      await client.deleteContributionLimit(id);
      await onDataUpdated();
      setBanner({ kind: "success", text: t("ctr-limit-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setLimitBusy(false);
    }
  };

  const resetEntryForm = () => {
    setEditingEntryId(null);
    setEditingEntryVersion(1);
    setEntryAccountId(eligibleAccounts[0]?.id ?? 0);
    setEntryDate(today || `${taxYear}-01-01`);
    setEntryTaxYear(String(taxYear));
    setEntryAmount("");
    setEntrySource("employee");
    setEntryNotes("");
  };

  const startEditEntry = (entry: ContributionEntryDto) => {
    setEditingEntryId(entry.id);
    setEditingEntryVersion(entry.version);
    setEntryAccountId(entry.account_id);
    setEntryDate(entry.contributed_on);
    setEntryTaxYear(String(entry.tax_year));
    setEntryAmount(minorUnitsToEditableString(entry.amount_minor, reportingScale));
    setEntrySource(entry.source);
    setEntryNotes(entry.notes ?? "");
  };

  const handleSubmitEntry = async (e: FormEvent) => {
    e.preventDefault();
    if (!entryAccountId || !entryDate.trim()) return;
    const sanitized = trySanitizeMoneyInput(entryAmount, locale);
    if (!sanitized.ok || !sanitized.value) {
      setBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }
    const parsedMoney = parseSanitizedDecimalToMinor(sanitized.value, reportingScale);
    if (!parsedMoney.ok) {
      setBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }
    const parsedYear = Number(entryTaxYear.trim());
    if (!Number.isInteger(parsedYear) || parsedYear < 1970 || parsedYear > 2200) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setEntryBusy(true);
    setBanner(null);
    try {
      const amountMinor = parsedMoney.minorUnits;
      if (editingEntryId !== null) {
        const updated = await client.updateContributionEntry({
          id: editingEntryId,
          expected_version: editingEntryVersion,
          account_id: entryAccountId,
          contributed_on: entryDate.trim(),
          tax_year: parsedYear,
          amount_minor: amountMinor,
          source: entrySource,
          notes: entryNotes.trim() || null,
        });
        resetEntryForm();
        await onDataUpdated();
        setBanner({
          kind: updated.over_limit ? "warning" : "success",
          text: t("ctr-entry-updated", { name: updated.account_name }),
        });
      } else {
        const created = await client.addContributionEntry({
          account_id: entryAccountId,
          contributed_on: entryDate.trim(),
          tax_year: parsedYear,
          amount_minor: amountMinor,
          source: entrySource,
          notes: entryNotes.trim() || null,
        });
        resetEntryForm();
        await onDataUpdated();
        setBanner({
          kind: created.over_limit ? "warning" : "success",
          text: t("ctr-entry-created", { name: created.account_name }),
        });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setEntryBusy(false);
    }
  };

  const handleDeleteEntry = async (id: number) => {
    setEntryBusy(true);
    setBanner(null);
    try {
      await client.deleteContributionEntry(id);
      if (editingEntryId === id) resetEntryForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("ctr-entry-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setEntryBusy(false);
    }
  };

  return (
    <section className="screen-shell" data-testid="contributions-screen">
      <div className="screen-header">
        <div>
          <h2 className="screen-title">{t("ctr-title")}</h2>
          <p className="screen-subtitle">{t("ctr-subtitle")}</p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-sm"
            onClick={() => onChangeTaxYear(taxYear - 1)}
            data-testid="ctr-prev-year"
          >
            {t("ctr-prev-year")}
          </button>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <span className="field-hint">{t("ctr-tax-year")}</span>
            <input
              type="number"
              aria-label={t("ctr-tax-year")}
              style={{ width: "86px" }}
              value={taxYear}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isInteger(next) && next >= 1970 && next <= 2200) {
                  onChangeTaxYear(next);
                }
              }}
            />
          </label>
          <button
            type="button"
            className="btn-sm"
            onClick={() => onChangeTaxYear(taxYear + 1)}
            data-testid="ctr-next-year"
          >
            {t("ctr-next-year")}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={seedBusy}
            onClick={() => void handleSeedStarterLimits()}
            data-testid="ctr-seed-starter-btn"
          >
            {t("ctr-seed-starter")}
          </button>
        </div>
      </div>

      {overview.starter_notice_visible && (
        <div
          className="banner banner--warning"
          role="alert"
          data-testid="ctr-starter-notice"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <strong>{t("ctr-starter-notice-title")}</strong>
            <span>{t("ctr-starter-notice-body")}</span>
          </div>
          <button
            type="button"
            className="btn-sm"
            disabled={seedBusy}
            onClick={() => void handleDismissStarterNotice()}
            data-testid="ctr-starter-notice-dismiss"
          >
            {t("ctr-starter-notice-dismiss")}
          </button>
        </div>
      )}

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="ctr-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div className="tab-row" role="tablist" aria-label={t("ctr-title")}>
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={tab === "rooms"}
          onClick={() => setTab("rooms")}
        >
          {t("ctr-tab-rooms")} ({overview.rooms.length})
        </button>
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={tab === "limits"}
          onClick={() => setTab("limits")}
        >
          {t("ctr-tab-limits")} ({overview.limits.length})
        </button>
        <button
          type="button"
          role="tab"
          className="tab-btn"
          aria-selected={tab === "entries"}
          onClick={() => setTab("entries")}
        >
          {t("ctr-tab-entries")} ({overview.entries.length})
        </button>
      </div>

      <div className="nw-scroll">
        {tab === "rooms" && (
          <>
            {overview.rooms.length === 0 ? (
              <div className="empty-state">{t("ctr-rooms-empty")}</div>
            ) : (
              overview.rooms.map((room) => {
                const roomKey = `${room.person_id}-${room.subtype_id}`;
                return (
                  <article
                    key={roomKey}
                    className="inv-card"
                    data-testid={`ctr-room-${roomKey}`}
                  >
                    <div className="inv-card-header">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <strong>{room.person_name}</strong>
                        <span className="tag-badge">{room.subtype_label}</span>
                        <span className="tag-badge">{localizeKind(room.account_kind, t)}</span>
                        {room.limit_seeded && (
                          <span className="tag-badge">{t("ctr-badge-seeded")}</span>
                        )}
                        {room.percent_used_bps != null && (
                          <span className="tag-badge mono-num" data-testid={`ctr-room-pct-${roomKey}`}>
                            {t("ctr-room-percent-used", {
                              percent: formatBpsPercent(room.percent_used_bps),
                            })}
                          </span>
                        )}
                        {room.over_limit ? (
                          <span
                            className="status-badge status-badge--stale"
                            data-testid={`ctr-room-warn-${roomKey}`}
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                              <polygon points="5,1 9,9 1,9" fill="currentColor" />
                            </svg>
                            <span>{t("ctr-warn-over-limit")}</span>
                          </span>
                        ) : room.at_100_percent ? (
                          <span
                            className="status-badge status-badge--aging"
                            data-testid={`ctr-room-warn-${roomKey}`}
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                              <rect x="1.5" y="1.5" width="7" height="7" fill="currentColor" />
                            </svg>
                            <span>{t("ctr-warn-at-100")}</span>
                          </span>
                        ) : room.at_90_percent ? (
                          <span
                            className="status-badge status-badge--aging"
                            data-testid={`ctr-room-warn-${roomKey}`}
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                              <polygon points="5,1 9,5 5,9 1,5" fill="currentColor" />
                            </svg>
                            <span>{t("ctr-warn-at-90")}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("ctr-room-employee-used")}</div>
                        <div className="mono-num" style={{ fontWeight: 700 }} data-testid={`ctr-room-emp-${roomKey}`}>
                          {formatMoney(room.employee_used_minor, reportingCurrency, reportingScale)}
                        </div>
                      </div>
                      <div>
                        <div className="metric-label">{t("ctr-room-limit")}</div>
                        <div className="mono-num" data-testid={`ctr-room-limit-${roomKey}`}>
                          {room.limit_amount_minor != null
                            ? formatMoney(room.limit_amount_minor, reportingCurrency, reportingScale)
                            : t("ctr-room-limit-none")}
                        </div>
                      </div>
                      <div>
                        <div className="metric-label">{t("ctr-room-remaining")}</div>
                        <div className="mono-num" style={{ fontWeight: 700 }} data-testid={`ctr-room-rem-${roomKey}`}>
                          {room.remaining_room_minor != null
                            ? formatMoney(room.remaining_room_minor, reportingCurrency, reportingScale)
                            : t("ctr-room-limit-none")}
                        </div>
                      </div>
                      <div>
                        <div className="metric-label">{t("ctr-room-employer-total")}</div>
                        <div className="mono-num" data-testid={`ctr-room-er-${roomKey}`}>
                          {formatMoney(room.employer_total_minor, reportingCurrency, reportingScale)}
                        </div>
                      </div>
                      <div>
                        <div className="metric-label">{t("ctr-room-rollover-total")}</div>
                        <div className="mono-num" data-testid={`ctr-room-ro-${roomKey}`}>
                          {formatMoney(room.rollover_total_minor, reportingCurrency, reportingScale)}
                        </div>
                      </div>
                    </div>

                    {room.limit_note && <div className="field-hint">{room.limit_note}</div>}

                    {room.accounts.length > 0 && (
                      <div className="inv-detail-editor" data-testid={`ctr-room-accounts-${roomKey}`}>
                        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "6px" }}>
                          <strong>{t("ctr-room-accounts-heading")}</strong>
                          {room.accounts.map((acc) => (
                            <div
                              key={acc.account_id}
                              className="quote-row"
                              data-testid={`ctr-room-acc-${acc.account_id}`}
                            >
                              <strong>{acc.account_name}</strong>
                              <span className="mono-num field-hint">
                                {t("ctr-room-account-ytd", {
                                  employee: formatMoney(
                                    acc.ytd_employee_minor,
                                    reportingCurrency,
                                    reportingScale,
                                  ),
                                  employer: formatMoney(
                                    acc.ytd_employer_minor,
                                    reportingCurrency,
                                    reportingScale,
                                  ),
                                  rollover: formatMoney(
                                    acc.ytd_rollover_minor,
                                    reportingCurrency,
                                    reportingScale,
                                  ),
                                })}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </>
        )}

        {tab === "limits" && (
          <>
            <form
              className="nw-chart-card"
              onSubmit={(e) => void handleSaveLimit(e)}
              data-testid="ctr-limit-form"
            >
              <strong>{t("ctr-limit-add-title")}</strong>
              <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                <div className="field-group">
                  <label htmlFor="ctr-lim-person">{t("ctr-limit-person")}</label>
                  <select
                    id="ctr-lim-person"
                    value={limitPersonId}
                    onChange={(e) => setLimitPersonId(Number(e.target.value))}
                  >
                    {eligiblePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-lim-subtype">{t("ctr-limit-subtype")}</label>
                  <select
                    id="ctr-lim-subtype"
                    value={limitSubtypeId}
                    onChange={(e) => setLimitSubtypeId(Number(e.target.value))}
                  >
                    {subtypes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({localizeKind(s.account_kind, t)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-lim-amount">{t("ctr-limit-amount")}</label>
                  <input
                    id="ctr-lim-amount"
                    type="text"
                    required
                    value={limitAmount}
                    onChange={(e) => setLimitAmount(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-lim-note">{t("ctr-limit-note")}</label>
                  <input
                    id="ctr-lim-note"
                    type="text"
                    value={limitNote}
                    onChange={(e) => setLimitNote(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={limitBusy}>
                  {t("ctr-limit-save")}
                </button>
              </div>
            </form>

            {overview.limits.length === 0 ? (
              <div className="empty-state">{t("ctr-limits-empty", { year: taxYear })}</div>
            ) : (
              overview.limits.map((lim) => (
                <article
                  key={lim.id}
                  className="inv-card"
                  data-testid={`ctr-limit-row-${lim.id}`}
                >
                  <div className="inv-card-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <strong>{lim.person_name}</strong>
                      <span className="tag-badge">{lim.subtype_label}</span>
                      <span className="tag-badge">{localizeKind(lim.account_kind, t)}</span>
                      <span className="mono-num" style={{ fontWeight: 700 }}>
                        {formatMoney(lim.limit_amount_minor, reportingCurrency, reportingScale)}
                      </span>
                      {lim.seeded && <span className="tag-badge">{t("ctr-badge-seeded")}</span>}
                    </div>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditLimit(lim)}
                      >
                        {t("lp-prop-edit-btn")}
                      </button>
                      <button
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={limitBusy}
                        onClick={() => void handleDeleteLimit(lim.id)}
                      >
                        {t("nw-action-delete")}
                      </button>
                    </div>
                  </div>
                  {lim.note && <div className="field-hint">{lim.note}</div>}
                </article>
              ))
            )}
          </>
        )}

        {tab === "entries" && (
          <>
            <form
              className="nw-chart-card"
              onSubmit={(e) => void handleSubmitEntry(e)}
              data-testid="ctr-entry-form"
            >
              <strong>
                {editingEntryId !== null ? t("ctr-entry-edit-title") : t("ctr-entry-add-title")}
              </strong>
              <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                <div className="field-group">
                  <label htmlFor="ctr-ent-acct">{t("ctr-entry-account")}</label>
                  <select
                    id="ctr-ent-acct"
                    value={entryAccountId}
                    onChange={(e) => setEntryAccountId(Number(e.target.value))}
                  >
                    {eligibleAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({localizeKind(a.kind, t)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-date">{t("ctr-entry-date")}</label>
                  <input
                    id="ctr-ent-date"
                    type="text"
                    required
                    placeholder="YYYY-MM-DD"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-year">{t("ctr-entry-tax-year")}</label>
                  <input
                    id="ctr-ent-year"
                    type="number"
                    required
                    value={entryTaxYear}
                    onChange={(e) => setEntryTaxYear(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-amount">{t("ctr-entry-amount")}</label>
                  <input
                    id="ctr-ent-amount"
                    type="text"
                    required
                    value={entryAmount}
                    onChange={(e) => setEntryAmount(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-source">{t("ctr-entry-source")}</label>
                  <select
                    id="ctr-ent-source"
                    value={entrySource}
                    onChange={(e) => setEntrySource(e.target.value)}
                  >
                    {CONTRIBUTION_SOURCES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {t(s.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-notes">{t("col-notes")}</label>
                  <input
                    id="ctr-ent-notes"
                    type="text"
                    value={entryNotes}
                    onChange={(e) => setEntryNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={entryBusy}>
                  {t("dialog-save")}
                </button>
                {editingEntryId !== null && (
                  <button type="button" onClick={resetEntryForm}>
                    {t("dialog-cancel")}
                  </button>
                )}
              </div>
            </form>

            {overview.entries.length === 0 ? (
              <div className="empty-state">{t("ctr-entries-empty", { year: taxYear })}</div>
            ) : (
              overview.entries.map((entry) => (
                <article
                  key={entry.id}
                  className="inv-card"
                  data-testid={`ctr-entry-row-${entry.id}`}
                >
                  <div className="inv-card-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <strong>{entry.account_name}</strong>
                      {entry.subtype_label && (
                        <span className="tag-badge">{entry.subtype_label}</span>
                      )}
                      <span className="tag-badge">{localizeSource(entry.source)}</span>
                      <span className="mono-num" style={{ fontWeight: 700 }}>
                        {formatMoney(entry.amount_minor, reportingCurrency, reportingScale)}
                      </span>
                      <span className="field-hint mono-num">{formatDate(entry.contributed_on)}</span>
                      {entry.primary_owner_name && (
                        <span className="field-hint">{entry.primary_owner_name}</span>
                      )}
                      {entry.over_limit && (
                        <span
                          className="status-badge status-badge--stale"
                          data-testid={`ctr-entry-over-limit-${entry.id}`}
                        >
                          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                            <polygon points="5,1 9,9 1,9" fill="currentColor" />
                          </svg>
                          <span>{t("ctr-entry-over-limit-badge")}</span>
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditEntry(entry)}
                      >
                        {t("lp-prop-edit-btn")}
                      </button>
                      <button
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={entryBusy}
                        onClick={() => void handleDeleteEntry(entry.id)}
                      >
                        {t("nw-action-delete")}
                      </button>
                    </div>
                  </div>
                  {entry.notes && <div className="field-hint">{entry.notes}</div>}
                </article>
              ))
            )}
          </>
        )}
      </div>
    </section>
  );
}
