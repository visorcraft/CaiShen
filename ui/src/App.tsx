import { useCallback, useEffect, useRef, useState } from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { ScreenErrorBoundary } from "@/hooks/ScreenErrorBoundary";
import { useBookSession } from "@/hooks/useBookSession";
import { useDevicePreferences } from "@/hooks/useDevicePreferences";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { I18nProvider, resolveLocale, useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { defaultClient, type CaiShenClient } from "@/ipc/client";
import type { DeviceSettingsDto, RegisterLayoutDto } from "@/ipc/types";
import { AboutModal } from "./components/AboutModal";
import { AddAccountDialog } from "./components/AddAccountDialog";
import { AddPersonDialog } from "./components/AddPersonDialog";
import { AgendaScreen } from "./components/AgendaScreen";
import { AttachmentsDrawer } from "./components/AttachmentsDrawer";
import { BackupExportScreen } from "./components/BackupExportScreen";
import { BudgetScreen } from "./components/BudgetScreen";
import { CardsCashExtrasScreen } from "./components/CardsCashExtrasScreen";
import { ContributionsScreen } from "./components/ContributionsScreen";
import { CustomColumnsModal } from "./components/CustomColumnsModal";
import { DisconnectedScreen } from "./components/DisconnectedScreen";
import { IdentityScoresScreen } from "./components/IdentityScoresScreen";
import { InsuranceVehiclesScreen } from "./components/InsuranceVehiclesScreen";
import { InvestmentsQuotesScreen } from "./components/InvestmentsQuotesScreen";
import { LoansPropertyScreen } from "./components/LoansPropertyScreen";
import { LockCurtain } from "./components/LockCurtain";
import { LoyaltyScreen } from "./components/LoyaltyScreen";
import { NeedsReviewScreen } from "./components/NeedsReviewScreen";
import { NetWorthScreen } from "./components/NetWorthScreen";
import { RegisterGrid } from "./components/RegisterGrid";
import { RetirementEducationScreen } from "./components/RetirementEducationScreen";
import { RowDetailDrawer } from "./components/RowDetailDrawer";
import { SearchBar } from "./components/SearchBar";
import { QuickAppearanceBar, SettingsModal } from "./components/SettingsModal";
import { TaxScreen } from "./components/TaxScreen";
import { UnlockScreen } from "./components/UnlockScreen";

const SCREEN_NAV_LABEL_KEY: Readonly<Record<ActiveScreen, StaticMessageId>> = {
  "needs-review": "nav-needs-review",
  agenda: "nav-agenda",
  register: "nav-register",
  "net-worth": "nav-net-worth",
  investments: "nav-investments",
  retirement: "nav-retirement",
  "loans-property": "nav-loans-property",
  "insurance-vehicles": "nav-insurance-vehicles",
  "cards-cash": "nav-cards-cash",
  budget: "nav-budget",
  contributions: "nav-contributions",
  tax: "nav-tax",
  loyalty: "nav-loyalty",
  identity: "nav-identity",
  "backup-export": "nav-backup-export",
};

interface AppInnerProps {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onSaveRegisterLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  onFlushSettingsSave: () => void;
}

function AppInner({
  client,
  settings,
  onUpdateSettings,
  onSaveRegisterLayout,
  onFlushSettingsSave,
}: AppInnerProps) {
  const { t, formatDate } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const topbarRef = useRef<HTMLElement | null>(null);

  const session = useBookSession({ client, onFlushSettingsSave });
  const isInteractiveUnlocked =
    session.bookStatus.unlocked && !session.lockCurtain && !session.bookStatus.disconnected;

  const focusGlobalSearch = useCallback(() => {
    const input = topbarRef.current?.querySelector<HTMLInputElement>(
      'input[type="text"], input[type="search"]',
    );
    if (input) {
      input.focus();
      input.select();
    }
  }, []);

  const triggerManualLock = useCallback(() => {
    void session.performLock("manual");
  }, [session.performLock]);

  useGlobalShortcuts({
    enabled: isInteractiveUnlocked,
    onFocusSearch: focusGlobalSearch,
    onLockBook: triggerManualLock,
  });

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const appName = t("app-name");
    if (session.lockCurtain) {
      document.title = `${t("lock-curtain-title")} - ${appName}`;
    } else if (session.bookStatus.disconnected) {
      document.title = `${t("disconnected-title")} - ${appName}`;
    } else if (session.bookStatus.unlocked) {
      document.title = `${t(SCREEN_NAV_LABEL_KEY[session.screen])} - ${appName}`;
    } else {
      document.title = appName;
    }
  }, [session.bookStatus.disconnected, session.bookStatus.unlocked, session.lockCurtain, session.screen, t]);

  if (session.lockCurtain) {
    return (
      <LockCurtain
        reason={session.lockCurtain.reason}
        idleMinutes={session.bookStatus.idle_minutes || 5}
        isMobile={session.isMobile}
        onProceedToUnlock={session.dismissLockCurtain}
      />
    );
  }

  if (session.bookStatus.disconnected) {
    return (
      <>
        <DisconnectedScreen
          hostUrl={session.bookStatus.host_url ?? session.lastHostUrl}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenAbout={() => setAboutOpen(true)}
          onRetry={session.handleRetryDisconnected}
          onChangeHost={session.handleChangeHost}
        />
        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        {aboutOpen && (
          <AboutModal
            open={aboutOpen}
            client={client}
            onClose={() => setAboutOpen(false)}
          />
        )}
      </>
    );
  }

  if (!session.bookStatus.unlocked) {
    return (
      <>
        <UnlockScreen
          client={client}
          initialPath={session.lastPath}
          initialHostUrl={session.bookStatus.host_url ?? session.lastHostUrl}
          isMobile={session.isMobile}
          keychainHasToken={Boolean(session.bookStatus.keychain_has_token)}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenAbout={() => setAboutOpen(true)}
          onKeychainCleared={session.handleKeychainCleared}
          onUnlocked={session.handleBookUnlocked}
        />
        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        {aboutOpen && (
          <AboutModal
            open={aboutOpen}
            client={client}
            onClose={() => setAboutOpen(false)}
          />
        )}
      </>
    );
  }

  const navItems: ReadonlyArray<{
    id: ActiveScreen;
    labelKey: StaticMessageId;
    count?: number;
  }> = [
    { id: "needs-review", labelKey: "nav-needs-review", count: session.reviewData.rows.length },
    { id: "agenda", labelKey: "nav-agenda", count: session.agendaView.items.length },
    { id: "register", labelKey: "nav-register", count: session.accountsView.rows.length },
    {
      id: "net-worth",
      labelKey: "nav-net-worth",
      count: session.netWorthOverview.snapshots.length,
    },
    { id: "investments", labelKey: "nav-investments", count: session.investmentsView.rows.length },
    { id: "retirement", labelKey: "nav-retirement", count: session.retirementView.rows.length },
    {
      id: "loans-property",
      labelKey: "nav-loans-property",
      count: session.loansView.rows.length + session.propertiesView.rows.length,
    },
    {
      id: "insurance-vehicles",
      labelKey: "nav-insurance-vehicles",
      count: session.policies.length + session.vehicles.length,
    },
    {
      id: "cards-cash",
      labelKey: "nav-cards-cash",
      count: session.cardsView.rows.length + session.cashView.rows.length,
    },
    { id: "budget", labelKey: "nav-budget", count: session.budgetView.lines.length },
    {
      id: "contributions",
      labelKey: "nav-contributions",
      count: session.contributionsOverview.entries.length,
    },
    { id: "tax", labelKey: "nav-tax", count: session.taxYears.length },
    { id: "loyalty", labelKey: "nav-loyalty", count: session.loyaltyPrograms.length },
    {
      id: "identity",
      labelKey: "nav-identity",
      count: session.identityDocuments.length + session.latestCreditScores.length,
    },
    { id: "backup-export", labelKey: "nav-backup-export" },
  ];

  const {
    bookStatus,
    screen,
    schemaMismatch,
    isReadOnlyMismatch,
    reportingCurrency,
    reportingScale,
    today,
    isMobile,
    bookMode,
    lockEpoch,
    sessionGenRef,
    selectedRow,
  } = session;

  return (
    <div
      className={`app-shell ${isMobile ? "app-shell--mobile" : ""}`}
      data-mode={bookMode}
      data-mobile={isMobile ? "true" : "false"}
    >
      <aside className="sidebar">
        <div className="brand-block">
          <div className="brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={28}
              height={28}
              className="brand-emblem"
            />
            <div className="brand-copy">
              <h1 className="brand-title">{t("app-name")}</h1>
              <p className="brand-tagline">{t("app-tagline")}</p>
            </div>
          </div>
        </div>

        <nav className="nav-list" aria-label={t("mobile-nav-label")}>
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className="nav-item"
              aria-current={screen === item.id ? "page" : undefined}
              onClick={() => session.navigateToScreen(item.id)}
            >
              <span>{t(item.labelKey)}</span>
              {item.count !== undefined && <span className="nav-count-pill">{item.count}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-section">
          <button
            type="button"
            disabled={isReadOnlyMismatch}
            onClick={() => session.setAddPersonOpen(true)}
          >
            {t("nav-add-person")}
          </button>
          <button
            type="button"
            disabled={isReadOnlyMismatch}
            onClick={() => session.setAddAccountOpen(true)}
          >
            {t("nav-add-account")}
          </button>
        </div>

        <div className="sidebar-section">
          {bookMode === "hosted" && bookStatus.host_url ? (
            <div className="sidebar-meta" data-testid="book-status-hosted">
              {t("book-status-hosted", { url: bookStatus.host_url })}
            </div>
          ) : bookStatus.path ? (
            <div className="sidebar-meta">
              {t("book-status-unlocked", { path: bookStatus.path })}
            </div>
          ) : null}
          {today && bookStatus.time_zone && (
            <div className="sidebar-meta">
              {t("book-status-today", {
                date: formatDate(today),
                timeZone: bookStatus.time_zone,
              })}
            </div>
          )}
          <div className="sidebar-meta">
            {t("book-status-reporting", { currency: reportingCurrency })}
          </div>
          <div className="sidebar-meta">
            {t("book-status-idle", { minutes: bookStatus.idle_minutes || 5 })}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            data-testid="sidebar-about-btn"
            onClick={() => setAboutOpen(true)}
          >
            {t("nav-about")}
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={() => void session.performLock("manual")}
          >
            {t("nav-lock")}
          </button>
        </div>
      </aside>

      <div className="main-pane">
        <header className="topbar" ref={topbarRef}>
          <SearchBar
            client={client}
            lockEpoch={lockEpoch}
            onSelectHit={session.handleSearchHitSelect}
            onLockedError={session.handleLockedError}
          />
          <div className="topbar-actions">
            <QuickAppearanceBar
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onOpenFullSettings={() => setSettingsOpen(true)}
              leadingAction={
                <button
                  type="button"
                  className="utility-standalone-btn"
                  onClick={() => void session.handleManualRefresh()}
                >
                  <svg
                    className="utility-icon"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                  <span>{t("nav-refresh")}</span>
                </button>
              }
            />
          </div>
        </header>

        <main className="content-area">
          {schemaMismatch && (
            <div
              className="banner banner--error"
              role="alert"
              data-testid="schema-mismatch-banner"
            >
              <span>
                {schemaMismatch.upgrade_side === "client"
                  ? t("schema-mismatch-banner-client", {
                      clientVersion: schemaMismatch.client_version,
                      bookVersion: schemaMismatch.book_version,
                    })
                  : t("schema-mismatch-banner-server", {
                      clientVersion: schemaMismatch.client_version,
                      bookVersion: schemaMismatch.book_version,
                    })}
              </span>
            </div>
          )}

          {session.globalError && (
            <div className="banner banner--error" role="alert">
              <span>{session.globalError}</span>
              <button
                type="button"
                className="btn-sm btn-subtle"
                onClick={session.clearGlobalError}
              >
                {t("settings-close")}
              </button>
            </div>
          )}

          <ScreenErrorBoundary
            resetKey={`${screen}:${lockEpoch}`}
            onRetry={() => {
              void session.handleManualRefresh();
            }}
          >
            {screen === "needs-review" ? (
            <NeedsReviewScreen
              client={client}
              data={session.reviewData}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              readOnly={isReadOnlyMismatch}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
              onSelectRow={session.handleSelectRow}
            />
          ) : screen === "agenda" ? (
            <AgendaScreen
              client={client}
              view={session.agendaView}
              people={session.people}
              lastNotificationSync={session.lastNotificationSync}
              onNotificationSynced={session.setLastNotificationSync}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleAgendaDataUpdated}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "net-worth" ? (
            <NetWorthScreen
              client={client}
              overview={session.netWorthOverview}
              people={session.people}
              filter={session.netWorthFilter}
              onFilterChange={session.setNetWorthFilter}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "investments" ? (
            <InvestmentsQuotesScreen
              client={client}
              view={session.investmentsView}
              currencies={session.currencies}
              quotes={session.quotes}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
              onSelectRow={session.handleSelectRow}
            />
          ) : screen === "retirement" ? (
            <RetirementEducationScreen
              client={client}
              view={session.retirementView}
              people={session.people}
              subtypes={session.subtypes}
              benefits={session.benefits}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
              onSelectRow={session.handleSelectRow}
            />
          ) : screen === "loans-property" ? (
            <LoansPropertyScreen
              client={client}
              loansView={session.loansView}
              propertiesView={session.propertiesView}
              people={session.people}
              policies={session.policies}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
              onSelectRow={session.handleSelectRow}
            />
          ) : screen === "insurance-vehicles" ? (
            <InsuranceVehiclesScreen
              client={client}
              policies={session.policies}
              vehicles={session.vehicles}
              people={session.people}
              accounts={session.accountsView.rows}
              properties={session.propertiesView.rows}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "cards-cash" ? (
            <CardsCashExtrasScreen
              client={client}
              cardsView={session.cardsView}
              cashView={session.cashView}
              allAccounts={session.accountsView.rows}
              people={session.people}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
              onSelectRow={session.handleSelectRow}
            />
          ) : screen === "budget" ? (
            <BudgetScreen
              client={client}
              view={session.budgetView}
              year={session.effectiveBudgetYm.year}
              month={session.effectiveBudgetYm.month}
              onChangeMonth={session.handleChangeBudgetMonth}
              people={session.people}
              accounts={session.accountsView.rows}
              properties={session.propertiesView.rows}
              policies={session.policies}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "contributions" ? (
            <ContributionsScreen
              client={client}
              overview={session.contributionsOverview}
              taxYear={session.effectiveContributionYear}
              onChangeTaxYear={session.setContributionTaxYear}
              people={session.people}
              accounts={session.accountsView.rows}
              subtypes={session.subtypes}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "tax" ? (
            <TaxScreen
              client={client}
              taxYears={session.taxYears}
              pinnedLinks={session.pinnedLinks}
              people={session.people}
              accounts={session.accountsView.rows}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "loyalty" ? (
            <LoyaltyScreen
              client={client}
              programs={session.loyaltyPrograms}
              activities={session.loyaltyActivities}
              people={session.people}
              accounts={session.accountsView.rows}
              today={today}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "identity" ? (
            <IdentityScoresScreen
              client={client}
              documents={session.identityDocuments}
              creditScores={session.creditScores}
              latestCreditScores={session.latestCreditScores}
              people={session.people}
              today={today}
              lockEpoch={lockEpoch}
              onDataUpdated={session.handleActiveScreenMutation}
              onLockedError={session.handleLockedError}
            />
          ) : screen === "backup-export" ? (
            <BackupExportScreen
              client={client}
              exportable={session.exportableRegisters}
              mode={bookMode}
              readOnly={isReadOnlyMismatch}
              lockEpoch={lockEpoch}
              sessionGenRef={sessionGenRef}
              onLockedError={session.handleLockedError}
            />
          ) : (
            <RegisterGrid
              client={client}
              registerTab={session.registerTab}
              onRegisterTabChange={session.setRegisterTab}
              view={session.accountsView}
              people={session.people}
              filter={session.filter}
              onFilterChange={session.setFilter}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              density={settings.density}
              savedLayout={settings.register_layouts[`register:${session.registerTab}`]}
              onSaveLayout={onSaveRegisterLayout}
              onDataUpdated={session.handleActiveScreenMutation}
              onBalanceSaved={session.handleRegisterBalanceSaved}
              onUndoApplied={session.handleRegisterUndoApplied}
              onCustomValueSaved={session.handleRegisterCustomValueSaved}
              onLockedError={session.handleLockedError}
              onSelectRow={session.handleSelectRow}
              highlightedRowId={session.highlightedRowId}
              customColumnDefs={session.customColumnDefs}
              customColumnValues={session.customColumnValues}
              attachmentsMeta={session.accountAttachmentsMeta}
              readOnly={isReadOnlyMismatch}
              isMobile={isMobile}
              onOpenCustomColumns={session.handleOpenCustomColumns}
              onOpenAttachments={session.handleOpenAttachments}
            />
            )}
          </ScreenErrorBoundary>
        </main>
      </div>

      {selectedRow && (
        <RowDetailDrawer
          client={client}
          row={selectedRow}
          lockEpoch={lockEpoch}
          attachmentCount={
            session.accountAttachmentsMeta.filter(
              (att) => att.record_table === "account" && att.record_id === selectedRow.id,
            ).length
          }
          onOpenAttachments={session.handleOpenRowAttachmentsFromDrawer}
          onClose={session.clearSelectedRow}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.customColumnsOpen && (
        <CustomColumnsModal
          open={session.customColumnsOpen}
          client={client}
          definitions={session.customColumnDefs}
          onClose={() => session.setCustomColumnsOpen(false)}
          onDataUpdated={session.handleCustomColumnsUpdated}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.attachmentTarget && (
        <AttachmentsDrawer
          client={client}
          target={session.attachmentTarget}
          lockEpoch={lockEpoch}
          sessionGenRef={sessionGenRef}
          onClose={() => session.setAttachmentTarget(null)}
          onDataUpdated={session.handleAttachmentsUpdated}
          onLockedError={session.handleLockedError}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {aboutOpen && (
        <AboutModal
          open={aboutOpen}
          client={client}
          onClose={() => setAboutOpen(false)}
        />
      )}

      {session.addPersonOpen && (
        <AddPersonDialog
          open={session.addPersonOpen}
          client={client}
          onClose={() => session.setAddPersonOpen(false)}
          onCreated={() => {
            void session.handleCoreEntityCreated();
          }}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.addAccountOpen && (
        <AddAccountDialog
          open={session.addAccountOpen}
          client={client}
          people={session.people}
          currencies={session.currencies}
          subtypes={session.subtypes}
          defaultCurrency={reportingCurrency}
          onClose={() => session.setAddAccountOpen(false)}
          onCreated={() => {
            void session.handleCoreEntityCreated();
          }}
          onLockedError={session.handleLockedError}
        />
      )}
    </div>
  );
}

export interface AppProps {
  client?: CaiShenClient;
}

export function App({ client = defaultClient }: AppProps) {
  const {
    settings,
    localeReady,
    updateSettings,
    saveRegisterLayout,
    flushPendingSettingsSave,
  } = useDevicePreferences(client);

  return (
    <I18nProvider initialLocale={localeReady}>
      <SettingsLocaleSync language={settings.language} />
      <AppInner
        client={client}
        settings={settings}
        onUpdateSettings={updateSettings}
        onSaveRegisterLayout={saveRegisterLayout}
        onFlushSettingsSave={flushPendingSettingsSave}
      />
    </I18nProvider>
  );
}

function SettingsLocaleSync({ language }: { language: string }) {
  const { locale, setLocale } = useI18n();
  useEffect(() => {
    const sync = () => {
      const resolved = resolveLocale(language);
      if (resolved !== locale) {
        setLocale(resolved);
      }
    };
    sync();
    if (language !== "system" || typeof window === "undefined") {
      return;
    }
    window.addEventListener("languagechange", sync);
    return () => {
      window.removeEventListener("languagechange", sync);
    };
  }, [language, locale, setLocale]);
  return null;
}

export default App;
