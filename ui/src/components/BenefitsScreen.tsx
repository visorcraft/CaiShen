import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { BenefitsRecordDto, PersonDto, ViewMode } from "@/ipc/types";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { EmptyState } from "./EmptyState";
import { PersonFilterBar } from "./PersonFilterBar";
import { ScreenHeader } from "./ScreenHeader";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { confirmDeleteAction } from "./formHelpers";
import {
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  ViewModeToggle,
  compareStrings,
  useSheetSort,
} from "./spreadsheet";
import { useScreenActions } from "./useScreenActions";

type BenefitSortCol = "program" | "person" | "username" | "notes";

export interface BenefitsScreenProps {
  client: CaiShenClient;
  benefits: BenefitsRecordDto[];
  people: PersonDto[];
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  confirmBeforeDelete?: boolean;
  lockEpoch?: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const BenefitsScreen = memo(function BenefitsScreen({
  client,
  benefits,
  people,
  viewMode = "boxes",
  onChangeViewMode,
  confirmBeforeDelete = true,
  lockEpoch = 0,
  onDataUpdated,
  onLockedError,
}: BenefitsScreenProps) {
  const { locale, t } = useI18n();
  const { openContextMenu } = useContextMenu();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [filterPersonId, setFilterPersonId] = useState<number | null>(null);
  const [sheetQuery, setSheetQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<BenefitSortCol>("program");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  const [editingBenefitId, setEditingBenefitId] = useState<number | null>(null);
  const [editingBenefitVersion, setEditingBenefitVersion] = useState<number>(1);
  const [benefitPersonId, setBenefitPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [benefitProgram, setBenefitProgram] = useState("");
  const [benefitLoginUrl, setBenefitLoginUrl] = useState("");
  const [benefitLoginUser, setBenefitLoginUser] = useState("");
  const [benefitNotes, setBenefitNotes] = useState("");
  const [benefitBusy, setBenefitBusy] = useState(false);

  useEffect(() => {
    setFilterPersonId(null);
    setSheetQuery("");
    setBanner(null);
    setEditingBenefitId(null);
    setEditingBenefitVersion(1);
    setBenefitProgram("");
    setBenefitLoginUrl("");
    setBenefitLoginUser("");
    setBenefitNotes("");
  }, [lockEpoch]);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === benefitPersonId)) {
      setBenefitPersonId(activePeople[0]!.id);
    }
  }, [activePeople, benefitPersonId]);

  const displayedBenefits = useMemo(
    () =>
      filterPersonId === null
        ? benefits
        : benefits.filter((b) => b.person_id === filterPersonId),
    [benefits, filterPersonId],
  );

  const resetBenefitForm = () => {
    setEditingBenefitId(null);
    setEditingBenefitVersion(1);
    setBenefitProgram("");
    setBenefitLoginUrl("");
    setBenefitLoginUser("");
    setBenefitNotes("");
  };

  const handleSubmitBenefit = async (e: FormEvent) => {
    e.preventDefault();
    if (!benefitPersonId || !benefitProgram.trim()) {
      return;
    }
    setBenefitBusy(true);
    setBanner(null);
    try {
      const saved =
        editingBenefitId !== null
          ? await client.updateBenefitsRecord({
              id: editingBenefitId,
              expected_version: editingBenefitVersion,
              person_id: benefitPersonId,
              program_name: benefitProgram.trim(),
              login_url: benefitLoginUrl.trim() || null,
              login_username: benefitLoginUser.trim() || null,
              notes: benefitNotes.trim() || null,
            })
          : await client.createBenefitsRecord({
              person_id: benefitPersonId,
              program_name: benefitProgram.trim(),
              login_url: benefitLoginUrl.trim() || null,
              login_username: benefitLoginUser.trim() || null,
              notes: benefitNotes.trim() || null,
            });
      resetBenefitForm();
      setBanner({ kind: "success", text: t("ret-benefits-saved", { name: saved.program_name }) });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBenefitBusy(false);
    }
  };

  const startEditBenefit = useCallback((b: BenefitsRecordDto) => {
    setEditingBenefitId(b.id);
    setEditingBenefitVersion(b.version);
    setBenefitPersonId(b.person_id);
    setBenefitProgram(b.program_name);
    setBenefitLoginUrl(b.login_url ?? "");
    setBenefitLoginUser(b.login_username ?? "");
    setBenefitNotes(b.notes ?? "");
  }, []);

