import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import {
  isConflictIpcError,
  isLockedIpcError,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type { EducationCourseDto, EducationCourseStatus } from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "../ContextMenu";
import { computeWeightedGpa } from "../EducationStudentKpiStrip";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { creditsBpsToEditable } from "../formHelpers";
import {
  InlineNotesCell,
  InlineSelectCell,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareNullableNumbers,
  compareStrings,
  useSheetSort,
} from "./SpreadsheetPrimitives";

function formatCreditsBpsTotal(totalBps: bigint): string {
  const isNeg = totalBps < 0n;
  const abs = isNeg ? -totalBps : totalBps;
  const whole = abs / 10_000n;
  const rem = abs % 10_000n;
  const sign = isNeg && abs > 0n ? "-" : "";
  if (rem === 0n) {
    return `${sign}${whole.toString()}.0`;
  }
  const frac = rem.toString().padStart(4, "0").replace(/0+$/, "");
  return `${sign}${whole.toString()}.${frac}`;
}

const COURSE_STATUSES: readonly {
  readonly code: EducationCourseStatus;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "planned", labelKey: "edu-course-status-planned" },
  { code: "in_progress", labelKey: "edu-course-status-in-progress" },
  { code: "completed", labelKey: "edu-course-status-completed" },
  { code: "dropped", labelKey: "edu-course-status-dropped" },
];

type CourseSortCol =
  | "person"
  | "grade_term"
  | "subject"
  | "course"
  | "status"
  | "est_completion"
  | "credits"
  | "grade_mark"
  | "notes";

/**
 * Exportable columns in `buildTsv` order. `null` marks an exported column with no visible
 * counterpart (school name), which is therefore always kept.
 */
const TSV_COLUMN_IDS = [
  "person",
  "course",
  "subject",
  "grade_term",
  null,
  "credits",
  "grade_mark",
  "status",
  "est_completion",
  "notes",
] as const satisfies readonly (CourseSortCol | null)[];

export interface EducationCoursesSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly EducationCourseDto[];
  emptyMessage?: string;
  query?: string;
  onQueryChange?: (next: string) => void;
  today?: string;
  lockEpoch?: number;
  enterAdvancesRow?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditCourse?: (course: EducationCourseDto) => void;
  onDeleteCourse?: (id: number) => void | Promise<void>;
}

