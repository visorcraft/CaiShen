import { LedgerWriteButton, LedgerWriteForm } from "./LedgerWriteControls";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  CreditScoreDto,
  IdentityDocumentDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { CreditScoreSparklineStrip } from "./CreditScoreSparkline";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { FilterPillBar } from "./FilterPillBar";
import {
  CreditScoreDeltaBadge,
  DOCUMENT_EXPIRY_SOON_DAYS,
  IdentityExpiryBadge,
  computeCreditScoreDeltas,
} from "./IdentityScoreTelemetry";
import { Last4CopyPill } from "./Last4CopyPill";
import { MaskedValue } from "./MaskedValue";
import { PasswordInput } from "./PasswordInput";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { TabBar } from "./TabBar";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  ViewModeToggle,
  compareNullableNumbers,
  compareStrings,
  useSheetSort,
} from "./spreadsheet";
import { useTableColumns, type TableColumnDef } from "./TableColumns";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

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

const ISO_CIVIL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_UTC_DAY = 86_400_000;

/** Same 180-day cutoff as the identity-document expiry badge. */
export const IDENTITY_EXPIRY_WINDOW_DAYS = DOCUMENT_EXPIRY_SOON_DAYS;

export type IdentityExpiryFilter = "all" | "expired" | "expiring-180d" | "valid";
export type IdentityExpiryBucket = "expired" | "expiring-180d" | "valid";

export interface DocumentExpiryCounts {
  all: number;
  expired: number;
  "expiring-180d": number;
  valid: number;
}

function parseStrictUtcCivilDateMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const match = ISO_CIVIL_DATE_RE.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/**
 * Classifies an identity document expiration date (`YYYY-MM-DD`) into a filter bucket
 * using strict `Date.UTC` civil-date math:
 * - `days < 0` -> `"expired"`
 * - `0 <= days <= 180` -> `"expiring-180d"`
 * - `days > 180` or blank/missing `expiresOn` -> `"valid"`
 */
export function classifyDocumentExpiryBucket(
  expiresOn: string | null | undefined,
  today: string,
): IdentityExpiryBucket {
  const expiresMs = parseStrictUtcCivilDateMs(expiresOn);
  const todayMs = parseStrictUtcCivilDateMs(today);
  if (expiresMs === null || todayMs === null) {
    return "valid";
  }
  const days = Math.round((expiresMs - todayMs) / MS_PER_UTC_DAY);
  if (days < 0) {
    return "expired";
  }
  if (days <= IDENTITY_EXPIRY_WINDOW_DAYS) {
    return "expiring-180d";
  }
  return "valid";
}

export function computeDocumentExpiryCounts(
  docs: readonly Pick<IdentityDocumentDto, "expires_on">[],
  today: string,
): DocumentExpiryCounts {
  let expired = 0;
  let expiring180d = 0;
  let valid = 0;
  for (const doc of docs) {
    const bucket = classifyDocumentExpiryBucket(doc.expires_on, today);
    if (bucket === "expired") {
      expired += 1;
    } else if (bucket === "expiring-180d") {
      expiring180d += 1;
    } else {
      valid += 1;
    }
  }
  return {
    all: docs.length,
    expired,
    "expiring-180d": expiring180d,
    valid,
  };
}

export function filterDocumentsByExpiry<T extends Pick<IdentityDocumentDto, "expires_on">>(
  docs: readonly T[],
  expiryFilter: IdentityExpiryFilter,
  today: string,
): T[] {
  if (expiryFilter === "all") {
    return docs.slice();
  }
  return docs.filter((doc) => classifyDocumentExpiryBucket(doc.expires_on, today) === expiryFilter);
}

function normalizeDocType(raw: string): string {
  return raw.trim().toLowerCase();
}

type DocSortCol = "type" | "person" | "region" | "name" | "last4" | "issued" | "expires" | "notes";
type ScoreSortCol = "person" | "bureau" | "score" | "date" | "notes";

/** Exportable column ids in `buildDocsTsv` order (differs from the table order). */
const DOCS_TSV_COLUMN_IDS = [
  "person",
  "type",
  "region",
  "issued",
  "expires",
  "notes",
] as const;

/**
 * Exportable column ids in `buildScoresTsv` order. The delta column has no column of its own;
 * it is rendered inside the Score cell, so it follows Score visibility.
 */
const SCORES_TSV_COLUMN_IDS = [
  "person",
  "bureau",
  "score",
  "date",
  "score",
  "notes",
] as const;