  const handleDeleteBenefit = useCallback(
    async (id: number) => {
      if (!confirmDeleteAction(confirmBeforeDelete, t("confirm-delete-prompt"))) {
        return;
      }
      setBanner(null);
      try {
        await client.deleteBenefitsRecord(id);
        if (editingBenefitId === id) {
          resetBenefitForm();
        }
        setBanner({ kind: "success", text: t("ret-benefits-deleted") });
        await onDataUpdated();
      } catch (err) {
        handleError(err);
      }
    },
    [client, confirmBeforeDelete, editingBenefitId, handleError, onDataUpdated, t],
  );

  const openBenefitContextMenu = useCallback(
    (e: ReactMouseEvent, b: BenefitsRecordDto) => {
      const entries: ContextMenuEntry[] = [
        {
          id: "edit",
          label: t("ctx-edit"),
          onSelect: () => startEditBenefit(b),
        },
      ];
      if (b.login_url) {
        const url = b.login_url;
        entries.push({
          id: "open-login",
          label: t("ctx-open-login"),
          onSelect: () => handleOpenLogin(url),
        });
      }
      entries.push({
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          void copyPlainText(`${b.program_name} (${b.person_name})`);
        },
      });
      entries.push({ id: "div-del", kind: "divider" });
      entries.push({
        id: "delete",
        label: t("ctx-delete"),
        danger: true,
        onSelect: () => handleDeleteBenefit(b.id),
      });
      openContextMenu(e, entries);
    },
    [handleDeleteBenefit, handleOpenLogin, openContextMenu, startEditBenefit, t],
  );

  const sheetBenefits = useMemo(() => {
    const q = sheetQuery.trim().toLowerCase();
    const filtered = displayedBenefits.filter((b) => {
      if (!q) return true;
      const hay = [b.program_name, b.person_name, b.login_username ?? "", b.notes ?? ""]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "program":
          cmp = compareStrings(a.program_name, b.program_name, collator);
          break;
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "username":
          cmp = compareStrings(a.login_username, b.login_username, collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.program_name, b.program_name, collator);
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, displayedBenefits, sheetQuery, sortCol, sortDir]);

  const buildBenefitsTsv = useCallback(
    () => ({
      headers: [
        t("sheet-col-program"),
        t("sheet-col-person"),
        t("ret-benefits-login-user"),
        t("sheet-col-notes"),
      ],
      rows: sheetBenefits.map((b) => [
        b.program_name,
        b.person_name,
        (b.login_username ?? "").trim() || dash,
        (b.notes ?? "").trim() || dash,
      ]),
    }),
    [dash, sheetBenefits, t],
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="benefits-screen">
      <ScreenHeader
        title={t("ben-title")}
        subtitle={t("ben-subtitle")}
        actions={
          <div className="row-wrap">
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="benefits-view-mode"
              />
            )}
            <span className="tag-badge" data-testid="benefits-row-count">
              {t("register-row-count", { count: displayedBenefits.length })}
            </span>
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="benefits-banner" />

      {activePeople.length > 0 && (
        <div className="screen-filter-bar">
          <PersonFilterBar
            people={activePeople}
            selectedPersonId={filterPersonId}
            allLabel={t("ag-filter-person-all")}
            ariaLabel={t("ag-filter-person-all")}
            testId="benefits-person-filter"
            onSelectPerson={setFilterPersonId}
          />
        </div>
      )}

      <div className="investments-layout">
        <section
          className="investments-list"
          aria-label={t("ben-title")}
          data-testid="benefits-list"
        >
          {displayedBenefits.length === 0 ? (
            <EmptyState message={t("ret-benefits-empty")} />
          ) : viewMode === "spreadsheet" ? (
            <div className="spreadsheet-section" data-testid="benefits-spreadsheet">
              <SpreadsheetToolbar
                query={sheetQuery}
                onQueryChange={setSheetQuery}
                rowCount={sheetBenefits.length}
                totalCount={displayedBenefits.length}
                onCopyTsv={buildBenefitsTsv}
                testId="benefits-sheet-toolbar"
              />
              <SpreadsheetScrollFrame>
                <table className="spreadsheet-table" data-spreadsheet-table="benefits">
                  <thead>
                    <tr>
                      <SortableHeader
                        column="program"
                        label={t("sheet-col-program")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                        className="spreadsheet-col-sticky"
                      />
                      <SortableHeader
                        column="person"
                        label={t("sheet-col-person")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortableHeader
                        column="username"
                        label={t("ret-benefits-login-user")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <SortableHeader
                        column="notes"
                        label={t("sheet-col-notes")}
                        activeCol={sortCol}
                        direction={sortDir}
                        onSort={toggleSort}
                      />
                      <th scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheetBenefits.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="spreadsheet-empty-cell">
                          {t("sheet-empty")}
                        </td>
                      </tr>
                    ) : (
                      sheetBenefits.map((b) => (
                        <tr
                          key={b.id}
                          className="spreadsheet-row"
                          data-testid={`benefit-row-${b.id}`}
                          onContextMenu={(e) => openBenefitContextMenu(e, b)}
                        >
                          <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                            <button
                              type="button"
                              className="spreadsheet-link-btn"
                              onClick={() => startEditBenefit(b)}
                            >
                              <span className="spreadsheet-name-text">{b.program_name}</span>
                            </button>
                          </td>
                          <td className="spreadsheet-cell-nowrap">{b.person_name}</td>
                          <td className="spreadsheet-cell-nowrap mono-num">
                            {b.login_username || <span className="spreadsheet-muted">{dash}</span>}
                          </td>
                          <td className="spreadsheet-cell-truncate" title={b.notes ?? undefined}>
                            {b.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                          </td>
                          <td className="spreadsheet-td--actions">
                            <div className="spreadsheet-action-group">
                              {b.login_url && (
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn"
                                  onClick={() => void handleOpenLogin(b.login_url!)}
                                >
                                  {t("register-open-login")}
                                </button>
                              )}
                              <button
                                type="button"
                                className="spreadsheet-action-btn"
                                onClick={() => startEditBenefit(b)}
                              >
                                {t("ret-benefits-edit")}
                              </button>
                              <button
                                type="button"
                                className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                onClick={() => void handleDeleteBenefit(b.id)}
                              >
                                {t("ret-benefits-delete")}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </SpreadsheetScrollFrame>
            </div>
          ) : (
            displayedBenefits.map((b) => (
              <article
                key={b.id}
                className="inv-card"
                data-testid={`benefit-row-${b.id}`}
                onContextMenu={(e) => openBenefitContextMenu(e, b)}
              >
                <div className="inv-card-header">
                  <div className="review-card-title-row">
                    <strong>{b.program_name}</strong>
                    <span className="tag-badge">{b.person_name}</span>
                    {b.login_username && (
                      <span className="tag-badge mono-num">{b.login_username}</span>
                    )}
                  </div>
                  <div className="btn-row">
                    {b.login_url && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={() => void handleOpenLogin(b.login_url!)}
                      >
                        {t("register-open-login")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => startEditBenefit(b)}
                    >
                      {t("ret-benefits-edit")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-danger"
                      onClick={() => void handleDeleteBenefit(b.id)}
                    >
                      {t("ret-benefits-delete")}
                    </button>
                  </div>
                </div>
                {b.notes && <div className="field-hint">{b.notes}</div>}
              </article>
            ))
          )}
        </section>

        <aside className="quotes-panel" data-testid="benefits-panel">
          <section className="secret-box" aria-label={t("ret-benefits-title")}>
            <div>
              <strong>{t("ret-benefits-title")}</strong>
              <div className="field-hint">{t("ret-benefits-subtitle")}</div>
            </div>

            {activePeople.length > 0 && (
              <form className="form-grid" onSubmit={(e) => void handleSubmitBenefit(e)}>
                <label className="field">
                  <span className="field-label">{t("ret-benefits-person")}</span>
                  <select
                    aria-label={t("ret-benefits-person")}
                    value={benefitPersonId}
                    onChange={(e) => setBenefitPersonId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">{t("ret-benefits-program")}</span>
                  <input
                    type="text"
                    required
                    aria-label={t("ret-benefits-program")}
                    value={benefitProgram}
                    onChange={(e) => setBenefitProgram(e.target.value)}
                  />
                </label>

                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">{t("ret-benefits-login-url")}</span>
                    <input
                      type="url"
                      aria-label={t("ret-benefits-login-url")}
                      value={benefitLoginUrl}
                      onChange={(e) => setBenefitLoginUrl(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">{t("ret-benefits-login-user")}</span>
                    <input
                      type="text"
                      aria-label={t("ret-benefits-login-user")}
                      value={benefitLoginUser}
                      onChange={(e) => setBenefitLoginUser(e.target.value)}
                    />
                  </label>
                </div>

                <label className="field">
                  <span className="field-label">{t("ret-benefits-notes")}</span>
                  <textarea
                    rows={3}
                    aria-label={t("ret-benefits-notes")}
                    value={benefitNotes}
                    onChange={(e) => setBenefitNotes(e.target.value)}
                  />
                </label>

                <div className="btn-row">
                  <button
                    type="submit"
                    className="btn-primary btn-sm"
                    disabled={benefitBusy || !benefitProgram.trim()}
                  >
                    {editingBenefitId !== null ? t("ret-benefits-save") : t("ret-benefits-add")}
                  </button>
                  {editingBenefitId !== null && (
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      onClick={resetBenefitForm}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                </div>
              </form>
            )}
          </section>
        </aside>
      </div>
    </section>
  );
});
