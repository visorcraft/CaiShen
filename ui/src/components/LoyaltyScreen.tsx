import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { formatInteger } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  LoyaltyProgramKind,
  PersonDto,
} from "@/ipc/types";
import { StalenessBadge } from "./StalenessBadge";

const PROGRAM_KINDS: readonly {
  readonly code: LoyaltyProgramKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "card_program", labelKey: "loy-kind-card-program" },
  { code: "airline", labelKey: "loy-kind-airline" },
  { code: "hotel", labelKey: "loy-kind-hotel" },
  { code: "other", labelKey: "loy-kind-other" },
];

const MANUAL_ACTIVITY_KINDS: readonly {
  readonly code: "earn" | "redeem" | "expire" | "adjust";
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "earn", labelKey: "loy-act-earn" },
  { code: "redeem", labelKey: "loy-act-redeem" },
  { code: "expire", labelKey: "loy-act-expire" },
  { code: "adjust", labelKey: "loy-act-adjust" },
];

function parseIntegerPoints(raw: string): string | null {
  const cleaned = raw.trim().replace(/[,\s_]/g, "");
  if (!cleaned) return null;
  if (!/^[+-]?\d+$/.test(cleaned)) return "INVALID";
  return BigInt(cleaned).toString();
}

function formatPoints(value: string | null | undefined, locale: string): string {
  return formatInteger(locale, value);
}

function buildLoyaltyBalanceDrafts(
  programs: readonly LoyaltyProgramDto[],
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const p of programs) {
    next[p.id] = prev && p.id in prev ? (prev[p.id] ?? "") : (p.balance ?? "");
  }
  return next;
}