export const EducationCoursesSpreadsheet = memo(function EducationCoursesSpreadsheet({
  client,
  rows,
  emptyMessage,
  query: controlledQuery,
  onQueryChange,
  lockEpoch = 0,
  enterAdvancesRow = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditCourse,
  onDeleteCourse,
}: EducationCoursesSpreadsheetProps) {
  const { locale, t, formatDate, formatError } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [queryState, setQueryState] = useState<{ epoch: number; value: string }>({
    epoch: lockEpoch,
    value: "",
  });
  const query =
    controlledQuery !== undefined
      ? controlledQuery
      : queryState.epoch === lockEpoch
        ? queryState.value
        : "";
  const setQuery = useCallback(
    (next: string) => {
      if (onQueryChange) {
        onQueryChange(next);
      } else {
        setQueryState({ epoch: lockEpoch, value: next });
      }
    },
    [lockEpoch, onQueryChange],
  );
  const { sortCol, sortDir, toggleSort } = useSheetSort<CourseSortCol>("person");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const statusOptions = useMemo(
    () => COURSE_STATUSES.map((st) => ({ value: st.code, label: t(st.labelKey) })),
    [t],
  );
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "person", label: t("sheet-col-person"), locked: true },
      { id: "grade_term", label: t("sheet-col-grade-term") },
      { id: "subject", label: t("sheet-col-subject") },
      { id: "course", label: t("sheet-col-course") },
      { id: "status", label: t("sheet-col-status") },
      { id: "est_completion", label: t("sheet-col-est-completion") },
      { id: "credits", label: t("sheet-col-credits") },
      { id: "grade_mark", label: t("edu-course-grade-mark") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("education-courses", columns, lockEpoch);

  const handleStatusChange = useCallback(
    async (course: EducationCourseDto, nextStatus: EducationCourseStatus) => {
      if (nextStatus === course.status) {
        return;
      }
      const startEpoch = lockEpochRef.current;
      try {
        await client.updateEducationCourse(course.id, {
          expected_version: course.version,
          status: nextStatus,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return false;
        }
        await onDataUpdated();
      } catch (err) {
        if (!mountedRef.current || lockEpochRef.current !== startEpoch || isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
          return false;
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const handleSaveNotes = useCallback(
    async (course: EducationCourseDto, nextNotes: string | null) => {
      const startEpoch = lockEpochRef.current;
      try {
        await client.updateEducationCourse(course.id, {
          expected_version: course.version,
          notes: nextNotes,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return false;
        }
        await onDataUpdated();
      } catch (err) {
        if (!mountedRef.current || lockEpochRef.current !== startEpoch || isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
          return false;
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (!q) {
        return true;
      }
      const hay = [
        row.person_name,
        row.grade_or_term ?? "",
        row.subject ?? "",
        row.course_name,
        row.status,
        row.school_name ?? "",
        row.grade_mark ?? "",
        row.notes ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "grade_term":
          cmp = compareStrings(a.grade_or_term, b.grade_or_term, collator);
          break;
        case "subject":
          cmp = compareStrings(a.subject, b.subject, collator);
          break;
        case "course":
          cmp = compareStrings(a.course_name, b.course_name, collator);
          break;
        case "status":
          cmp = compareStrings(a.status, b.status, collator);
          break;
        case "est_completion":
          cmp = compareStrings(
            a.estimated_completion_on ?? a.completed_on,
            b.estimated_completion_on ?? b.completed_on,
            collator,
          );
          break;
        case "credits":
          cmp = compareNullableNumbers(a.credits_bps, b.credits_bps);
          break;
        case "grade_mark":
          cmp = compareStrings(a.grade_mark, b.grade_mark, collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.course_name, b.course_name, collator);
      }
      return cmp * dir;
    });

    return filtered;
  }, [collator, query, rows, sortCol, sortDir]);

  const totalCreditsBps = useMemo(() => {
    let sum = 0n;
    for (const row of visibleRows) {
      if (typeof row.credits_bps === "number" && Number.isFinite(row.credits_bps)) {
        sum += BigInt(Math.round(row.credits_bps));
      }
    }
    return sum;
  }, [visibleRows]);

  const weightedGpa = useMemo(() => computeWeightedGpa(visibleRows), [visibleRows]);

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["credits", "grade_mark"]);

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => colId === null || cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-person"),
          t("sheet-col-course"),
          t("sheet-col-subject"),
          t("sheet-col-grade-term"),
          t("edu-profile-school"),
          t("sheet-col-credits"),
          t("edu-course-grade-mark"),
          t("sheet-col-status"),
          t("sheet-col-est-completion"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const statusMeta = COURSE_STATUSES.find((st) => st.code === row.status);
          const statusLabel = statusMeta ? t(statusMeta.labelKey) : row.status;
          const dateIso = row.estimated_completion_on ?? row.completed_on;
          return [
            row.person_name || dash,
            row.course_name,
            row.subject?.trim() || dash,
            row.grade_or_term?.trim() || dash,
            row.school_name?.trim() || dash,
            creditsBpsToEditable(row.credits_bps) || dash,
            row.grade_mark?.trim() || dash,
            statusLabel,
            dateIso ? formatDate(dateIso) : dash,
            (row.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, t, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="education-courses-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length}
        onCopyTsv={buildTsv}
        testId="edu-courses-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="education-courses">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "person":
                    return <SortableHeader key={colId} column="person" label={t("sheet-col-person")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "grade_term":
                    return <SortableHeader key={colId} column="grade_term" label={t("sheet-col-grade-term")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "subject":
                    return <SortableHeader key={colId} column="subject" label={t("sheet-col-subject")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "course":
                    return <SortableHeader key={colId} column="course" label={t("sheet-col-course")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "status":
                    return <SortableHeader key={colId} column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "est_completion":
                    return <SortableHeader key={colId} column="est_completion" label={t("sheet-col-est-completion")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "credits":
                    return <SortableHeader key={colId} column="credits" label={t("sheet-col-credits")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "grade_mark":
                    return <SortableHeader key={colId} column="grade_mark" label={t("edu-course-grade-mark")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
                  {emptyMessage ?? t("sheet-empty")}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const dateIso = row.estimated_completion_on ?? row.completed_on;
                const creditsDisplay = creditsBpsToEditable(row.credits_bps) || dash;
                const buildMenuEntries = (): ContextMenuEntry[] => {
                  const entries: ContextMenuEntry[] = [];
                  if (onEditCourse) {
                    entries.push({
                      id: "edit",
                      requiresWrite: true,
                      label: t("ctx-edit"),
                      onSelect: () => onEditCourse(row),
                    });
                  }
                  entries.push({
                    id: "copy",
                    label: t("ctx-copy"),
                    onSelect: () => {
                      void copyPlainText(`${row.person_name} - ${row.course_name}`);
                    },
                  });
                  if (onDeleteCourse) {
                    entries.push({ id: "div-del", kind: "divider" });
                    entries.push({
                      id: "delete",
                      requiresWrite: true,
                      label: t("ctx-delete"),
                      danger: true,
                      onSelect: () => onDeleteCourse(row.id),
                    });
                  }
                  return entries;
                };

                return (
                  <tr
                    key={row.id}
                    className="spreadsheet-row"
                    data-testid={`edu-course-sheet-row-${row.id}`}
                    data-search-record={`education_course:${row.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildMenuEntries())}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "person":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-nowrap">
                              {row.person_name || dash}
                            </td>
                          );
                        case "grade_term":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {row.grade_or_term?.trim() || dash}
                            </td>
                          );
                        case "subject":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {row.subject?.trim() || dash}
                            </td>
                          );
                        case "course":
                          return (
                            <td key={colId} className="spreadsheet-cell-name">
                              <LedgerWriteButton
                                type="button"
                                className="spreadsheet-link-btn"
                                data-sheet-row-edit="true"
                                title={t("sheet-edit-row")}
                                onClick={() => onEditCourse?.(row)}
                              >
                                <span className="spreadsheet-name-text">{row.course_name}</span>
                              </LedgerWriteButton>
                            </td>
                          );
                        case "status":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineSelectCell
                                value={row.status}
                                options={statusOptions}
                                ariaLabel={`${row.course_name} ${t("sheet-col-status")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="status"
                                rowIndex={idx}
                                testId={`edu-course-sheet-status-${row.id}`}
                                onSave={(nextStatus) =>
                                  handleStatusChange(row, nextStatus as EducationCourseStatus)
                                }
                              />
                            </td>
                          );
                        case "est_completion":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                              {dateIso ? formatDate(dateIso) : dash}
                            </td>
                          );
                        case "credits":
                          return (
                            <td key={colId} className="spreadsheet-td--num mono-num">{creditsDisplay}</td>
                          );
                        case "grade_mark":
                          return (
                            <td key={colId} className="spreadsheet-td--num mono-num">
                              {row.grade_mark?.trim() || dash}
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={row.notes}
                                ariaLabel={`${row.course_name} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`edu-course-sheet-notes-${row.id}`}
                                onSave={(nextNotes) => handleSaveNotes(row, nextNotes)}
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
                                  aria-label={`${row.course_name} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  title={t("sheet-more-actions")}
                                  data-testid={`edu-course-sheet-more-${row.id}`}
                                  onClick={(e) => openMenuAtElement(e.currentTarget, buildMenuEntries())}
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
            <tfoot className="spreadsheet-tfoot" data-testid="edu-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="edu-courses-sheet-totals">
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
                    case "credits":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="edu-sheet-total-credits"
                        >
                          {formatCreditsBpsTotal(totalCreditsBps)}
                        </td>
                      );
                    case "grade_mark":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="edu-sheet-weighted-gpa"
                        >
                          {weightedGpa.gpaDisplay ?? dash}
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
