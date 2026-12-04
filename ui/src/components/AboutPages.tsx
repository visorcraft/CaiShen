import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import {
  buildAcknowledgmentsText,
  buildRuntimeLicensesText,
  buildThirdPartyLicensesText,
  CAISHEN_REPO_URL,
  combineSpdxTexts,
  DEPENDENCY_CREDITS,
  FALLBACK_GPL3_LICENSE_TEXT,
  RUNTIME_COMPONENTS,
} from "@/data/licenses";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { isLockedIpcError, type CaiShenClient } from "@/ipc/client";
import type { AboutInfoDto, BookMode } from "@/ipc/types";
import { TabBar } from "./TabBar";
import { formatShortcut } from "./shortcutFormat";
import { useDialogA11y } from "./useDialogA11y";

export const FALLBACK_ABOUT_INFO: AboutInfoDto = {
  product_name: "CaiShen",
  technical_id: "caishen",
  pronunciation: "cash in",
  origin:
    "The name is the Chinese god of wealth. In Thai, via Teochew, he is ไฉ่ซิงเอี๊ย (Chai Sing Ia), and people call him เทพเจ้าแห่งโชคลาภ, the god of fortune.",
  license: "GPL-3.0-only",
  version: "1.5.1",
  schema_version: 20,
};

export type AboutSubView = "about" | "licenses" | "credits";

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand fallback below.
  }
  try {
    if (typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    }
  } catch {
    return false;
  }
  return false;
}

interface LicenseDialogState {
  title: string;
  subtitle: string;
  body: string;
}

interface LicenseTextDialogProps {
  dialog: LicenseDialogState | null;
  onClose: () => void;
}

const LicenseTextDialog = memo(function LicenseTextDialog({
  dialog,
  onClose,
}: LicenseTextDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useDialogA11y({
    open: dialog !== null,
    containerRef: dialogRef,
    onClose,
  });

  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [dialog]);

  if (!dialog) {
    return null;
  }

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(dialog.body);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="license-dialog-title"
      data-testid="license-text-dialog"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card modal-card--license">
        <div className="modal-header">
          <div>
            <h2 id="license-dialog-title">{dialog.title}</h2>
            <div className="field-hint">{dialog.subtitle}</div>
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn-sm"
              data-testid="license-dialog-copy-btn"
              onClick={() => void handleCopy()}
            >
              {copied ? t("about-copied") : t("licenses-copy")}
            </button>
            <button
              type="button"
              className="btn-sm btn-primary"
              data-testid="license-dialog-close-btn"
              onClick={onClose}
            >
              {t("settings-close")}
            </button>
          </div>
        </div>
        <pre
          className="license-dialog-body mono"
          data-testid="license-dialog-body"
          tabIndex={0}
        >
          {dialog.body}
        </pre>
      </div>
    </div>
  );
});

export interface AboutPagesProps {
  client: CaiShenClient;
  info: AboutInfoDto;
  subView: AboutSubView;
  onChangeSubView: (next: AboutSubView) => void;
  unlocked: boolean;
  bookMode: BookMode;
  onLockedError?: () => void;
  onOpenShortcuts?: () => void;
}

export const ABOUT_HIGHLIGHT_KEYS: readonly StaticMessageId[] = [
  "about-highlights-item-command",
  "about-highlights-item-views",
  "about-highlights-item-insights",
  "about-highlights-item-security",
  "about-highlights-item-themes",
];

export interface AboutShortcutSummaryItem {
  id: string;
  shortcut: string;
  labelKey: StaticMessageId;
}

export const ABOUT_ESSENTIAL_SHORTCUTS: readonly AboutShortcutSummaryItem[] = [
  { id: "palette", shortcut: "Ctrl+J", labelKey: "about-shortcuts-palette" },
  { id: "search", shortcut: "Ctrl+K", labelKey: "about-shortcuts-search" },
  { id: "filter", shortcut: "Ctrl+F", labelKey: "about-shortcuts-filter" },
  { id: "sidebar", shortcut: "Ctrl+B", labelKey: "about-shortcuts-sidebar" },
  { id: "header", shortcut: "Ctrl+Shift+H", labelKey: "screen-header-toggle" },
  { id: "full-sheet-focus", shortcut: "Ctrl+Shift+Z", labelKey: "full-sheet-focus-toggle" },
  { id: "quick-nav", shortcut: "Alt+1..9", labelKey: "about-shortcuts-quick-nav" },
  { id: "drawer-nav", shortcut: "Alt+Up/Down", labelKey: "about-shortcuts-drawer-nav" },
  { id: "undo", shortcut: "Ctrl+Z", labelKey: "about-shortcuts-undo" },
  { id: "mask", shortcut: "Ctrl+Shift+M", labelKey: "about-shortcuts-mask" },
  { id: "lock", shortcut: "Ctrl+Shift+L", labelKey: "about-shortcuts-lock" },
  { id: "help", shortcut: "? / Ctrl+/", labelKey: "about-shortcuts-help" },
];

