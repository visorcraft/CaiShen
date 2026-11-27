import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  CreditScoreDto,
  IdentityDocumentDto,
  PersonDto,
} from "@/ipc/types";

const SEEDED_DOC_TYPES: readonly {
  readonly code: string;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "driver_license", labelKey: "id-doc-type-driver-license" },
  { code: "passport", labelKey: "id-doc-type-passport" },
  { code: "passport_card", labelKey: "id-doc-type-passport-card" },
  { code: "global_entry", labelKey: "id-doc-type-global-entry" },
  { code: "other", labelKey: "id-doc-type-other" },
];

const SEEDED_BUREAUS = ["Experian", "Equifax", "TransUnion", "FICO"] as const;

export interface IdentityScoresScreenProps {
  client: CaiShenClient;
  documents: IdentityDocumentDto[];
  creditScores: CreditScoreDto[];
  latestCreditScores: CreditScoreDto[];
  people: PersonDto[];
  today: string;
  lockEpoch: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export function IdentityScoresScreen({
  client,
  documents,
  creditScores,
  latestCreditScores,
  people,
  today,
  lockEpoch,
  onDataUpdated,
  onLockedError,
}: IdentityScoresScreenProps) {
  const { t, formatDate, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  const revealBusyRef = useRef<Set<string>>(new Set());
  const copyBusyRef = useRef<Set<string>>(new Set());
  if (lockEpochRef.current !== lockEpoch) {
    lockEpochRef.current = lockEpoch;
    revealBusyRef.current.clear();
    copyBusyRef.current.clear();
  }
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [tab, setTab] = useState<"documents" | "scores">("documents");
  const [filterPersonId, setFilterPersonId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string | null>>({});

  // Identity document form state
  const [editingDocId, setEditingDocId] = useState<number | null>(null);
  const [editingDocVersion, setEditingDocVersion] = useState(1);
  const [docPersonId, setDocPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [docType, setDocType] = useState("driver_license");
  const [docRegion, setDocRegion] = useState("");
  const [docNameOnDoc, setDocNameOnDoc] = useState("");
  const [docNumber, setDocNumber] = useState("");
  const [docClearNumber, setDocClearNumber] = useState(false);
  const [docLast4, setDocLast4] = useState("");
  const [docLicenseClass, setDocLicenseClass] = useState("");
  const [docEndorsements, setDocEndorsements] = useState("");
  const [docRestrictions, setDocRestrictions] = useState("");
  const [docIssuedOn, setDocIssuedOn] = useState("");
  const [docExpiresOn, setDocExpiresOn] = useState("");
  const [docNotes, setDocNotes] = useState("");
  const [docBusy, setDocBusy] = useState(false);

  // Credit score form state
  const [editingScoreId, setEditingScoreId] = useState<number | null>(null);
  const [editingScoreVersion, setEditingScoreVersion] = useState(1);
  const [scorePersonId, setScorePersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [scoreBureau, setScoreBureau] = useState("Experian");
  const [scoreValue, setScoreValue] = useState("");
  const [scoreRecordedOn, setScoreRecordedOn] = useState(today || "");
  const [scoreNotes, setScoreNotes] = useState("");
  const [scoreBusy, setScoreBusy] = useState(false);

  // Wipe revealed document secrets immediately on lock
  useEffect(() => {
    setRevealedSecrets({});
  }, [lockEpoch]);

  useEffect(() => {
    if (activePeople.length > 0) {
      if (!activePeople.some((p) => p.id === docPersonId)) setDocPersonId(activePeople[0]!.id);
      if (!activePeople.some((p) => p.id === scorePersonId)) setScorePersonId(activePeople[0]!.id);
    }
  }, [activePeople, docPersonId, scorePersonId]);

  const handleError = (err: unknown) => {
    const ipcErr = normalizeIpcError(err);
    if (ipcErr.code === "locked") {
      onLockedError();
      return;
    }
    setBanner({ kind: "error", text: formatError(ipcErr.code) });
  };

  const localizeDocType = (raw: string): string => {
    const found = SEEDED_DOC_TYPES.find((d) => d.code === raw);
    return found ? t(found.labelKey) : raw;
  };

  const ownerColor = (personId: number): string =>
    peopleById.get(personId)?.color ?? "var(--color-joint-accent)";

  const visibleDocs =
    filterPersonId === null
      ? documents
      : documents.filter((d) => d.person_id === filterPersonId);
  const visibleLatestScores =
    filterPersonId === null
      ? latestCreditScores
      : latestCreditScores.filter((s) => s.person_id === filterPersonId);
  const visibleScoreHistory =
    filterPersonId === null
      ? creditScores
      : creditScores.filter((s) => s.person_id === filterPersonId);

  const resetDocForm = () => {
    setEditingDocId(null);
    setEditingDocVersion(1);
    setDocPersonId(activePeople[0]?.id ?? 0);
    setDocType("driver_license");
    setDocRegion("");
    setDocNameOnDoc("");
    setDocNumber("");
    setDocClearNumber(false);
    setDocLast4("");
    setDocLicenseClass("");
    setDocEndorsements("");
    setDocRestrictions("");
    setDocIssuedOn("");
    setDocExpiresOn("");
    setDocNotes("");
  };

  const startEditDoc = (doc: IdentityDocumentDto) => {
    setEditingDocId(doc.id);
    setEditingDocVersion(doc.version);
    setDocPersonId(doc.person_id);
    setDocType(doc.doc_type);
    setDocRegion(doc.issuing_region ?? "");
    setDocNameOnDoc(doc.name_on_document ?? "");
    setDocNumber("");
    setDocClearNumber(false);
    setDocLast4(doc.last4 ?? "");
    setDocLicenseClass(doc.license_class ?? "");
    setDocEndorsements(doc.endorsements ?? "");
    setDocRestrictions(doc.restrictions ?? "");
    setDocIssuedOn(doc.issued_on ?? "");
    setDocExpiresOn(doc.expires_on ?? "");
    setDocNotes(doc.notes ?? "");
  };

  const handleSubmitDoc = async (e: FormEvent) => {
    e.preventDefault();
    if (!docPersonId || !docType.trim()) return;
    setDocBusy(true);
    setBanner(null);
    try {
      const payload = {
        person_id: docPersonId,
        doc_type: docType.trim(),
        issuing_region: docRegion.trim() || null,
        document_number: docNumber.trim() || null,
        last4: docLast4.trim() || null,
        license_class: docLicenseClass.trim() || null,
        endorsements: docEndorsements.trim() || null,
        restrictions: docRestrictions.trim() || null,
        issued_on: docIssuedOn.trim() || null,
        expires_on: docExpiresOn.trim() || null,
        name_on_document: docNameOnDoc.trim() || null,
        notes: docNotes.trim() || null,
      };
      if (editingDocId !== null) {
        await client.updateIdentityDocument({
          id: editingDocId,
          expected_version: editingDocVersion,
          clear_document_number: docClearNumber,
          ...payload,
        });
        setRevealedSecrets((prev) => {
          const next = { ...prev };
          delete next[`identity_document:${editingDocId}:document_number`];
          return next;
        });
        resetDocForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("id-doc-updated") });
      } else {
        await client.createIdentityDocument(payload);
        resetDocForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("id-doc-created") });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setDocBusy(false);
    }
  };

  const handleDeleteDoc = async (id: number) => {
    setDocBusy(true);
    setBanner(null);
    try {
      await client.deleteIdentityDocument(id);
      if (editingDocId === id) resetDocForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("id-doc-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setDocBusy(false);
    }
  };

  const handleToggleDocSecret = async (docId: number) => {
    const key = `identity_document:${docId}:document_number`;
    if (key in revealedSecrets) {
      setRevealedSecrets((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    if (revealBusyRef.current.has(key)) {
      return;
    }
    const epoch = lockEpochRef.current;
    revealBusyRef.current.add(key);
    try {
      const res = await client.revealSecret({
        entity: "identity_document",
        id: docId,
        field: "document_number",
      });
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      setRevealedSecrets((prev) => ({ ...prev, [key]: res.value }));
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      handleError(err);
    } finally {
      if (lockEpochRef.current === epoch) {
        revealBusyRef.current.delete(key);
      }
    }
  };

  const handleCopyDocSecret = async (docId: number) => {
    const key = `identity_document:${docId}:document_number`;
    if (copyBusyRef.current.has(key)) {
      return;
    }
    const epoch = lockEpochRef.current;
    copyBusyRef.current.add(key);
    try {
      const res = await client.copySecretToClipboard({
        entity: "identity_document",
        id: docId,
        field: "document_number",
      });
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      if (!res.copied) {
        setBanner({ kind: "error", text: t("secret-copy-failed") });
      } else if (res.auto_clear_supported) {
        setBanner({
          kind: "success",
          text: t("secret-copied-auto-clear", { seconds: res.clear_after_seconds }),
        });
      } else {
        setBanner({
          kind: "warning",
          text: t("secret-copied-manual-clear", { seconds: res.clear_after_seconds }),
        });
      }
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      handleError(err);
    } finally {
      if (lockEpochRef.current === epoch) {
        copyBusyRef.current.delete(key);
      }
    }
  };

  const resetScoreForm = () => {
    setEditingScoreId(null);
    setEditingScoreVersion(1);
    setScorePersonId(activePeople[0]?.id ?? 0);
    setScoreBureau("Experian");
    setScoreValue("");
    setScoreRecordedOn(today || "");
    setScoreNotes("");
  };

  const startEditScore = (s: CreditScoreDto) => {
    setEditingScoreId(s.id);
    setEditingScoreVersion(s.version);
    setScorePersonId(s.person_id);
    setScoreBureau(s.bureau);
    setScoreValue(String(s.score));
    setScoreRecordedOn(s.recorded_on);
    setScoreNotes(s.notes ?? "");
  };

  const handleSubmitScore = async (e: FormEvent) => {
    e.preventDefault();
    if (!scorePersonId || !scoreBureau.trim() || !scoreRecordedOn.trim()) return;
    const parsedScore = Number(scoreValue.trim());
    if (!Number.isInteger(parsedScore) || parsedScore <= 0) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setScoreBusy(true);
    setBanner(null);
    try {
      const payload = {
        person_id: scorePersonId,
        bureau: scoreBureau.trim(),
        score: parsedScore,
        recorded_on: scoreRecordedOn.trim(),
        notes: scoreNotes.trim() || null,
      };
      if (editingScoreId !== null) {
        await client.updateCreditScore({
          id: editingScoreId,
          expected_version: editingScoreVersion,
          ...payload,
        });
        resetScoreForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("id-score-updated") });
      } else {
        await client.addCreditScore(payload);
        resetScoreForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("id-score-created") });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setScoreBusy(false);
    }
  };

  const handleDeleteScore = async (id: number) => {
    setScoreBusy(true);
    setBanner(null);
    try {
      await client.deleteCreditScore(id);
      if (editingScoreId === id) resetScoreForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("id-score-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setScoreBusy(false);
    }
  };

  return (
    <section className="screen-shell" data-testid="identity-scores-screen">
      <div className="screen-header">
        <div>
          <h2 className="screen-title">{t("id-title")}</h2>
          <p className="screen-subtitle">{t("id-subtitle")}</p>
        </div>
        <div className="tab-row" role="tablist" aria-label={t("id-title")}>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "documents"}
            onClick={() => setTab("documents")}
          >
            {t("id-tab-documents")} ({visibleDocs.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === "scores"}
            onClick={() => setTab("scores")}
          >
            {t("id-tab-scores")} ({visibleLatestScores.length})
          </button>
        </div>
      </div>

      {/* Person filter chips */}
      <div className="chip-group" role="group" aria-label={t("id-doc-person")} data-testid="id-person-chips">
        <button
          type="button"
          className="chip-btn"
          aria-pressed={filterPersonId === null}
          onClick={() => setFilterPersonId(null)}
        >
          {t("id-filter-person-all")}
        </button>
        {activePeople.map((p) => (
          <button
            key={p.id}
            type="button"
            className="chip-btn"
            aria-pressed={filterPersonId === p.id}
            onClick={() => setFilterPersonId(p.id)}
          >
            <span className="owner-dot" style={{ background: p.color }} aria-hidden="true" />
            <span>{p.preferred_name}</span>
          </button>
        ))}
      </div>

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="id-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div className="nw-scroll">
        {tab === "documents" && (
          <>
            <div className="field-hint">{t("id-ssn-note")}</div>

            <form
              className="nw-chart-card"
              onSubmit={(e) => void handleSubmitDoc(e)}
              data-testid="id-doc-form"
            >
              <strong>
                {editingDocId !== null ? t("id-doc-edit-title") : t("id-doc-add-title")}
              </strong>
              <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                <div className="field-group">
                  <label htmlFor="id-doc-person">{t("id-doc-person")}</label>
                  <select
                    id="id-doc-person"
                    value={docPersonId}
                    onChange={(e) => setDocPersonId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-type">{t("id-doc-type")}</label>
                  <input
                    id="id-doc-type"
                    type="text"
                    list="id-doc-type-options"
                    required
                    value={docType}
                    onChange={(e) => setDocType(e.target.value)}
                  />
                  <datalist id="id-doc-type-options">
                    {SEEDED_DOC_TYPES.map((d) => (
                      <option key={d.code} value={d.code}>
                        {t(d.labelKey)}
                      </option>
                    ))}
                  </datalist>
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-region">{t("id-doc-issuing-region")}</label>
                  <input
                    id="id-doc-region"
                    type="text"
                    value={docRegion}
                    onChange={(e) => setDocRegion(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-name">{t("id-doc-name-on-doc")}</label>
                  <input
                    id="id-doc-name"
                    type="text"
                    value={docNameOnDoc}
                    onChange={(e) => setDocNameOnDoc(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-num">{t("id-doc-number-input")}</label>
                  <input
                    id="id-doc-num"
                    type="password"
                    autoComplete="off"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                  />
                  {editingDocId !== null && (
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={docClearNumber}
                        onChange={(e) => setDocClearNumber(e.target.checked)}
                      />
                      <span>{t("id-doc-number-clear")}</span>
                    </label>
                  )}
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-last4">{t("col-last4")}</label>
                  <input
                    id="id-doc-last4"
                    type="text"
                    value={docLast4}
                    onChange={(e) => setDocLast4(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-class">{t("id-doc-license-class")}</label>
                  <input
                    id="id-doc-class"
                    type="text"
                    value={docLicenseClass}
                    onChange={(e) => setDocLicenseClass(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-end">{t("id-doc-endorsements")}</label>
                  <input
                    id="id-doc-end"
                    type="text"
                    value={docEndorsements}
                    onChange={(e) => setDocEndorsements(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-res">{t("id-doc-restrictions")}</label>
                  <input
                    id="id-doc-res"
                    type="text"
                    value={docRestrictions}
                    onChange={(e) => setDocRestrictions(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-issued">{t("id-doc-issued-on")}</label>
                  <input
                    id="id-doc-issued"
                    type="text"
                    placeholder="YYYY-MM-DD"
                    value={docIssuedOn}
                    onChange={(e) => setDocIssuedOn(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-expires">{t("id-doc-expires-on")}</label>
                  <input
                    id="id-doc-expires"
                    type="text"
                    placeholder="YYYY-MM-DD"
                    value={docExpiresOn}
                    onChange={(e) => setDocExpiresOn(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-notes">{t("col-notes")}</label>
                  <input
                    id="id-doc-notes"
                    type="text"
                    value={docNotes}
                    onChange={(e) => setDocNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={docBusy}>
                  {t("dialog-save")}
                </button>
                {editingDocId !== null && (
                  <button type="button" onClick={resetDocForm}>
                    {t("dialog-cancel")}
                  </button>
                )}
              </div>
            </form>

            {visibleDocs.length === 0 ? (
              <div className="empty-state">{t("id-docs-empty")}</div>
            ) : (
              visibleDocs.map((doc) => {
                const accent = ownerColor(doc.person_id);
                const cardStyle = { "--row-owner-accent": accent } as CSSProperties;
                const secretKey = `identity_document:${doc.id}:document_number`;
                const isRevealed = secretKey in revealedSecrets;

                return (
                  <article
                    key={doc.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`id-doc-row-${doc.id}`}
                  >
                    <div className="inv-card-header">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                        <strong>{localizeDocType(doc.doc_type)}</strong>
                        <span className="tag-badge">{doc.person_name}</span>
                        {doc.issuing_region && <span className="tag-badge">{doc.issuing_region}</span>}
                        {doc.last4 && (
                          <span className="tag-badge mono-num" data-testid={`id-doc-last4-${doc.id}`}>
                            •••• {doc.last4}
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <button type="button" className="btn-sm" onClick={() => startEditDoc(doc)}>
                          {t("lp-prop-edit-btn")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={docBusy}
                          onClick={() => void handleDeleteDoc(doc.id)}
                        >
                          {t("nw-action-delete")}
                        </button>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      {doc.name_on_document && (
                        <div>
                          <div className="metric-label">{t("id-doc-name-on-doc")}</div>
                          <div>{doc.name_on_document}</div>
                        </div>
                      )}
                      {doc.issued_on && (
                        <div>
                          <div className="metric-label">{t("id-doc-issued-on")}</div>
                          <div className="mono-num">{formatDate(doc.issued_on)}</div>
                        </div>
                      )}
                      {doc.expires_on && (
                        <div>
                          <div className="metric-label">{t("id-doc-expires-on")}</div>
                          <div className="mono-num" data-testid={`id-doc-expires-${doc.id}`}>
                            {formatDate(doc.expires_on)}
                          </div>
                        </div>
                      )}
                      {doc.license_class && (
                        <div>
                          <div className="metric-label">{t("id-doc-license-class")}</div>
                          <div>{doc.license_class}</div>
                        </div>
                      )}
                      {doc.endorsements && (
                        <div>
                          <div className="metric-label">{t("id-doc-endorsements")}</div>
                          <div>{doc.endorsements}</div>
                        </div>
                      )}
                      {doc.restrictions && (
                        <div>
                          <div className="metric-label">{t("id-doc-restrictions")}</div>
                          <div>{doc.restrictions}</div>
                        </div>
                      )}
                    </div>

                    <div className="secret-box">
                      <div className="secret-row">
                        <span>
                          <strong>{t("id-doc-number")}:</strong>{" "}
                          <span className="secret-value" data-testid={`id-doc-secret-${doc.id}`}>
                            {isRevealed
                              ? (revealedSecrets[secretKey] ?? t("detail-notes-empty"))
                              : doc.has_document_number
                                ? t("secret-masked")
                                : t("detail-notes-empty")}
                          </span>
                        </span>
                        {doc.has_document_number && (
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button
                              type="button"
                              className="btn-sm"
                              data-testid={`reveal-id-doc-${doc.id}`}
                              onClick={() => void handleToggleDocSecret(doc.id)}
                            >
                              {isRevealed ? t("secret-hide") : t("secret-reveal")}
                            </button>
                            <button
                              type="button"
                              className="btn-sm"
                              onClick={() => void handleCopyDocSecret(doc.id)}
                            >
                              {t("secret-copy")}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </>
        )}

        {tab === "scores" && (
          <>
            <div className="field-hint">{t("id-scores-nw-note")}</div>

            <form
              className="nw-chart-card"
              onSubmit={(e) => void handleSubmitScore(e)}
              data-testid="id-score-form"
            >
              <strong>
                {editingScoreId !== null ? t("id-score-edit-title") : t("id-score-add-title")}
              </strong>
              <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                <div className="field-group">
                  <label htmlFor="id-sc-person">{t("id-doc-person")}</label>
                  <select
                    id="id-sc-person"
                    value={scorePersonId}
                    onChange={(e) => setScorePersonId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="id-sc-bureau">{t("id-score-bureau")}</label>
                  <input
                    id="id-sc-bureau"
                    type="text"
                    list="id-bureau-options"
                    required
                    value={scoreBureau}
                    onChange={(e) => setScoreBureau(e.target.value)}
                  />
                  <datalist id="id-bureau-options">
                    {SEEDED_BUREAUS.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>
                <div className="field-group">
                  <label htmlFor="id-sc-val">{t("id-score-value")}</label>
                  <input
                    id="id-sc-val"
                    type="number"
                    min={1}
                    required
                    value={scoreValue}
                    onChange={(e) => setScoreValue(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-sc-date">{t("id-score-recorded-on")}</label>
                  <input
                    id="id-sc-date"
                    type="text"
                    required
                    placeholder="YYYY-MM-DD"
                    value={scoreRecordedOn}
                    onChange={(e) => setScoreRecordedOn(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-sc-notes">{t("col-notes")}</label>
                  <input
                    id="id-sc-notes"
                    type="text"
                    value={scoreNotes}
                    onChange={(e) => setScoreNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={scoreBusy}>
                  {t("dialog-save")}
                </button>
                {editingScoreId !== null && (
                  <button type="button" onClick={resetScoreForm}>
                    {t("dialog-cancel")}
                  </button>
                )}
              </div>
            </form>

            {/* Primary register: latest score per (person, bureau) */}
            <div className="nw-chart-card" data-testid="id-scores-latest">
              <strong>{t("id-scores-latest-title")}</strong>
              {visibleLatestScores.length === 0 ? (
                <span className="field-hint">{t("id-scores-empty")}</span>
              ) : (
                <div className="footer-metrics">
                  {visibleLatestScores.map((s) => (
                    <div
                      key={`${s.person_id}-${s.bureau}`}
                      className="metric-item"
                      data-testid={`id-latest-score-${s.person_id}-${s.bureau}`}
                    >
                      <span className="metric-label">
                        {s.person_name} · {s.bureau}
                      </span>
                      <span className="metric-value mono-num">{s.score}</span>
                      <span className="field-hint mono-num">{formatDate(s.recorded_on)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Full score history */}
            <div className="nw-chart-card" data-testid="id-scores-history">
              <strong>{t("id-scores-history-title")}</strong>
              {visibleScoreHistory.length === 0 ? (
                <span className="field-hint">{t("id-scores-empty")}</span>
              ) : (
                visibleScoreHistory.map((s) => {
                  const accent = ownerColor(s.person_id);
                  const cardStyle = { "--row-owner-accent": accent } as CSSProperties;
                  return (
                    <article
                      key={s.id}
                      className="inv-card"
                      style={cardStyle}
                      data-testid={`id-score-row-${s.id}`}
                    >
                      <div className="inv-card-header">
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                          <strong>{s.person_name}</strong>
                          <span className="tag-badge">{s.bureau}</span>
                          <span className="mono-num" style={{ fontWeight: 700 }}>
                            {s.score}
                          </span>
                          <span className="field-hint mono-num">{formatDate(s.recorded_on)}</span>
                          {s.notes && <span className="field-hint">{s.notes}</span>}
                        </div>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => startEditScore(s)}
                          >
                            {t("lp-prop-edit-btn")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={scoreBusy}
                            onClick={() => void handleDeleteScore(s.id)}
                          >
                            {t("nw-action-delete")}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