export interface IdentityScoresScreenProps {
  client: CaiShenClient;
  documents: IdentityDocumentDto[];
  creditScores: CreditScoreDto[];
  latestCreditScores: CreditScoreDto[];
  people: PersonDto[];
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const IdentityScoresScreen = withScreenChrome(function IdentityScoresScreen({
  client,
  documents,
  creditScores,
  latestCreditScores,
  people,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  confirmBeforeDelete = true,
  today,
  lockEpoch,
  onDataUpdated,
  onLockedError,
}: IdentityScoresScreenProps) {
  const { locale, t, formatDate, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const docColumns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "type", label: t("id-doc-type"), locked: true },
      { id: "person", label: t("id-doc-person") },
      { id: "region", label: t("id-doc-issuing-region") },
      { id: "name", label: t("id-doc-name-on-doc") },
      { id: "last4", label: t("col-last4") },
      { id: "issued", label: t("id-doc-issued-on") },
      { id: "expires", label: t("id-doc-expires-on") },
      { id: "number", label: t("id-doc-number") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const docCols = useTableColumns("identity-docs", docColumns, lockEpoch);
  const scoreColumns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "person", label: t("id-doc-person"), locked: true },
      { id: "bureau", label: t("id-score-bureau") },
      { id: "score", label: t("id-score-value") },
      { id: "date", label: t("sheet-col-date") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const scoreCols = useTableColumns("identity-scores", scoreColumns, lockEpoch);
  const [docQuery, setDocQuery] = useState("");
  const [scoreQuery, setScoreQuery] = useState("");
  const docSort = useSheetSort<DocSortCol>("type");
  const scoreSort = useSheetSort<ScoreSortCol>("date", "desc");
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const [tab, setTab] = useState<"documents" | "scores">("documents");
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const filterPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setFilterPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [filterDocType, setFilterDocType] = useState<string | null>(null);
  const [expiryFilter, setExpiryFilter] = useState<IdentityExpiryFilter>("all");
  const [userDocFormExpanded, setUserDocFormExpanded] = useState<boolean | null>(null);
  const [userScoreFormExpanded, setUserScoreFormExpanded] = useState<boolean | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [seenLockEpoch, setSeenLockEpoch] = useState(lockEpoch);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  const maskAmountsRef = useRef(maskAmounts);
  const deleteBusyRef = useRef(false);
  useEffect(() => {
    deleteBusyRef.current = false;
  }, [lockEpoch]);
  lockEpochRef.current = lockEpoch;
  maskAmountsRef.current = maskAmounts;

  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: setBanner,
  });

  // Identity document form state
  const [editingDocId, setEditingDocId] = useState<number | null>(null);
  const [docEditFocusSeq, setDocEditFocusSeq] = useState(0);
  const [editingDocVersion, setEditingDocVersion] = useState(1);
  const [docPersonId, setDocPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [docType, setDocType] = useState("driver_license");
  const [docRegion, setDocRegion] = useState("");
  const [docNameOnDoc, setDocNameOnDoc] = useState("");
  const [docNumber, setDocNumber] = useState("");
  const [docClearNumber, setDocClearNumber] = useState(false);
  const docSecretLoadGen = useRef(0);
  const docClearNumberRef = useRef(false);
  docClearNumberRef.current = docClearNumber;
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
  const [scoreEditFocusSeq, setScoreEditFocusSeq] = useState(0);
  const [editingScoreVersion, setEditingScoreVersion] = useState(1);
  const [scorePersonId, setScorePersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [scoreBureau, setScoreBureau] = useState("Experian");
  const [scoreValue, setScoreValue] = useState("");
  const [scoreRecordedOn, setScoreRecordedOn] = useState(today || "");
  const [scoreNotes, setScoreNotes] = useState("");
  const [scoreBusy, setScoreBusy] = useState(false);

  if (lockEpoch !== seenLockEpoch) {
    setSeenLockEpoch(lockEpoch);
    setLocalPersonId(null);
    setFilterDocType(null);
    setExpiryFilter("all");
    setDocQuery("");
    setScoreQuery("");
    setBanner(null);
    setEditingDocId(null);
    setDocEditFocusSeq(0);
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
    setDocBusy(false);
    setUserDocFormExpanded(false);
    setEditingScoreId(null);
    setScoreEditFocusSeq(0);
    setEditingScoreVersion(1);
    setScorePersonId(activePeople[0]?.id ?? 0);
    setScoreBureau("Experian");
    setScoreValue("");
    setScoreRecordedOn(today || "");
    setScoreNotes("");
    setScoreBusy(false);
    setUserScoreFormExpanded(false);
  }

  useEffect(() => {
    if (localPersonId !== null && !activePeople.some((p) => p.id === localPersonId)) {
      setLocalPersonId(null);
    }
  }, [activePeople, localPersonId]);

  useEffect(() => {
    if (activePeople.length > 0) {
      if (!activePeople.some((p) => p.id === docPersonId)) setDocPersonId(activePeople[0]!.id);
      if (!activePeople.some((p) => p.id === scorePersonId)) setScorePersonId(activePeople[0]!.id);
    }
  }, [activePeople, docPersonId, scorePersonId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const localizeDocType = useCallback(
    (raw: string): string => {
      const found = SEEDED_DOC_TYPES.find((d) => d.code === raw);
      return found ? t(found.labelKey) : raw;
    },
    [t],
  );

  const ownerColor = (personId: number): string =>
    peopleById.get(personId)?.color ?? "var(--color-joint-accent)";

  const personCountSummary = useMemo(() => {
    const counts = new Map<number, number>();
    if (tab === "documents") {
      for (const d of documents) {
        counts.set(d.person_id, (counts.get(d.person_id) ?? 0) + 1);
      }
      return { totalCount: documents.length, countsByPersonId: counts };
    }
    for (const s of latestCreditScores) {
      counts.set(s.person_id, (counts.get(s.person_id) ?? 0) + 1);
    }
    return { totalCount: latestCreditScores.length, countsByPersonId: counts };
  }, [documents, latestCreditScores, tab]);

  const personFilteredDocs = useMemo(
    () =>
      filterPersonId === null
        ? documents
        : documents.filter((d) => d.person_id === filterPersonId),
    [documents, filterPersonId],
  );
  const typeFilteredDocs = useMemo(
    () =>
      filterDocType === null
        ? personFilteredDocs
        : personFilteredDocs.filter((d) => normalizeDocType(d.doc_type) === filterDocType),
    [filterDocType, personFilteredDocs],
  );
  const docExpiryCounts = useMemo(
    () => computeDocumentExpiryCounts(typeFilteredDocs, today),
    [today, typeFilteredDocs],
  );
  const visibleDocs = useMemo(
    () => filterDocumentsByExpiry(typeFilteredDocs, expiryFilter, today),
    [expiryFilter, today, typeFilteredDocs],
  );
  const docTypeOptions = useMemo(() => {
    const typeSamples = new Map<string, string>();
    for (const d of documents) {
      const key = normalizeDocType(d.doc_type);
      if (!key) continue;
      if (!typeSamples.has(key)) {
        typeSamples.set(key, d.doc_type.trim());
      }
    }
    if (filterDocType && !typeSamples.has(filterDocType)) {
      typeSamples.set(filterDocType, filterDocType);
    }

    const counts = new Map<string, number>();
    for (const d of personFilteredDocs) {
      const key = normalizeDocType(d.doc_type);
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return Array.from(typeSamples.entries())
      .map(([key, rawSample]) => {
        const seeded = SEEDED_DOC_TYPES.find((item) => item.code === key);
        const label = seeded ? t(seeded.labelKey) : rawSample;
        return {
          key,
          label,
          count: counts.get(key) ?? 0,
        };
      })
      .sort((a, b) => {
        const ia = SEEDED_DOC_TYPES.findIndex((item) => item.code === a.key);
        const ib = SEEDED_DOC_TYPES.findIndex((item) => item.code === b.key);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return collator.compare(a.label, b.label);
      });
  }, [collator, documents, filterDocType, personFilteredDocs, t]);

  const hasActiveDocFilters =
    filterPersonId !== null || filterDocType !== null || expiryFilter !== "all";
  const clearDocFilters = () => {
    setFilterPersonId(null);
    setFilterDocType(null);
    setExpiryFilter("all");
    setDocQuery("");
  };
  const visibleLatestScores = useMemo(
    () =>
      filterPersonId === null
        ? latestCreditScores
        : latestCreditScores.filter((s) => s.person_id === filterPersonId),
    [filterPersonId, latestCreditScores],
  );
  const visibleScoreHistory = useMemo(
    () =>
      filterPersonId === null
        ? creditScores
        : creditScores.filter((s) => s.person_id === filterPersonId),
    [creditScores, filterPersonId],
  );
  const scoreDeltas = useMemo(
    () => computeCreditScoreDeltas(creditScores),
    [creditScores],
  );

  const isDocFormExpanded =
    editingDocId !== null
      ? true
      : userDocFormExpanded !== null
        ? userDocFormExpanded
        : documents.length === 0;

  const isScoreFormExpanded =
    editingScoreId !== null
      ? true
      : userScoreFormExpanded !== null
        ? userScoreFormExpanded
        : creditScores.length === 0;

  const loadStoredDocumentNumber = (doc: IdentityDocumentDto) => {
    const stored = (doc.document_number ?? "").trim();
    beginEditorSecretLoad(
      client,
      !stored && doc.has_document_number
        ? [{ entity: "identity_document", id: doc.id, field: "document_number" }]
        : [],
      {
        generation: docSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const number = values.document_number;
          if (!number) return;
          setDocNumber((prev) => (prev === "" && !docClearNumberRef.current ? number : prev));
        },
      },
    );
  };

  const resetDocForm = useCallback(() => {
    docSecretLoadGen.current += 1;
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
  }, [activePeople]);

  const handleDocFormExpandedChange = useCallback(
    (next: boolean) => {
      if (!next && editingDocId !== null) {
        resetDocForm();
      }
      setUserDocFormExpanded(next);
    },
    [editingDocId, resetDocForm],
  );

  const startEditDoc = (doc: IdentityDocumentDto) => {
    setEditingDocId(doc.id);
    setDocEditFocusSeq((seq) => seq + 1);
    setEditingDocVersion(doc.version);
    setDocPersonId(doc.person_id);
    setDocType(doc.doc_type);
    setDocRegion(doc.issuing_region ?? "");
    setDocNameOnDoc(doc.name_on_document ?? "");
    setDocNumber(doc.document_number ?? "");
    setDocClearNumber(false);
    docClearNumberRef.current = false;
    loadStoredDocumentNumber(doc);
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
    const requestEpoch = lockEpochRef.current;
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
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        secretActions.hide({
          entity: "identity_document",
          id: editingDocId,
          field: "document_number",
        });
        resetDocForm();
        setUserDocFormExpanded(false);
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        pushToast({ kind: "success", text: t("id-doc-updated") });
      } else {
        await client.createIdentityDocument(payload);
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        resetDocForm();
        setUserDocFormExpanded(true);
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        pushToast({ kind: "success", text: t("id-doc-created") });
      }
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === requestEpoch) {
        setDocBusy(false);
      }
    }
  };

  const handleDeleteDoc = async (id: number) => {
    if (deleteBusyRef.current) return;
    const requestEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = documents.find((d) => d.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", {
                name: target.name_on_document || localizeDocType(target.doc_type),
              })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      startedMutation = true;
      setDocBusy(true);
      setBanner(null);
      await client.deleteIdentityDocument(id);
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      if (editingDocId === id) resetDocForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      pushToast({ kind: "success", text: t("id-doc-deleted") });
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      handleError(err);
    } finally {
      if (lockEpochRef.current === requestEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) {
          setDocBusy(false);
        }
      }
    }
  };

  const resetScoreForm = useCallback(() => {
    setEditingScoreId(null);
    setEditingScoreVersion(1);
    setScorePersonId(activePeople[0]?.id ?? 0);
    setScoreBureau("Experian");
    setScoreValue("");
    setScoreRecordedOn(today || "");
    setScoreNotes("");
  }, [activePeople, today]);

  const handleScoreFormExpandedChange = useCallback(
    (next: boolean) => {
      if (!next && editingScoreId !== null) {
        resetScoreForm();
      }
      setUserScoreFormExpanded(next);
    },
    [editingScoreId, resetScoreForm],
  );

  const startEditScore = (s: CreditScoreDto) => {
    setEditingScoreId(s.id);
    setScoreEditFocusSeq((seq) => seq + 1);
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
    const requestEpoch = lockEpochRef.current;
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
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        resetScoreForm();
        setUserScoreFormExpanded(false);
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        pushToast({ kind: "success", text: t("id-score-updated") });
      } else {
        await client.addCreditScore(payload);
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        resetScoreForm();
        setUserScoreFormExpanded(true);
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
        pushToast({ kind: "success", text: t("id-score-created") });
      }
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === requestEpoch) {
        setScoreBusy(false);
      }
    }
  };

  const handleDeleteScore = async (id: number) => {
    if (deleteBusyRef.current) return;
    const requestEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = creditScores.find((s) => s.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: `${target.person_name} - ${target.bureau}` })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      startedMutation = true;
      setScoreBusy(true);
      setBanner(null);
      await client.deleteCreditScore(id);
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      if (editingScoreId === id) resetScoreForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      pushToast({ kind: "success", text: t("id-score-deleted") });
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) return;
      handleError(err);
    } finally {
      if (lockEpochRef.current === requestEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) {
          setScoreBusy(false);
        }
      }
    }
  };

  const buildDocMenuEntries = (doc: IdentityDocumentDto): ContextMenuEntry[] => [
    {
      id: "edit",
      requiresWrite: true,
      label: t("ctx-edit"),
      onSelect: () => startEditDoc(doc),
    },
    {
      id: "copy",
      label: t("ctx-copy"),
      onSelect: () => {
        void copyPlainText(
          [
            doc.person_name,
            localizeDocType(doc.doc_type),
            doc.issuing_region ?? "",
            doc.expires_on ? formatDate(doc.expires_on) : "",
          ]
            .filter(Boolean)
            .join(" - "),
        );
      },
    },
    { id: "div-del", kind: "divider" },
    {
      id: "delete",
      requiresWrite: true,
      label: t("ctx-delete"),
      danger: true,
      disabled: docBusy,
      onSelect: () => handleDeleteDoc(doc.id),
    },
  ];

  const openDocContextMenu = (e: ReactMouseEvent, doc: IdentityDocumentDto) => {
    openContextMenu(e, buildDocMenuEntries(doc));
  };

  const buildScoreMenuEntries = (s: CreditScoreDto): ContextMenuEntry[] => {
    const entries: ContextMenuEntry[] = [
      {
        id: "edit",
        requiresWrite: true,
        label: t("ctx-edit"),
        onSelect: () => startEditScore(s),
      },
    ];
    if (!maskAmountsRef.current) {
      entries.push({
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          if (maskAmountsRef.current) return;
          void copyPlainText(`${s.person_name} - ${s.bureau}: ${s.score} (${formatDate(s.recorded_on)})`);
        },
      });
    }
    entries.push(
      { id: "div-del", kind: "divider" },
      {
        id: "delete",
        requiresWrite: true,
        label: t("ctx-delete"),
        danger: true,
        disabled: scoreBusy,
        onSelect: () => handleDeleteScore(s.id),
      },
    );
    return entries;
  };

  const openScoreContextMenu = (e: ReactMouseEvent, s: CreditScoreDto) => {
    openContextMenu(e, buildScoreMenuEntries(s));
  };

  const sheetDocs = useMemo(() => {
    const q = docQuery.trim().toLowerCase();
    const filtered = visibleDocs.filter((doc) => {
      if (!q) return true;
      return [
        doc.person_name,
        doc.doc_type,
        localizeDocType(doc.doc_type),
        doc.issuing_region ?? "",
        doc.name_on_document ?? "",
        doc.last4 ?? "",
        doc.notes ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const dir = docSort.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (docSort.sortCol) {
        case "type":
          cmp = compareStrings(localizeDocType(a.doc_type), localizeDocType(b.doc_type), collator);
          break;
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "region":
          cmp = compareStrings(a.issuing_region, b.issuing_region, collator);
          break;
        case "name":
          cmp = compareStrings(a.name_on_document, b.name_on_document, collator);
          break;
        case "last4":
          cmp = compareStrings(a.last4, b.last4, collator);
          break;
        case "issued":
          cmp = compareStrings(a.issued_on, b.issued_on, collator);
          break;
        case "expires":
          cmp = compareStrings(a.expires_on, b.expires_on, collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = a.id - b.id;
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, docQuery, docSort.sortCol, docSort.sortDir, visibleDocs]);

  const sheetScores = useMemo(() => {
    const q = scoreQuery.trim().toLowerCase();
    const filtered = visibleScoreHistory.filter((s) => {
      if (!q) return true;
      return [s.person_name, s.bureau, String(s.score), s.recorded_on, s.notes ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const dir = scoreSort.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (scoreSort.sortCol) {
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "bureau":
          cmp = compareStrings(a.bureau, b.bureau, collator);
          break;
        case "score":
          cmp = compareNullableNumbers(a.score, b.score);
          break;
        case "date":
          cmp = compareStrings(a.recorded_on, b.recorded_on, collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = a.id - b.id;
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, scoreQuery, scoreSort.sortCol, scoreSort.sortDir, visibleScoreHistory]);

  const buildDocsTsv = useCallback(
    () => {
      const keep = DOCS_TSV_COLUMN_IDS.map((colId) => docCols.isVisible(colId));
      return {
        headers: [
          t("id-doc-person"),
          t("id-doc-type"),
          t("id-doc-issuing-region"),
          t("id-doc-issued-on"),
          t("id-doc-expires-on"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: sheetDocs.map((doc) =>
          [
            doc.person_name,
            localizeDocType(doc.doc_type),
            (doc.issuing_region ?? "").trim() || dash,
            doc.issued_on ? formatDate(doc.issued_on) : dash,
            doc.expires_on ? formatDate(doc.expires_on) : dash,
            (doc.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]),
        ),
      };
    },
    [dash, docCols, formatDate, localizeDocType, sheetDocs, t],
  );

  const buildScoresTsv = useCallback(
    () => {
      const keep = SCORES_TSV_COLUMN_IDS.map((colId) => scoreCols.isVisible(colId));
      return {
        headers: [
          t("id-doc-person"),
          t("id-score-bureau"),
          t("id-score-value"),
          t("sheet-col-date"),
          t("nw-sheet-col-delta"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: sheetScores.map((s) => {
          const delta = scoreDeltas.get(s.id) ?? null;
          const deltaText = delta === null ? dash : delta > 0 ? `+${delta}` : String(delta);
          return [
            s.person_name,
            s.bureau,
            String(s.score),
            formatDate(s.recorded_on),
            deltaText,
            (s.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [dash, formatDate, scoreCols, scoreDeltas, sheetScores, t],
  );

  const selectedPersonName = filterPersonId === null ? undefined : peopleById.get(filterPersonId)?.preferred_name;
  const visibleCount = tab === "documents"
    ? (viewMode === "spreadsheet" ? sheetDocs : visibleDocs).length
    : (viewMode === "spreadsheet" ? sheetScores : visibleScoreHistory).length;

  useReportGlobalPersonCounts(personCountSummary.totalCount, personCountSummary.countsByPersonId);

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="identity-scores-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t(tab === "documents" ? "id-tab-documents" : "id-tab-scores")}</span>
            {selectedPersonName && <span className="tag-badge">{selectedPersonName}</span>}
            <span className="tag-badge">{t("register-row-count", { count: visibleCount })}</span>
          </>
        }
        title={t("id-title")}
        subtitle={t("id-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("id-title")}
              activeTab={tab}
              tabs={[
                { id: "documents" as const, label: t("id-tab-documents"), count: visibleDocs.length },
                {
                  id: "scores" as const,
                  label: t("id-tab-scores"),
                  count: visibleLatestScores.length,
                },
              ]}
              onSelect={setTab}
            />
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="identity-view-mode"
              />
            )}
          </div>
        }
      />

      <CollapsibleHeaderSection>
        {/* Person & document-type filter pills */}
        {((!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0) || (tab === "documents" && docTypeOptions.length > 0)) && (
          <div className="screen-filter-bar" data-testid="id-filters-bar">
            {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
              <div data-testid="id-person-chips">
                <PersonFilterBar
                  people={activePeople}
                  selectedPersonId={filterPersonId}
                  allLabel={t("id-filter-person-all")}
                  ariaLabel={t("id-doc-person")}
                  testId="id-person-filter"
                  toggleOffOnReselect
                  totalCount={personCountSummary.totalCount}
                  countsByPersonId={personCountSummary.countsByPersonId}
                  onSelectPerson={setFilterPersonId}
                />
              </div>
            )}
            {tab === "documents" && docTypeOptions.length > 0 && (
              <FilterPillBar
                ariaLabel={t("id-doc-type-filter-aria")}
                testId="id-doc-type-filter"
                value={filterDocType ?? "__all__"}
                toggleOffValue="__all__"
                onChange={(next) => setFilterDocType(next === "__all__" ? null : next)}
                options={[
                  {
                    id: "__all__",
                    label: t("id-doc-type-filter-all"),
                    count: personFilteredDocs.length,
                    testId: "id-doc-type-pill-all",
                  },
                  ...docTypeOptions.map((opt) => ({
                    id: opt.key,
                    label: opt.label,
                    count: opt.count,
                    testId: `id-doc-type-pill-${opt.key}`,
                    dimWhenZero: true,
                  })),
                ]}
              />
            )}
          </div>
        )}

        {tab === "documents" && (documents.length > 0 || expiryFilter !== "all") && (
          <div className="budget-bills-filter-bar" data-testid="id-doc-expiry-filter-bar">
            <div className="budget-bills-filter-controls">
              <div
                className="budget-filter-group"
                role="group"
                aria-label={t("id-expiry-filter-aria")}
                data-testid="id-doc-expiry-filter"
              >
                {(
                  [
                    {
                      key: "all" as const,
                      label: t("id-expiry-filter-all"),
                      count: docExpiryCounts.all,
                    },
                    {
                      key: "expired" as const,
                      label: t("id-expiry-filter-expired"),
                      count: docExpiryCounts.expired,
                    },
                    {
                      key: "expiring-180d" as const,
                      label: t("id-expiry-filter-expiring-180d"),
                      count: docExpiryCounts["expiring-180d"],
                    },
                    {
                      key: "valid" as const,
                      label: t("id-expiry-filter-valid"),
                      count: docExpiryCounts.valid,
                    },
                  ] as const
                ).map((pill) => {
                  const active = expiryFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      className={
                        active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"
                      }
                      aria-pressed={active}
                      data-testid={`id-expiry-pill-${pill.key}`}
                      onClick={() =>
                        setExpiryFilter(active && pill.key !== "all" ? "all" : pill.key)
                      }
                    >
                      <span>{pill.label}</span>
                      <span
                        className="sub-filter-count mono-num"
                        data-testid={`id-expiry-pill-${pill.key}-count`}
                      >
                        {pill.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </CollapsibleHeaderSection>

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="id-banner" />

      <div className="nw-scroll">
        {tab === "documents" && (
          <>
            <CollapsibleHeaderSection>
              <div className="field-hint">{t("id-ssn-note")}</div>
            </CollapsibleHeaderSection>

            <CollapsibleFormCard
              title={editingDocId !== null ? t("id-doc-edit-title") : t("id-doc-add-title")}
              toggleLabel={
                isDocFormExpanded ? t("id-doc-form-toggle-hide") : t("id-doc-form-toggle-add")
              }
              badgeText={editingDocId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={isDocFormExpanded}
              onExpandedChange={handleDocFormExpandedChange}
              testId="id-doc-form-card"
              toggleTestId="id-doc-form-toggle"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingDocId !== null ? docEditFocusSeq : 0}
            >
              <LedgerWriteForm
                onSubmit={(e) => void handleSubmitDoc(e)}
                data-testid="id-doc-form"
              >
                <div className="inv-detail-editor inv-detail-editor--flush">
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
                  <PasswordInput
                    id="id-doc-num"
                    showCapsLock={false}
                    inputClassName="mono-num"
                    autoComplete="off"
                    disabled={docBusy}
                    lockEpoch={lockEpoch}
                    value={docNumber}
                    onChange={(next) => {
                      setDocNumber(next);
                      docClearNumberRef.current = false;
                      setDocClearNumber(false);
                    }}
                  />
                  {editingDocId !== null && (
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={docClearNumber}
                        onChange={(e) => {
                          docClearNumberRef.current = e.target.checked;
                          setDocClearNumber(e.target.checked);
                        }}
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
                  <DateInputWithToday
                    id="id-doc-issued"
                    today={today}
                    disabled={docBusy}
                    value={docIssuedOn}
                    onChange={setDocIssuedOn}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="id-doc-expires">{t("id-doc-expires-on")}</label>
                  <DateInputWithToday
                    id="id-doc-expires"
                    today={today}
                    disabled={docBusy}
                    value={docExpiresOn}
                    onChange={setDocExpiresOn}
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
                <div className="btn-row">
                  {editingDocId !== null && (
                    <button
                      type="button"
                      className="btn-subtle"
                      disabled={docBusy}
                      onClick={() => {
                        resetDocForm();
                        if (documents.length > 0) {
                          setUserDocFormExpanded(false);
                        }
                      }}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={docBusy} aria-busy={docBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
              </LedgerWriteForm>
            </CollapsibleFormCard>

            {documents.length === 0 ? (
              <EmptyState message={t("id-docs-empty")} />
            ) : viewMode === "spreadsheet" ? (
              <div className="spreadsheet-section" data-testid="identity-docs-spreadsheet">
                <SpreadsheetToolbar
                  query={docQuery}
                  onQueryChange={setDocQuery}
                  rowCount={sheetDocs.length}
                  totalCount={visibleDocs.length}
                  onCopyTsv={buildDocsTsv}
                  testId="identity-docs-sheet-toolbar"
                >
                  {docCols.button}
                </SpreadsheetToolbar>
                {docCols.panel}
                <SpreadsheetScrollFrame>
                  <table className="spreadsheet-table" data-spreadsheet-table="identity-docs">
                    <thead>
                      <tr onContextMenu={docCols.onHeaderContextMenu}>
                        {docCols.visibleIds.map((colId) => {
                          switch (colId) {
                            case "type":
                              return <SortableHeader key={colId} column="type" label={t("id-doc-type")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} className="spreadsheet-col-sticky" />;
                            case "person":
                              return <SortableHeader key={colId} column="person" label={t("id-doc-person")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "region":
                              return <SortableHeader key={colId} column="region" label={t("id-doc-issuing-region")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "name":
                              return <SortableHeader key={colId} column="name" label={t("id-doc-name-on-doc")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "last4":
                              return <SortableHeader key={colId} column="last4" label={t("col-last4")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "issued":
                              return <SortableHeader key={colId} column="issued" label={t("id-doc-issued-on")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "expires":
                              return <SortableHeader key={colId} column="expires" label={t("id-doc-expires-on")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "number":
                              return <th key={colId} scope="col">{t("id-doc-number")}</th>;
                            case "notes":
                              return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={docSort.sortCol} direction={docSort.sortDir} onSort={docSort.toggleSort} />;
                            case "actions":
                              return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sheetDocs.length === 0 ? (
                        <tr>
                          <td colSpan={docCols.visibleCount} className="spreadsheet-empty-cell">
                            {hasActiveDocFilters && visibleDocs.length === 0 ? (
                              <EmptyState
                                compact
                                variant="filtered"
                                testId="id-filtered-empty"
                                message={t("id-filter-empty")}
                                actionLabel={t("id-clear-filters")}
                                onAction={clearDocFilters}
                                actionTestId="id-clear-filters-btn"
                              />
                            ) : (
                              t("sheet-empty")
                            )}
                          </td>
                        </tr>
                      ) : (
                        sheetDocs.map((doc) => {
                          const accent = ownerColor(doc.person_id);
                          const secretReq = {
                            entity: "identity_document" as const,
                            id: doc.id,
                            field: "document_number",
                          };
                          return (
                            <tr
                              key={doc.id}
                              className="spreadsheet-row row-owner-bar"
                              style={{ "--owner-accent": accent } as CSSProperties}
                              data-testid={`id-doc-row-${doc.id}`}
                              data-search-record={`identity_document:${doc.id}`}
                              onContextMenu={(e) => openDocContextMenu(e, doc)}
                            >
                              {docCols.visibleIds.map((colId) => {
                                switch (colId) {
                                  case "type":
                                    return (
                                      <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-link-btn"
                                          onClick={() => startEditDoc(doc)}
                                        >
                                          <span className="spreadsheet-name-text">
                                            {localizeDocType(doc.doc_type)}
                                          </span>
                                        </LedgerWriteButton>
                                      </td>
                                    );
                                  case "person":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">
                                        <span className="spreadsheet-owner-cell">
                                          <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                                          <span>{doc.person_name}</span>
                                        </span>
                                      </td>
                                    );
                                  case "region":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">{doc.issuing_region || dash}</td>
                                    );
                                  case "name":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-truncate">{doc.name_on_document || dash}</td>
                                    );
                                  case "last4":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap mono-num" data-testid={`id-doc-last4-${doc.id}`}>
                                        {doc.last4?.trim() || doc.document_number?.trim() ? (
                                          <Last4CopyPill
                                            last4={doc.last4}
                                            fullNumber={doc.document_number}
                                            privacyMode={maskAmounts}
                                            accountName={`${doc.person_name} - ${localizeDocType(doc.doc_type)}`}
                                            compact
                                            lockEpoch={lockEpoch}
                                            testId={`sheet-id-doc-last4-pill-${doc.id}`}
                                          />
                                        ) : (
                                          dash
                                        )}
                                      </td>
                                    );
                                  case "issued":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                                        {doc.issued_on ? formatDate(doc.issued_on) : dash}
                                      </td>
                                    );
                                  case "expires":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap mono-num" data-testid={`id-doc-expires-${doc.id}`}>
                                        {doc.expires_on ? (
                                          <span className="id-expiry-inline">
                                            <span>{formatDate(doc.expires_on)}</span>
                                            <IdentityExpiryBadge
                                              expiresOn={doc.expires_on}
                                              today={today}
                                              compact
                                              testId={`sheet-id-expiry-badge-${doc.id}`}
                                            />
                                          </span>
                                        ) : (
                                          dash
                                        )}
                                      </td>
                                    );
                                  case "number":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">
                                        <SecretFieldControl
                                          boxed={false}
                                          layout="inline"
                                          label={t("id-doc-number")}
                                          hasSecret={doc.has_document_number}
                                          unmaskedValue={!maskAmounts ? (doc.document_number ?? null) : null}
                                          maskedDisplay={
                                            maskAmounts && doc.last4?.trim()
                                              ? `••••${doc.last4.trim()}`
                                              : undefined
                                          }
                                          isRevealed={secretActions.isRevealed(secretReq)}
                                          revealedValue={secretActions.getValue(secretReq)}
                                          managedCopy
                                          valueTestId={`id-doc-secret-${doc.id}`}
                                          revealTestId={`reveal-id-doc-${doc.id}`}
                                          revealBusy={secretActions.isRevealBusy(secretReq)}
                                          copyBusy={secretActions.isCopyBusy(secretReq)}
                                          copiedSecondsLeft={secretActions.copiedSecondsLeftFor(secretReq)}
                                          revealedSecondsLeft={secretActions.revealedSecondsLeftFor(secretReq)}
                                          onToggleReveal={() => void secretActions.toggleReveal(secretReq)}
                                          onCopy={() => void secretActions.copySecret(secretReq)}
                                        />
                                      </td>
                                    );
                                  case "notes":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-truncate" title={doc.notes ?? undefined}>
                                        {doc.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                                      </td>
                                    );
                                  case "actions":
                                    return (
                                      <td key={colId} className="spreadsheet-td--actions">
                                        <div className="spreadsheet-action-group">
                                          <LedgerWriteButton
                                            type="button"
                                            className="spreadsheet-action-btn"
                                            onClick={() => startEditDoc(doc)}
                                          >
                                            {t("lp-prop-edit-btn")}
                                          </LedgerWriteButton>
                                          <LedgerWriteButton
                                            type="button"
                                            className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                            disabled={docBusy}
                                            onClick={() => void handleDeleteDoc(doc.id)}
                                          >
                                            {t("nw-action-delete")}
                                          </LedgerWriteButton>
                                          <button
                                            type="button"
                                            className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                            title={t("sheet-more-actions")}
                                            aria-label={`${doc.person_name} ${localizeDocType(doc.doc_type)} ${t("sheet-more-actions")}`}
                                            aria-haspopup="menu"
                                            data-testid={`id-doc-sheet-more-${doc.id}`}
                                            onClick={(e) => openMenuAtElement(e.currentTarget, buildDocMenuEntries(doc))}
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
            ) : visibleDocs.length === 0 ? (
              <EmptyState
                compact
                variant="filtered"
                testId="id-filtered-empty"
                message={t("id-filter-empty")}
                actionLabel={t("id-clear-filters")}
                onAction={clearDocFilters}
                actionTestId="id-clear-filters-btn"
              />
            ) : (
              visibleDocs.map((doc) => {
                const accent = ownerColor(doc.person_id);
                const cardStyle = { "--row-owner-accent": accent } as CSSProperties;
                const secretReq = {
                  entity: "identity_document" as const,
                  id: doc.id,
                  field: "document_number",
                };

                return (
                  <article
                    key={doc.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`id-doc-row-${doc.id}`}
                    data-search-record={`identity_document:${doc.id}`}
                    onContextMenu={(e) => openDocContextMenu(e, doc)}
                  >
                    <div className="inv-card-header">
                      <div className="row-wrap">
                        <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                        <strong>{localizeDocType(doc.doc_type)}</strong>
                        <span className="tag-badge">{doc.person_name}</span>
                        {doc.issuing_region && <span className="tag-badge">{doc.issuing_region}</span>}
                        {(doc.last4?.trim() || doc.document_number?.trim()) && (
                          <Last4CopyPill
                            last4={doc.last4}
                            fullNumber={doc.document_number}
                            privacyMode={maskAmounts}
                            accountName={`${doc.person_name} - ${localizeDocType(doc.doc_type)}`}
                            lockEpoch={lockEpoch}
                            testId={`id-doc-last4-pill-${doc.id}`}
                          />
                        )}
                      </div>
                      <div className="btn-row">
                        <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditDoc(doc)}>
                          {t("lp-prop-edit-btn")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={docBusy}
                          onClick={() => void handleDeleteDoc(doc.id)}
                        >
                          {t("nw-action-delete")}
                        </LedgerWriteButton>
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
                          <div className="id-expiry-inline mono-num" data-testid={`id-doc-expires-${doc.id}`}>
                            <span>{formatDate(doc.expires_on)}</span>
                            <IdentityExpiryBadge
                              expiresOn={doc.expires_on}
                              today={today}
                              testId={`id-expiry-badge-${doc.id}`}
                            />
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

                    <SecretFieldControl
                      boxed={true}
                      layout="inline"
                      label={t("id-doc-number")}
                      hasSecret={doc.has_document_number}
                      unmaskedValue={!maskAmounts ? (doc.document_number ?? null) : null}
                      maskedDisplay={
                        maskAmounts && doc.last4?.trim() ? `••••${doc.last4.trim()}` : undefined
                      }
                      isRevealed={secretActions.isRevealed(secretReq)}
                      revealedValue={secretActions.getValue(secretReq)}
                      valueTestId={`id-doc-secret-${doc.id}`}
                      revealTestId={`reveal-id-doc-${doc.id}`}
                      revealBusy={secretActions.isRevealBusy(secretReq)}
                      copyBusy={secretActions.isCopyBusy(secretReq)}
                      copiedSecondsLeft={secretActions.copiedSecondsLeftFor(secretReq)}
                      revealedSecondsLeft={secretActions.revealedSecondsLeftFor(secretReq)}
                      onToggleReveal={() => void secretActions.toggleReveal(secretReq)}
                      onCopy={() => void secretActions.copySecret(secretReq)}
                    />
                  </article>
                );
              })
            )}
          </>
        )}

        {tab === "scores" && (
          <>
            <div className="field-hint">{t("id-scores-nw-note")}</div>

            <CollapsibleFormCard
              title={editingScoreId !== null ? t("id-score-edit-title") : t("id-score-add-title")}
              toggleLabel={
                isScoreFormExpanded ? t("id-score-form-toggle-hide") : t("id-score-form-toggle-add")
              }
              badgeText={editingScoreId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={isScoreFormExpanded}
              onExpandedChange={handleScoreFormExpandedChange}
              testId="id-score-form-card"
              toggleTestId="id-score-form-toggle"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingScoreId !== null ? scoreEditFocusSeq : 0}
            >
              <LedgerWriteForm
                onSubmit={(e) => void handleSubmitScore(e)}
                data-testid="id-score-form"
              >
                <div className="inv-detail-editor inv-detail-editor--flush">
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
                  <DateInputWithToday
                    id="id-sc-date"
                    required
                    value={scoreRecordedOn}
                    onChange={setScoreRecordedOn}
                    today={today}
                    todayTestId="id-sc-date-today"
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
                <div className="btn-row">
                  {editingScoreId !== null && (
                    <button
                      type="button"
                      className="btn-subtle"
                      disabled={scoreBusy}
                      onClick={() => {
                        resetScoreForm();
                        if (creditScores.length > 0) {
                          setUserScoreFormExpanded(false);
                        }
                      }}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={scoreBusy} aria-busy={scoreBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
              </LedgerWriteForm>
            </CollapsibleFormCard>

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
                      onContextMenu={(e) => openScoreContextMenu(e, s)}
                    >
                      <span className="metric-label">
                        {s.person_name} · {s.bureau}
                      </span>
                      <span className="metric-value mono-num score-value-inline">
                        <MaskedValue value={String(s.score)} masked={maskAmounts} className="mono-num" />
                        {!maskAmounts && (
                          <CreditScoreDeltaBadge
                            delta={scoreDeltas.get(s.id) ?? null}
                            testId={`latest-score-delta-badge-${s.id}`}
                          />
                        )}
                      </span>
                      <span className="field-hint mono-num">{formatDate(s.recorded_on)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Inline SVG credit score trends (series with >= 2 observations) */}
            <CollapsibleHeaderSection>
              <CreditScoreSparklineStrip
                scores={visibleScoreHistory}
                peopleById={peopleById}
                maskAmounts={maskAmounts}
              />
            </CollapsibleHeaderSection>

            {/* Full score history */}
            <div className="nw-chart-card" data-testid="id-scores-history">
              <strong>{t("id-scores-history-title")}</strong>
              {visibleScoreHistory.length === 0 ? (
                <span className="field-hint">{t("id-scores-empty")}</span>
              ) : viewMode === "spreadsheet" ? (
                <div className="spreadsheet-section" data-testid="identity-scores-spreadsheet">
                  <SpreadsheetToolbar
                    query={scoreQuery}
                    onQueryChange={setScoreQuery}
                    rowCount={sheetScores.length}
                    totalCount={visibleScoreHistory.length}
                    onCopyTsv={buildScoresTsv}
                    maskAmounts={maskAmounts}
                    testId="identity-scores-sheet-toolbar"
                  >
                    {scoreCols.button}
                  </SpreadsheetToolbar>
                  {scoreCols.panel}
                  <SpreadsheetScrollFrame>
                    <table className="spreadsheet-table" data-spreadsheet-table="identity-scores">
                      <thead>
                        <tr onContextMenu={scoreCols.onHeaderContextMenu}>
                          {scoreCols.visibleIds.map((colId) => {
                            switch (colId) {
                              case "person":
                                return <SortableHeader key={colId} column="person" label={t("id-doc-person")} activeCol={scoreSort.sortCol} direction={scoreSort.sortDir} onSort={scoreSort.toggleSort} className="spreadsheet-col-sticky" />;
                              case "bureau":
                                return <SortableHeader key={colId} column="bureau" label={t("id-score-bureau")} activeCol={scoreSort.sortCol} direction={scoreSort.sortDir} onSort={scoreSort.toggleSort} />;
                              case "score":
                                return <SortableHeader key={colId} column="score" label={t("id-score-value")} activeCol={scoreSort.sortCol} direction={scoreSort.sortDir} onSort={scoreSort.toggleSort} numeric />;
                              case "date":
                                return <SortableHeader key={colId} column="date" label={t("sheet-col-date")} activeCol={scoreSort.sortCol} direction={scoreSort.sortDir} onSort={scoreSort.toggleSort} />;
                              case "notes":
                                return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={scoreSort.sortCol} direction={scoreSort.sortDir} onSort={scoreSort.toggleSort} />;
                              case "actions":
                                return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                              default:
                                return null;
                            }
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {sheetScores.length === 0 ? (
                          <tr>
                            <td colSpan={scoreCols.visibleCount} className="spreadsheet-empty-cell">
                              {t("sheet-empty")}
                            </td>
                          </tr>
                        ) : (
                          sheetScores.map((s) => {
                            const accent = ownerColor(s.person_id);
                            return (
                              <tr
                                key={s.id}
                                className="spreadsheet-row row-owner-bar"
                                style={{ "--owner-accent": accent } as CSSProperties}
                                data-testid={`id-score-row-${s.id}`}
                                onContextMenu={(e) => openScoreContextMenu(e, s)}
                              >
                                {scoreCols.visibleIds.map((colId) => {
                                  switch (colId) {
                                    case "person":
                                      return (
                                        <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-nowrap">
                                          <span className="spreadsheet-owner-cell">
                                            <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                                            <strong>{s.person_name}</strong>
                                          </span>
                                        </td>
                                      );
                                    case "bureau":
                                      return (
                                        <td key={colId} className="spreadsheet-cell-nowrap">{s.bureau}</td>
                                      );
                                    case "score":
                                      return (
                                        <td key={colId} className="spreadsheet-td--num mono-num">
                                          {maskAmounts ? (
                                            <MaskedValue value={String(s.score)} masked className="mono-num" />
                                          ) : (
                                            <span className="score-value-inline">
                                              <strong>{s.score}</strong>
                                              <CreditScoreDeltaBadge
                                                delta={scoreDeltas.get(s.id) ?? null}
                                                testId={`sheet-score-delta-badge-${s.id}`}
                                              />
                                            </span>
                                          )}
                                        </td>
                                      );
                                    case "date":
                                      return (
                                        <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                                          {formatDate(s.recorded_on)}
                                        </td>
                                      );
                                    case "notes":
                                      return (
                                        <td key={colId} className="spreadsheet-cell-truncate" title={s.notes ?? undefined}>
                                          {s.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                                        </td>
                                      );
                                    case "actions":
                                      return (
                                        <td key={colId} className="spreadsheet-td--actions">
                                          <div className="spreadsheet-action-group">
                                            <LedgerWriteButton
                                              type="button"
                                              className="spreadsheet-action-btn"
                                              data-sheet-row-edit="true"
                                              onClick={() => startEditScore(s)}
                                            >
                                              {t("lp-prop-edit-btn")}
                                            </LedgerWriteButton>
                                            <LedgerWriteButton
                                              type="button"
                                              className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                              disabled={scoreBusy}
                                              onClick={() => void handleDeleteScore(s.id)}
                                            >
                                              {t("nw-action-delete")}
                                            </LedgerWriteButton>
                                            <button
                                              type="button"
                                              className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                              title={t("sheet-more-actions")}
                                              aria-label={`${s.person_name} ${s.bureau} ${t("sheet-more-actions")}`}
                                              aria-haspopup="menu"
                                              data-testid={`id-score-sheet-more-${s.id}`}
                                              onClick={(e) => openMenuAtElement(e.currentTarget, buildScoreMenuEntries(s))}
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
                      onContextMenu={(e) => openScoreContextMenu(e, s)}
                    >
                      <div className="inv-card-header">
                        <div className="row-wrap">
                          <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                          <strong>{s.person_name}</strong>
                          <span className="tag-badge">{s.bureau}</span>
                          <MaskedValue
                            value={String(s.score)}
                            masked={maskAmounts}
                            className="mono-num text-strong"
                          />
                          {!maskAmounts && (
                            <CreditScoreDeltaBadge
                              delta={scoreDeltas.get(s.id) ?? null}
                              testId={`score-delta-badge-${s.id}`}
                            />
                          )}
                          <span className="field-hint mono-num">{formatDate(s.recorded_on)}</span>
                          {s.notes && <span className="field-hint">{s.notes}</span>}
                        </div>
                        <div className="btn-row">
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm"
                            onClick={() => startEditScore(s)}
                          >
                            {t("lp-prop-edit-btn")}
                          </LedgerWriteButton>
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={scoreBusy}
                            onClick={() => void handleDeleteScore(s.id)}
                          >
                            {t("nw-action-delete")}
                          </LedgerWriteButton>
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
});