type LicenseTabIndex = 0 | 1 | 2 | 3;
type EcosystemFilter = "all" | "Rust" | "npm";

export const AboutPages = memo(function AboutPages({
  client,
  info,
  subView,
  onChangeSubView,
  unlocked,
  bookMode,
  onLockedError,
  onOpenShortcuts,
}: AboutPagesProps) {
  const { t } = useI18n();
  const [gplText, setGplText] = useState<string>(FALLBACK_GPL3_LICENSE_TEXT);
  const [licenseDialog, setLicenseDialog] = useState<LicenseDialogState | null>(null);
  const [diagCopied, setDiagCopied] = useState(false);
  const [docCopied, setDocCopied] = useState(false);

  // Licenses sub-view state
  const [licenseTab, setLicenseTab] = useState<LicenseTabIndex>(0);
  const [licenseQuery, setLicenseQuery] = useState("");
  const [wrapLines, setWrapLines] = useState(false);

  // Credits sub-view state
  const [creditsQuery, setCreditsQuery] = useState("");
  const [ecosystemFilter, setEcosystemFilter] = useState<EcosystemFilter>("all");

  const diagTimerRef = useRef<number | null>(null);
  const docTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void client
      .getLicenseText()
      .then((text) => {
        if (!cancelled && text && text.trim().length > 0) {
          setGplText(text);
        }
      })
      .catch(() => {
        // Keep built-in GPL-3.0-only text fallback.
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  useEffect(() => {
    return () => {
      if (diagTimerRef.current !== null) {
        window.clearTimeout(diagTimerRef.current);
      }
      if (docTimerRef.current !== null) {
        window.clearTimeout(docTimerRef.current);
      }
    };
  }, []);

  const thirdPartyText = useMemo(() => buildThirdPartyLicensesText(), []);
  const acknowledgmentsText = useMemo(() => buildAcknowledgmentsText(), []);
  const runtimeText = useMemo(() => buildRuntimeLicensesText(), []);

  const openExternalUrl = useCallback(
    async (url: string) => {
      try {
        await client.openLoginUrl(url);
      } catch (err) {
        if (unlocked && isLockedIpcError(err)) {
          onLockedError?.();
          return;
        }
        if (typeof window !== "undefined" && typeof window.open === "function") {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      }
    },
    [client, onLockedError, unlocked],
  );

  const openGplDialog = useCallback(() => {
    setLicenseDialog({
      title: t("licenses-tab-caishen"),
      subtitle: `${info.product_name} v${info.version} - ${info.license}`,
      body: gplText,
    });
  }, [gplText, info.license, info.product_name, info.version, t]);

  const handleCopyDiagnostics = async () => {
    const platform =
      typeof navigator !== "undefined" && navigator.platform ? navigator.platform : "unknown";
    const block = [
      `Product: ${info.product_name}`,
      `Version: v${info.version}`,
      `Schema: v${info.schema_version}`,
      `License: ${info.license}`,
      `Technical ID: ${info.technical_id}`,
      `Mode: ${bookMode}`,
      `Platform: ${platform}`,
    ].join("\n");
    const ok = await copyTextToClipboard(block);
    if (ok) {
      setDiagCopied(true);
      if (diagTimerRef.current !== null) {
        window.clearTimeout(diagTimerRef.current);
      }
      diagTimerRef.current = window.setTimeout(() => {
        setDiagCopied(false);
        diagTimerRef.current = null;
      }, 1800);
    }
  };

  // Active license document & line filtering
  const activeLicenseDoc = useMemo(() => {
    switch (licenseTab) {
      case 0:
        return {
          title: t("licenses-tab-caishen"),
          subtitle: t("licenses-doc-caishen-sub"),
          text: gplText,
        };
      case 1:
        return {
          title: t("licenses-tab-third-party"),
          subtitle: t("licenses-doc-third-party-sub"),
          text: thirdPartyText,
        };
      case 2:
        return {
          title: t("licenses-tab-acknowledgments"),
          subtitle: t("licenses-doc-acknowledgments-sub"),
          text: acknowledgmentsText,
        };
      case 3:
        return {
          title: t("licenses-tab-runtime"),
          subtitle: t("licenses-doc-runtime-sub"),
          text: runtimeText,
        };
    }
  }, [acknowledgmentsText, gplText, licenseTab, runtimeText, t, thirdPartyText]);

  const licenseViewResult = useMemo(() => {
    const lines = activeLicenseDoc.text.split("\n");
    const q = licenseQuery.trim().toLowerCase();
    if (!q) {
      return {
        displayedText: activeLicenseDoc.text,
        totalLines: lines.length,
        matchCount: null as number | null,
      };
    }
    const matched: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (line.toLowerCase().includes(q)) {
        const lineNo = String(i + 1).padStart(5, " ");
        matched.push(`${lineNo}  ${line}`);
      }
    }
    return {
      displayedText:
        matched.length > 0
          ? matched.join("\n")
          : t("licenses-no-matches", { query: licenseQuery.trim() }),
      totalLines: lines.length,
      matchCount: matched.length,
    };
  }, [activeLicenseDoc.text, licenseQuery, t]);

  const handleCopyActiveDoc = async () => {
    const ok = await copyTextToClipboard(activeLicenseDoc.text);
    if (ok) {
      setDocCopied(true);
      if (docTimerRef.current !== null) {
        window.clearTimeout(docTimerRef.current);
      }
      docTimerRef.current = window.setTimeout(() => {
        setDocCopied(false);
        docTimerRef.current = null;
      }, 1800);
    }
  };

  // Filtered credits list
  const rustCount = useMemo(
    () => DEPENDENCY_CREDITS.filter((d) => d.ecosystem === "Rust").length,
    [],
  );
  const npmCount = useMemo(
    () => DEPENDENCY_CREDITS.filter((d) => d.ecosystem === "npm").length,
    [],
  );

  const filteredDependencies = useMemo(() => {
    const q = creditsQuery.trim().toLowerCase();
    return DEPENDENCY_CREDITS.filter((dep) => {
      if (ecosystemFilter !== "all" && dep.ecosystem !== ecosystemFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        dep.name.toLowerCase().includes(q) ||
        dep.version.toLowerCase().includes(q) ||
        dep.license.toLowerCase().includes(q) ||
        dep.ecosystem.toLowerCase().includes(q)
      );
    });
  }, [creditsQuery, ecosystemFilter]);

  if (subView === "licenses") {
    return (
      <div className="settings-subpage" data-testid="licenses-page">
        <header className="settings-pane-header settings-pane-header--subpage">
          <div className="settings-pane-header-left">
            <button
              type="button"
              className="btn-sm btn-subtle"
              data-testid="licenses-back-btn"
              onClick={() => onChangeSubView("about")}
            >
              {t("licenses-back-to-about")}
            </button>
            <h2 className="settings-pane-title">{t("licenses-title")}</h2>
            <p className="settings-pane-subtitle">{t("licenses-subtitle")}</p>
          </div>
        </header>

        <div className="licenses-body">
          <div className="licenses-tabs-bar">
            <TabBar
              ariaLabel={t("licenses-title")}
              activeTab={String(licenseTab)}
              tabs={[
                { id: "0", label: t("licenses-tab-caishen"), testId: "licenses-tab-0" },
                { id: "1", label: t("licenses-tab-third-party"), testId: "licenses-tab-1" },
                { id: "2", label: t("licenses-tab-acknowledgments"), testId: "licenses-tab-2" },
                { id: "3", label: t("licenses-tab-runtime"), testId: "licenses-tab-3" },
              ]}
              onSelect={(tabId) => {
                setLicenseTab(Number(tabId) as 0 | 1 | 2 | 3);
                setLicenseQuery("");
              }}
            />
            <div className="btn-row">
              <button
                type="button"
                className="btn-sm"
                data-testid="licenses-copy-btn"
                onClick={() => void handleCopyActiveDoc()}
              >
                {docCopied ? t("about-copied") : t("licenses-copy")}
              </button>
              {licenseTab === 0 && (
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="licenses-open-dialog-btn"
                  onClick={openGplDialog}
                >
                  {t("licenses-dialog-btn")}
                </button>
              )}
            </div>
          </div>

          <div className="licenses-meta-row">
            <div>
              <strong className="licenses-doc-title">{activeLicenseDoc.title}</strong>
              <div className="field-hint">{activeLicenseDoc.subtitle}</div>
            </div>
            <span className="mono-num field-hint" data-testid="licenses-line-counter">
              {licenseViewResult.matchCount === null
                ? t("licenses-lines-count", { count: licenseViewResult.totalLines })
                : t("licenses-matches-count", { count: licenseViewResult.matchCount })}
            </span>
          </div>

          <div className="licenses-filter-bar">
            <input
              type="search"
              className="licenses-filter-input"
              aria-label={t("licenses-filter-placeholder")}
              placeholder={t("licenses-filter-placeholder")}
              data-testid="licenses-filter-input"
              data-screen-filter-input="true"
              value={licenseQuery}
              onChange={(e) => setLicenseQuery(e.target.value)}
            />
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={wrapLines}
                data-testid="licenses-wrap-checkbox"
                onChange={(e) => setWrapLines(e.target.checked)}
              />
              <span>{t("licenses-wrap")}</span>
            </label>
            <button
              type="button"
              className="btn-sm btn-subtle"
              disabled={licenseQuery.length === 0}
              data-testid="licenses-clear-btn"
              onClick={() => setLicenseQuery("")}
            >
              {t("licenses-clear")}
            </button>
          </div>

          <pre
            className={`licenses-viewer mono ${wrapLines ? "licenses-viewer--wrap" : ""}`}
            data-testid="licenses-document-viewer"
            tabIndex={0}
          >
            {licenseViewResult.displayedText}
          </pre>
        </div>

        <LicenseTextDialog dialog={licenseDialog} onClose={() => setLicenseDialog(null)} />
      </div>
    );
  }

  if (subView === "credits") {
    return (
      <div className="settings-subpage" data-testid="credits-page">
        <header className="settings-pane-header settings-pane-header--subpage">
          <div className="settings-pane-header-left">
            <button
              type="button"
              className="btn-sm btn-subtle"
              data-testid="credits-back-btn"
              onClick={() => onChangeSubView("about")}
            >
              {t("licenses-back-to-about")}
            </button>
            <h2 className="settings-pane-title">{t("credits-title")}</h2>
            <p className="settings-pane-subtitle" data-testid="credits-summary-counts">
              {t("credits-summary-counts", {
                rustCount,
                npmCount,
                runtimeCount: RUNTIME_COMPONENTS.length,
              })}
            </p>
          </div>
        </header>

        <div className="settings-pane-scroll credits-body">
          <section className="settings-card" data-testid="credits-runtime-card">
            <div className="settings-card-head">
              <h3>{t("credits-runtime-title")}</h3>
              <p className="field-hint">{t("credits-runtime-subtitle")}</p>
            </div>
            <div className="credits-runtime-list">
              {RUNTIME_COMPONENTS.map((comp) => (
                <div key={comp.name} className="credits-runtime-row">
                  <span className="credits-runtime-name">{comp.name}</span>
                  <span className="mono-num credits-license-pill">{comp.license}</span>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      aria-label={`${t("credits-view-license")} - ${comp.name}`}
                      onClick={() =>
                        setLicenseDialog({
                          title: comp.name,
                          subtitle: comp.license,
                          body: combineSpdxTexts(comp.spdx, gplText),
                        })
                      }
                    >
                      {t("credits-view-license")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      aria-label={`${t("credits-open-homepage")} - ${comp.name}`}
                      onClick={() => void openExternalUrl(comp.url)}
                    >
                      {t("credits-open-homepage")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="settings-card credits-deps-card" data-testid="credits-deps-card">
            <div className="row-between">
              <div className="about-micro-heading">{t("credits-deps-heading")}</div>
              <div className="chip-group" role="group" aria-label={t("credits-deps-heading")}>
                {(["all", "Rust", "npm"] as const).map((eco) => (
                  <button
                    key={eco}
                    type="button"
                    className="chip"
                    aria-pressed={ecosystemFilter === eco}
                    data-testid={`credits-eco-${eco.toLowerCase()}`}
                    onClick={() => setEcosystemFilter(eco)}
                  >
                    {eco === "all" ? t("credits-filter-all") : eco}
                  </button>
                ))}
              </div>
            </div>

            <div className="credits-filter-row">
              <input
                type="search"
                className="licenses-filter-input"
                aria-label={t("credits-filter-placeholder")}
                placeholder={t("credits-filter-placeholder")}
                data-testid="credits-filter-input"
                data-screen-filter-input="true"
                value={creditsQuery}
                onChange={(e) => setCreditsQuery(e.target.value)}
              />
              <span className="mono-num field-hint" data-testid="credits-filter-counter">
                {filteredDependencies.length} / {DEPENDENCY_CREDITS.length}
              </span>
            </div>

            <div className="table-wrap credits-table-wrap">
              <table className="data-table credits-table">
                <thead>
                  <tr>
                    <th>{t("credits-col-package")}</th>
                    <th>{t("credits-col-type")}</th>
                    <th>{t("credits-col-version")}</th>
                    <th>{t("credits-col-license")}</th>
                    <th aria-label={t("credits-open-homepage")} />
                  </tr>
                </thead>
                <tbody>
                  {filteredDependencies.length === 0 ? (
                    <tr data-testid="credits-empty-row">
                      <td colSpan={5}>
                        <div>
                          {creditsQuery.trim()
                            ? t("licenses-no-matches", { query: creditsQuery.trim() })
                            : t("settings-search-empty")}
                        </div>
                        <button
                          type="button"
                          className="btn-sm"
                          data-testid="credits-clear-filters-btn"
                          onClick={() => {
                            setCreditsQuery("");
                            setEcosystemFilter("all");
                          }}
                        >
                          {t("review-clear-filters")}
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredDependencies.map((dep) => (
                      <tr key={`${dep.ecosystem}:${dep.name}`}>
                        <td className="mono">{dep.name}</td>
                        <td>
                          <span className="tag-badge">{dep.ecosystem}</span>
                        </td>
                        <td className="mono-num">{dep.version}</td>
                        <td>
                          <button
                            type="button"
                            className="credits-license-btn mono"
                            onClick={() =>
                              setLicenseDialog({
                                title: `${dep.name} (${dep.version})`,
                                subtitle: dep.license,
                                body: combineSpdxTexts(dep.spdx, gplText),
                              })
                            }
                          >
                            {dep.license}
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn-sm btn-subtle"
                            aria-label={`${t("credits-open-homepage")} - ${dep.name}`}
                            onClick={() => void openExternalUrl(dep.url)}
                          >
                            {t("credits-open-homepage")}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <LicenseTextDialog dialog={licenseDialog} onClose={() => setLicenseDialog(null)} />
      </div>
    );
  }

  return (
    <div className="settings-subpage" data-testid="about-page">
      <header className="settings-pane-header">
        <div className="settings-pane-header-left">
          <h2 className="settings-pane-title">{t("about-title")}</h2>
          <p className="settings-pane-subtitle">{t("about-stack-subtitle")}</p>
        </div>
        <button
          type="button"
          className="btn-sm"
          data-testid="about-copy-diagnostics-btn"
          onClick={() => void handleCopyDiagnostics()}
        >
          {diagCopied ? t("about-copied") : t("about-copy-diagnostics")}
        </button>
      </header>

      <div className="settings-pane-scroll about-scroll-body">
        <section className="about-hero-card" data-testid="about-hero-card">
          <div className="about-hero-halo" aria-hidden="true" />
          <div className="about-hero-content">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={112}
              height={112}
              className="about-hero-icon"
            />
            <div className="about-hero-copy">
              <div className="about-hero-wordmark-row">
                <h3 className="about-hero-wordmark">{info.product_name}</h3>
                <span className="field-hint" data-testid="about-pronunciation">
                  {info.product_name} -{" "}
                  {t("about-pronunciation", { pronunciation: info.pronunciation })}
                </span>
              </div>
              <p className="about-hero-tagline">{t("app-tagline")}</p>
              <div className="about-hero-pills">
                <span className="about-pill about-pill--accent mono-num" data-testid="about-version">
                  v{info.version}
                </span>
                <button
                  type="button"
                  className="about-pill about-pill--clickable mono-num"
                  data-testid="about-license"
                  onClick={openGplDialog}
                >
                  {info.license}
                </button>
                <span className="about-pill mono">{t("about-stack-pill")}</span>
                <span className="about-pill mono-num" data-testid="about-schema-version">
                  {t("about-schema-pill", { version: info.schema_version })}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="about-section">
          <div className="about-micro-heading">{t("about-whats-inside")}</div>
          <div className="about-highlights-grid">
            <article className="about-highlight-card">
              <div className="about-highlight-avatar" aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <div>
                <h4 className="about-highlight-title">{t("about-hl-vault-title")}</h4>
                <p className="about-highlight-body">{t("about-hl-vault-body")}</p>
              </div>
            </article>

            <article className="about-highlight-card">
              <div className="about-highlight-avatar" aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                </svg>
              </div>
              <div>
                <h4 className="about-highlight-title">{t("about-hl-ledger-title")}</h4>
                <p className="about-highlight-body">{t("about-hl-ledger-body")}</p>
              </div>
            </article>

            <article className="about-highlight-card">
              <div className="about-highlight-avatar" aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <line x1="8" y1="21" x2="16" y2="21" />
                  <line x1="12" y1="17" x2="12" y2="21" />
                </svg>
              </div>
              <div>
                <h4 className="about-highlight-title">{t("about-hl-hosted-title")}</h4>
                <p className="about-highlight-body">{t("about-hl-hosted-body")}</p>
              </div>
            </article>

            <article className="about-highlight-card">
              <div className="about-highlight-avatar" aria-hidden="true">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
              </div>
              <div>
                <h4 className="about-highlight-title">{t("about-hl-mcp-title")}</h4>
                <p className="about-highlight-body">{t("about-hl-mcp-body")}</p>
              </div>
            </article>
          </div>
        </section>

        <section
          className="settings-card about-highlights-card"
          data-testid="about-highlights-card"
        >
          <div className="settings-card-head">
            <h3>{t("about-highlights-title")}</h3>
            <p className="field-hint">{t("about-highlights-subtitle")}</p>
          </div>
          <ul className="about-highlights-list">
            {ABOUT_HIGHLIGHT_KEYS.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </section>

        <section
          className="settings-card about-shortcuts-card"
          data-testid="about-shortcuts-summary"
        >
          <div className="settings-card-head">
            <h3>{t("about-shortcuts-title")}</h3>
            <p className="field-hint">{t("about-shortcuts-subtitle")}</p>
          </div>
          <div className="about-shortcuts-grid">
            {ABOUT_ESSENTIAL_SHORTCUTS.map((item) => (
              <div key={item.id} className="about-shortcut-row">
                <span className="about-shortcut-label">{t(item.labelKey)}</span>
                <kbd className="about-shortcut-kbd">
                  {formatShortcut(item.shortcut.replace(/\bCtrl\b/g, "Mod"))}
                </kbd>
              </div>
            ))}
          </div>
          {onOpenShortcuts && (
            <div className="about-shortcuts-actions">
              <button
                type="button"
                className="btn-sm"
                data-testid="about-open-shortcuts-btn"
                onClick={onOpenShortcuts}
              >
                {t("about-shortcuts-view-all")}
              </button>
            </div>
          )}
        </section>

        <section className="settings-card about-origin-card" data-testid="about-origin-card">
          <div className="about-origin-row">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={56}
              height={56}
              className="about-origin-tile"
            />
            <div className="about-origin-body">
              <h3>{info.product_name}</h3>
              <p data-testid="about-origin-sentence">{t("about-origin-sentence")}</p>
              <p className="muted-text">{t("about-ledger-note")}</p>
              <div className="about-origin-meta">
                <span className="field-hint">
                  {t("about-technical-id")}:{" "}
                  <strong className="mono" data-testid="about-technical-id">
                    {info.technical_id}
                  </strong>
                </span>
                <span className="field-hint mono">github.com/visorcraft/CaiShen</span>
              </div>
            </div>
            <button
              type="button"
              className="btn-sm"
              data-testid="about-visit-repo-btn"
              onClick={() => void openExternalUrl(CAISHEN_REPO_URL)}
            >
              {t("about-visit-repo")}
            </button>
          </div>
        </section>

        <section className="settings-card" data-testid="about-legal-card">
          <div className="settings-card-head">
            <h3>{t("about-legal-title")}</h3>
            <p className="field-hint">{t("about-legal-subtitle")}</p>
          </div>
          <div className="btn-row">
            <button
              type="button"
              data-testid="about-open-licenses-btn"
              onClick={() => onChangeSubView("licenses")}
            >
              {t("about-btn-licenses")}
            </button>
            <button
              type="button"
              data-testid="about-open-credits-btn"
              onClick={() => onChangeSubView("credits")}
            >
              {t("about-btn-credits")}
            </button>
          </div>
        </section>

        <footer className="about-footer-attribution">
          <span>
            {t("about-footer-built-by")} <strong>VisorCraft</strong> ·{" "}
            {t("about-footer-powered-by")}
          </span>
        </footer>
      </div>

      <LicenseTextDialog dialog={licenseDialog} onClose={() => setLicenseDialog(null)} />
    </div>
  );
});