export interface LoyaltyScreenProps {
  client: CaiShenClient;
  programs: LoyaltyProgramDto[];
  activities: LoyaltyActivityDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  today: string;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export function LoyaltyScreen({
  client,
  programs,
  activities,
  people,
  accounts,
  today,
  onDataUpdated,
  onLockedError,
}: LoyaltyScreenProps) {
  const { locale, t, formatDate, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const openCards = useMemo(
    () =>
      accounts.filter(
        (a) => !a.closed_on && (a.kind === "credit_card" || a.kind === "debit_card"),
      ),
    [accounts],
  );

  const [tab, setTab] = useState<"programs" | "transfer" | "activity">("programs");
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );

  // Inline balance drafts per program
  const [balanceDrafts, setBalanceDrafts] = useState<Record<number, string>>(() =>
    buildLoyaltyBalanceDrafts(programs),
  );
  const [busyProgramId, setBusyProgramId] = useState<number | null>(null);
  const prevProgramsRef = useRef(programs);

  // Create / edit program form
  const [editingProgId, setEditingProgId] = useState<number | null>(null);
  const [editingProgVersion, setEditingProgVersion] = useState(1);
  const [progName, setProgName] = useState("");
  const [progKind, setProgKind] = useState<string>("card_program");
  const [progUnit, setProgUnit] = useState(() => t("loy-unit-default"));
  const [progPrimaryOwnerId, setProgPrimaryOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [progAdditionalOwners, setProgAdditionalOwners] = useState<number[]>([]);
  const [progLinkedCardIds, setProgLinkedCardIds] = useState<number[]>([]);
  const [progExpPolicy, setProgExpPolicy] = useState("");
  const [progNextExpOn, setProgNextExpOn] = useState("");
  const [progNextExpAmt, setProgNextExpAmt] = useState("");
  const [progLoginUrl, setProgLoginUrl] = useState("");
  const [progLoginUser, setProgLoginUser] = useState("");
  const [progNotes, setProgNotes] = useState("");
  const [progBusy, setProgBusy] = useState(false);

  // Transfer form
  const [fromProgId, setFromProgId] = useState<number>(programs[0]?.id ?? 0);
  const [toProgId, setToProgId] = useState<number>(programs[1]?.id ?? 0);
  const [transferDate, setTransferDate] = useState(today || "");
  const [fromPoints, setFromPoints] = useState("");
  const [toPoints, setToPoints] = useState("");
  const [toPointsManual, setToPointsManual] = useState(false);
  const [transferNotes, setTransferNotes] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);

  // Single-program activity form
  const [actProgId, setActProgId] = useState<number>(programs[0]?.id ?? 0);
  const [actDate, setActDate] = useState(today || "");
  const [actKind, setActKind] = useState<"earn" | "redeem" | "expire" | "adjust">("earn");
  const [actDelta, setActDelta] = useState("");
  const [actNotes, setActNotes] = useState("");
  const [actBusy, setActBusy] = useState(false);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === progPrimaryOwnerId)) {
      setProgPrimaryOwnerId(activePeople[0]!.id);
    }
  }, [activePeople, progPrimaryOwnerId]);

  useEffect(() => {
    if (prevProgramsRef.current === programs) {
      return;
    }
    prevProgramsRef.current = programs;
    setBalanceDrafts((prev) => buildLoyaltyBalanceDrafts(programs, prev));
  }, [programs]);

  useEffect(() => {
    if (programs.length > 0) {
      const validFrom = programs.some((p) => p.id === fromProgId) ? fromProgId : programs[0]!.id;
      if (validFrom !== fromProgId) setFromProgId(validFrom);
      const other = programs.find((p) => p.id !== validFrom);
      if (!programs.some((p) => p.id === toProgId && p.id !== validFrom)) {
        setToProgId(other?.id ?? 0);
      }
      if (!programs.some((p) => p.id === actProgId)) {
        setActProgId(programs[0]!.id);
      }
    }
  }, [programs, fromProgId, toProgId, actProgId]);

  const handleError = (err: unknown) => {
    const ipcErr = normalizeIpcError(err);
    if (ipcErr.code === "locked") {
      onLockedError();
      return;
    }
    setBanner({ kind: "error", text: formatError(ipcErr.code) });
  };

  const localizeProgramKind = (kind: string): string => {
    const found = PROGRAM_KINDS.find((k) => k.code === kind);
    return found ? t(found.labelKey) : kind;
  };

  const localizeActivityKind = (kind: string): string => {
    switch (kind) {
      case "earn":
        return t("loy-act-earn");
      case "redeem":
        return t("loy-act-redeem");
      case "transfer_in":
        return t("loy-act-transfer-in");
      case "transfer_out":
        return t("loy-act-transfer-out");
      case "expire":
        return t("loy-act-expire");
      case "adjust":
        return t("loy-act-adjust");
      default:
        return kind;
    }
  };

  const resetProgForm = () => {
    setEditingProgId(null);
    setEditingProgVersion(1);
    setProgName("");
    setProgKind("card_program");
    setProgUnit(t("loy-unit-default"));
    setProgPrimaryOwnerId(activePeople[0]?.id ?? 0);
    setProgAdditionalOwners([]);
    setProgLinkedCardIds([]);
    setProgExpPolicy("");
    setProgNextExpOn("");
    setProgNextExpAmt("");
    setProgLoginUrl("");
    setProgLoginUser("");
    setProgNotes("");
  };

  const startEditProg = (p: LoyaltyProgramDto) => {
    setEditingProgId(p.id);
    setEditingProgVersion(p.version);
    setProgName(p.name);
    setProgKind(p.kind);
    setProgUnit(p.unit);
    setProgPrimaryOwnerId(p.owner_ids[0] ?? activePeople[0]?.id ?? 0);
    setProgAdditionalOwners(p.owner_ids.slice(1));
    setProgLinkedCardIds(p.linked_accounts.map((a) => a.account_id));
    setProgExpPolicy(p.expiration_policy ?? "");
    setProgNextExpOn(p.next_expiration_on ?? "");
    setProgNextExpAmt(p.next_expiration_amount ?? "");
    setProgLoginUrl(p.login_url ?? "");
    setProgLoginUser(p.login_username ?? "");
    setProgNotes(p.notes ?? "");
  };

  const handleSubmitProg = async (e: FormEvent) => {
    e.preventDefault();
    if (!progName.trim() || !progUnit.trim() || !progPrimaryOwnerId) return;
    const expAmt = parseIntegerPoints(progNextExpAmt);
    if (expAmt === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setProgBusy(true);
    setBanner(null);
    try {
      const payload = {
        name: progName.trim(),
        kind: progKind,
        unit: progUnit.trim(),
        primary_owner_id: progPrimaryOwnerId,
        additional_owner_ids: progAdditionalOwners.filter((id) => id !== progPrimaryOwnerId),
        linked_account_ids: progLinkedCardIds,
        expiration_policy: progExpPolicy.trim() || null,
        next_expiration_on: progNextExpOn.trim() || null,
        next_expiration_amount: expAmt,
        login_url: progLoginUrl.trim() || null,
        login_username: progLoginUser.trim() || null,
        notes: progNotes.trim() || null,
      };
      if (editingProgId !== null) {
        const updated = await client.updateLoyaltyProgram({
          id: editingProgId,
          expected_version: editingProgVersion,
          ...payload,
        });
        resetProgForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("loy-prog-updated", { name: updated.name }) });
      } else {
        const created = await client.createLoyaltyProgram(payload);
        resetProgForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("loy-prog-created", { name: created.name }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setProgBusy(false);
    }
  };

  const handleDeleteProg = async (id: number) => {
    setProgBusy(true);
    setBanner(null);
    try {
      await client.deleteLoyaltyProgram(id);
      if (editingProgId === id) resetProgForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("loy-prog-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setProgBusy(false);
    }
  };

  const handleSaveBalance = async (prog: LoyaltyProgramDto, clear = false) => {
    const raw = clear ? "" : (balanceDrafts[prog.id] ?? "");
    const parsed = clear ? null : parseIntegerPoints(raw);
    if (parsed === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBusyProgramId(prog.id);
    setBanner(null);
    try {
      const updated = await client.saveLoyaltyBalance({
        program_id: prog.id,
        expected_version: prog.version,
        balance: parsed,
        as_of: today || null,
      });
      setBalanceDrafts((prev) => ({ ...prev, [prog.id]: updated.balance ?? "" }));
      await onDataUpdated();
      setBanner({ kind: "success", text: t("loy-prog-balance-saved", { name: prog.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setBusyProgramId(null);
    }
  };

  const handleTransfer = async (e: FormEvent) => {
    e.preventDefault();
    const fromProg = programs.find((p) => p.id === fromProgId);
    const toProg = programs.find((p) => p.id === toProgId);
    if (!fromProg || !toProg || fromProg.id === toProg.id) return;
    const fp = parseIntegerPoints(fromPoints);
    const tp = parseIntegerPoints(toPoints);
    if (!fp || fp === "INVALID" || !tp || tp === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setTransferBusy(true);
    setBanner(null);
    try {
      const res = await client.transferLoyaltyPoints({
        from_program_id: fromProg.id,
        to_program_id: toProg.id,
        activity_on: transferDate.trim() || today,
        from_points: fp,
        to_points: tp,
        expected_from_version: fromProg.version,
        expected_to_version: toProg.version,
        notes: transferNotes.trim() || null,
      });
      setBalanceDrafts((prev) => ({
        ...prev,
        [res.from_program.id]: res.from_program.balance ?? "",
        [res.to_program.id]: res.to_program.balance ?? "",
      }));
      setFromPoints("");
      setToPoints("");
      setToPointsManual(false);
      setTransferNotes("");
      await onDataUpdated();
      setBanner({
        kind: "success",
        text: t("loy-transfer-saved", { from: fromProg.name, to: toProg.name }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setTransferBusy(false);
    }
  };

  const handleRecordActivity = async (e: FormEvent) => {
    e.preventDefault();
    const prog = programs.find((p) => p.id === actProgId);
    if (!prog) return;
    const parsed = parseIntegerPoints(actDelta);
    if (!parsed || parsed === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    let delta = BigInt(parsed);
    if ((actKind === "redeem" || actKind === "expire") && delta > 0n) {
      delta = -delta;
    }
    setActBusy(true);
    setBanner(null);
    try {
      const updated = await client.recordLoyaltyActivity({
        program_id: prog.id,
        expected_version: prog.version,
        activity_on: actDate.trim() || today,
        kind: actKind,
        delta_points: delta.toString(),
        notes: actNotes.trim() || null,
      });
      setBalanceDrafts((prev) => ({
        ...prev,
        [updated.id]: updated.balance ?? "",
      }));
      setActDelta("");
      setActNotes("");
      await onDataUpdated();
      setBanner({ kind: "success", text: t("loy-activity-saved", { name: prog.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setActBusy(false);
    }
  };

  const handleOpenExternalUrl = async (url: string) => {
    try {
      await client.openLoginUrl(url);
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <section className="screen-shell" data-testid="loyalty-screen">
      <div className="screen-header">
        <div>
          <h2 className="screen-title">{t("loy-title")}</h2>
          <p className="screen-subtitle">{t("loy-subtitle")}</p>
        </div>
        <div className="tab-row" role="tablist" aria-label={t("loy-title")}>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "programs"}
            onClick={() => setTab("programs")}
          >
            {t("loy-tab-programs")} ({programs.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "transfer"}
            onClick={() => setTab("transfer")}
          >
            {t("loy-tab-transfer")}
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "activity"}
            onClick={() => setTab("activity")}
          >
            {t("loy-tab-activity")} ({activities.length})
          </button>
        </div>
      </div>

      <div className="field-hint" data-testid="loy-nw-note">
        {t("loy-nw-excluded-note")}
      </div>

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="loy-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div className="nw-scroll">
        {tab === "programs" && (
          <>
            <form
              className="nw-chart-card"
              onSubmit={(e) => void handleSubmitProg(e)}
              data-testid="loy-program-form"
            >
              <strong>
                {editingProgId !== null ? t("loy-prog-edit-title") : t("loy-prog-add-title")}
              </strong>
              <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                <div className="field-group">
                  <label htmlFor="loy-name">{t("loy-prog-name")}</label>
                  <input
                    id="loy-name"
                    type="text"
                    required
                    value={progName}
                    onChange={(e) => setProgName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-kind">{t("loy-prog-kind")}</label>
                  <select
                    id="loy-kind"
                    value={progKind}
                    onChange={(e) => setProgKind(e.target.value)}
                  >
                    {PROGRAM_KINDS.map((k) => (
                      <option key={k.code} value={k.code}>
                        {t(k.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="loy-unit">{t("loy-prog-unit")}</label>
                  <input
                    id="loy-unit"
                    type="text"
                    required
                    value={progUnit}
                    onChange={(e) => setProgUnit(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-owner">{t("loy-prog-primary-owner")}</label>
                  <select
                    id="loy-owner"
                    value={progPrimaryOwnerId}
                    onChange={(e) => setProgPrimaryOwnerId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                {activePeople.length > 1 && (
                  <div className="field-group">
                    <span>{t("loy-prog-additional-owners")}</span>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {activePeople
                        .filter((p) => p.id !== progPrimaryOwnerId)
                        .map((p) => (
                          <label key={p.id} className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={progAdditionalOwners.includes(p.id)}
                              onChange={(e) =>
                                setProgAdditionalOwners((prev) =>
                                  e.target.checked
                                    ? [...new Set([...prev, p.id])]
                                    : prev.filter((id) => id !== p.id),
                                )
                              }
                            />
                            <span>{p.preferred_name}</span>
                          </label>
                        ))}
                    </div>
                  </div>
                )}
                {openCards.length > 0 && (
                  <div className="field-group">
                    <span>{t("loy-prog-linked-cards")}</span>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {openCards.map((c) => (
                        <label key={c.id} className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={progLinkedCardIds.includes(c.id)}
                            onChange={(e) =>
                              setProgLinkedCardIds((prev) =>
                                e.target.checked
                                  ? [...new Set([...prev, c.id])]
                                  : prev.filter((id) => id !== c.id),
                              )
                            }
                          />
                          <span>{c.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div className="field-group">
                  <label htmlFor="loy-exp-pol">{t("loy-prog-exp-policy")}</label>
                  <input
                    id="loy-exp-pol"
                    type="text"
                    value={progExpPolicy}
                    onChange={(e) => setProgExpPolicy(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-next-exp-on">{t("loy-prog-next-exp-on")}</label>
                  <input
                    id="loy-next-exp-on"
                    type="text"
                    placeholder="YYYY-MM-DD"
                    value={progNextExpOn}
                    onChange={(e) => setProgNextExpOn(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-next-exp-amt">{t("loy-prog-next-exp-amt")}</label>
                  <input
                    id="loy-next-exp-amt"
                    type="text"
                    value={progNextExpAmt}
                    onChange={(e) => setProgNextExpAmt(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-login-url">{t("dialog-account-login-url")}</label>
                  <input
                    id="loy-login-url"
                    type="url"
                    value={progLoginUrl}
                    onChange={(e) => setProgLoginUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-login-user">{t("dialog-account-login-username")}</label>
                  <input
                    id="loy-login-user"
                    type="text"
                    value={progLoginUser}
                    onChange={(e) => setProgLoginUser(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-notes">{t("col-notes")}</label>
                  <input
                    id="loy-notes"
                    type="text"
                    value={progNotes}
                    onChange={(e) => setProgNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={progBusy}>
                  {t("dialog-save")}
                </button>
                {editingProgId !== null && (
                  <button type="button" onClick={resetProgForm}>
                    {t("dialog-cancel")}
                  </button>
                )}
              </div>
            </form>

            {programs.length === 0 ? (
              <div className="empty-state">{t("loy-programs-empty")}</div>
            ) : (
              programs.map((prog) => {
                const accent = prog.is_joint
                  ? "var(--color-joint-accent)"
                  : (prog.owners[0]?.color ?? "var(--color-joint-accent)");
                const cardStyle = { "--row-owner-accent": accent } as CSSProperties;
                const busy = busyProgramId === prog.id;

                return (
                  <article
                    key={prog.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`loy-prog-row-${prog.id}`}
                  >
                    <div className="inv-card-header">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                        <strong>{prog.name}</strong>
                        <span className="tag-badge">{localizeProgramKind(prog.kind)}</span>
                        <span className="tag-badge">{prog.unit}</span>
                        {prog.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                        )}
                        <span className="field-hint">
                          {prog.owners.map((o) => o.preferred_name).join(", ")}
                        </span>
                        <StalenessBadge staleness={prog.staleness} />
                      </div>
                      <div style={{ display: "flex", gap: "6px" }}>
                        {prog.login_url && (
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleOpenExternalUrl(prog.login_url!)}
                          >
                            {t("register-open-login")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => startEditProg(prog)}
                        >
                          {t("lp-prop-edit-btn")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={progBusy}
                          onClick={() => void handleDeleteProg(prog.id)}
                        >
                          {t("nw-action-delete")}
                        </button>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("loy-prog-balance-label")}</div>
                        <div
                          className="mono-num"
                          style={{ fontWeight: 700 }}
                          data-testid={`loy-prog-balance-${prog.id}`}
                        >
                          {prog.balance != null
                            ? `${formatPoints(prog.balance, locale)} ${prog.unit}`
                            : t("loy-prog-balance-unknown")}
                        </div>
                      </div>
                      {prog.linked_accounts.length > 0 && (
                        <div>
                          <div className="metric-label">{t("loy-prog-linked-cards")}</div>
                          <div data-testid={`loy-prog-cards-${prog.id}`}>
                            {prog.linked_accounts.map((a) => a.account_name).join(", ")}
                          </div>
                        </div>
                      )}
                      {(prog.expiration_policy || prog.next_expiration_on) && (
                        <div>
                          <div className="metric-label">{t("loy-prog-exp-policy")}</div>
                          <div>
                            {prog.expiration_policy && <span>{prog.expiration_policy} </span>}
                            {prog.next_expiration_on && (
                              <span className="mono-num">
                                ({formatDate(prog.next_expiration_on)}
                                {prog.next_expiration_amount
                                  ? ` · ${formatPoints(prog.next_expiration_amount, locale)} ${prog.unit}`
                                  : ""}
                                )
                              </span>
                            )}
                          </div>
                          <div className="field-hint">{t("loy-prog-exp-no-agenda-note")}</div>
                        </div>
                      )}
                    </div>

                    <div className="inv-detail-editor">
                      <div className="field-group">
                        <label htmlFor={`loy-bal-in-${prog.id}`}>
                          {t("loy-prog-balance-label")} ({prog.unit})
                        </label>
                        <input
                          id={`loy-bal-in-${prog.id}`}
                          type="text"
                          value={balanceDrafts[prog.id] ?? ""}
                          onChange={(e) =>
                            setBalanceDrafts((prev) => ({ ...prev, [prog.id]: e.target.value }))
                          }
                        />
                      </div>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={() => void handleSaveBalance(prog, false)}
                      >
                        {t("loy-prog-balance-save")}
                      </button>
                      <button
                        type="button"
                        className="btn-subtle"
                        disabled={busy}
                        onClick={() => void handleSaveBalance(prog, true)}
                      >
                        {t("loy-prog-balance-clear")}
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </>
        )}

        {tab === "transfer" && (
          <div className="nw-chart-card" data-testid="loy-transfer-panel">
            <strong>{t("loy-transfer-title")}</strong>
            {programs.length < 2 ? (
              <span className="field-hint">{t("loy-transfer-need-two")}</span>
            ) : (
              <form
                className="inv-detail-editor"
                style={{ borderTop: "none", paddingTop: 0 }}
                onSubmit={(e) => void handleTransfer(e)}
                data-testid="loy-transfer-form"
              >
                <div className="field-group">
                  <label htmlFor="loy-tr-from">{t("loy-transfer-from")}</label>
                  <select
                    id="loy-tr-from"
                    value={fromProgId}
                    onChange={(e) => {
                      const nextFrom = Number(e.target.value);
                      setFromProgId(nextFrom);
                      if (toProgId === nextFrom) {
                        const fallback = programs.find((p) => p.id !== nextFrom);
                        setToProgId(fallback?.id ?? 0);
                      }
                    }}
                  >
                    {programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-to">{t("loy-transfer-to")}</label>
                  <select
                    id="loy-tr-to"
                    value={toProgId}
                    onChange={(e) => setToProgId(Number(e.target.value))}
                  >
                    {programs
                      .filter((p) => p.id !== fromProgId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.unit})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-date">{t("loy-transfer-date")}</label>
                  <input
                    id="loy-tr-date"
                    type="text"
                    required
                    placeholder="YYYY-MM-DD"
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-from-pts">{t("loy-transfer-from-points")}</label>
                  <input
                    id="loy-tr-from-pts"
                    type="text"
                    required
                    value={fromPoints}
                    onChange={(e) => {
                      setFromPoints(e.target.value);
                      if (!toPointsManual) {
                        setToPoints(e.target.value);
                      }
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-to-pts">{t("loy-transfer-to-points")}</label>
                  <input
                    id="loy-tr-to-pts"
                    type="text"
                    required
                    value={toPoints}
                    onChange={(e) => {
                      setToPointsManual(true);
                      setToPoints(e.target.value);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-notes">{t("col-notes")}</label>
                  <input
                    id="loy-tr-notes"
                    type="text"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={transferBusy}>
                  {t("loy-transfer-submit")}
                </button>
              </form>
            )}
          </div>
        )}

        {tab === "activity" && (
          <>
            {programs.length > 0 && (
              <form
                className="nw-chart-card"
                onSubmit={(e) => void handleRecordActivity(e)}
                data-testid="loy-activity-form"
              >
                <strong>{t("loy-activity-title")}</strong>
                <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                  <div className="field-group">
                    <label htmlFor="loy-act-prog">{t("loy-activity-program")}</label>
                    <select
                      id="loy-act-prog"
                      value={actProgId}
                      onChange={(e) => setActProgId(Number(e.target.value))}
                    >
                      {programs.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-date">{t("loy-activity-date")}</label>
                    <input
                      id="loy-act-date"
                      type="text"
                      required
                      placeholder="YYYY-MM-DD"
                      value={actDate}
                      onChange={(e) => setActDate(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-kind">{t("loy-activity-kind")}</label>
                    <select
                      id="loy-act-kind"
                      value={actKind}
                      onChange={(e) =>
                        setActKind(e.target.value as "earn" | "redeem" | "expire" | "adjust")
                      }
                    >
                      {MANUAL_ACTIVITY_KINDS.map((k) => (
                        <option key={k.code} value={k.code}>
                          {t(k.labelKey)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-delta">{t("loy-activity-delta")}</label>
                    <input
                      id="loy-act-delta"
                      type="text"
                      required
                      value={actDelta}
                      onChange={(e) => setActDelta(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-notes">{t("col-notes")}</label>
                    <input
                      id="loy-act-notes"
                      type="text"
                      value={actNotes}
                      onChange={(e) => setActNotes(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn-primary" disabled={actBusy}>
                    {t("loy-activity-submit")}
                  </button>
                </div>
              </form>
            )}

            {activities.length === 0 ? (
              <div className="empty-state">{t("loy-activity-empty")}</div>
            ) : (
              <div className="nw-snapshot-list" data-testid="loy-activity-list">
                {activities.map((a) => (
                  <div
                    key={a.id}
                    className="nw-snapshot-row"
                    data-testid={`loy-activity-row-${a.id}`}
                  >
                    <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                      <strong className="mono-num">{formatDate(a.activity_on)}</strong>
                      <strong>{a.program_name}</strong>
                      <span className="tag-badge">{localizeActivityKind(a.kind)}</span>
                      <span className="mono-num" style={{ fontWeight: 700 }}>
                        {formatPoints(a.delta_points, locale)}
                      </span>
                      {a.counterparty_program_name && (
                        <span className="field-hint">↔ {a.counterparty_program_name}</span>
                      )}
                      {a.notes && <span className="field-hint">{a.notes}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
