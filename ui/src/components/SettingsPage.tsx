import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
} from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import {
  getLocaleDisplayName,
  resolveLocale,
  useI18n,
} from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AboutInfoDto,
  BookMode,
  BookStatusDto,
  DeviceSettingsDto,
  ExportableRegistersDto,
  McpInfoDto,
} from "@/ipc/types";
import {
  GREXA_THEMES,
  type DensityMode,
  type ThemeId,
} from "@/themes/themes";
import {
  AboutPages,
  FALLBACK_ABOUT_INFO,
  type AboutSubView,
} from "./AboutPages";
import { BackupExportScreen } from "./BackupExportScreen";
import { TabBar } from "./TabBar";

export type SettingsBladeId =
  | "appearance"
  | "language"
  | "ledger-security"
  | "backup-export"
  | "ai-mcp"
  | "about";

export interface SettingsPageProps {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  unlocked: boolean;
  initialBlade?: SettingsBladeId;
  onBack: () => void;
  // Ledger context when unlocked
  bookStatus?: BookStatusDto;
  bookMode?: BookMode;
  today?: string;
  reportingCurrency?: string;
  isReadOnlyMismatch?: boolean;
  lockEpoch?: number;
  sessionGenRef?: MutableRefObject<number>;
  exportableRegisters?: ExportableRegistersDto;
  onEnsureBackupDataLoaded?: () => Promise<void>;
  onLockBook?: () => void;
  onLaunchSetupWizard?: () => void;
  onLockedError?: () => void;
}

const FALLBACK_MCP_INFO: McpInfoDto = {
  protocol_version: "2025-03-26",
  tool_count: 38,
  resource_count: 12,
  resource_template_count: 12,
  prompt_count: 12,
  remote_mcp_path: "/mcp",
  oauth_discovery_path: "/.well-known/oauth-protected-resource",
  default_scopes: ["ledger:read", "ledger:write"],
  opt_in_scopes: ["ledger:secrets", "ledger:delete", "ledger:admin"],
  stdio_command: "caishen mcp --book /path/to/household.caishen",
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below.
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

export const SettingsPage = memo(function SettingsPage({
  client,
  settings,
  onUpdateSettings,
  unlocked,
  initialBlade = "appearance",
  onBack,
  bookStatus,
  bookMode = "embedded",
  today = "",
  reportingCurrency = "USD",
  isReadOnlyMismatch = false,
  lockEpoch = 0,
  sessionGenRef,
  exportableRegisters,
  onEnsureBackupDataLoaded,
  onLockBook,
  onLaunchSetupWizard,
  onLockedError,
}: SettingsPageProps) {
  const { t, locale, supportedLocales, setLocale, formatDate, formatInt } = useI18n();
  const [activeBlade, setActiveBlade] = useState<SettingsBladeId>(initialBlade);
  const [aboutSubView, setAboutSubView] = useState<AboutSubView>("about");
  const [aboutInfo, setAboutInfo] = useState<AboutInfoDto>(FALLBACK_ABOUT_INFO);
  const [mcpInfo, setMcpInfo] = useState<McpInfoDto>(FALLBACK_MCP_INFO);
  const [savedNoticeVisible, setSavedNoticeVisible] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [mcpClientTab, setMcpClientTab] = useState<"claude" | "chatgpt" | "gemini" | "grok">(
    "claude",
  );
  const themeGridRef = useRef<HTMLDivElement | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setActiveBlade(initialBlade);
    if (initialBlade === "about") {
      setAboutSubView("about");
    }
  }, [initialBlade]);

  // If book locks while viewing an unlocked-only blade, move safely to appearance.
  useEffect(() => {
    if (
      !unlocked &&
      (activeBlade === "ledger-security" ||
        activeBlade === "backup-export" ||
        activeBlade === "ai-mcp")
    ) {
      setActiveBlade("appearance");
    }
  }, [unlocked, activeBlade]);

  // Fetch About metadata (available locked or unlocked).
  useEffect(() => {
    let cancelled = false;
    void client
      .getAboutInfo()
      .then((loaded) => {
        if (!cancelled) {
          setAboutInfo(loaded);
        }
      })
      .catch(() => {
        // Keep built-in fallback metadata.
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // Fetch MCP info when AI & MCP blade is active.
  useEffect(() => {
    if (!unlocked || activeBlade !== "ai-mcp") {
      return;
    }
    let cancelled = false;
    void client
      .getMcpInfo()
      .then((loaded) => {
        if (!cancelled) {
          setMcpInfo(loaded);
        }
      })
      .catch(() => {
        // Keep built-in fallback metadata.
      });
    return () => {
      cancelled = true;
    };
  }, [unlocked, activeBlade, client]);

  // Lazy-load exportable registers when opening Backup & Export blade inside Settings.
  useEffect(() => {
    if (unlocked && activeBlade === "backup-export") {
      void onEnsureBackupDataLoaded?.();
    }
  }, [unlocked, activeBlade, onEnsureBackupDataLoaded]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const flashSaved = useCallback(() => {
    setSavedNoticeVisible(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      setSavedNoticeVisible(false);
      savedTimerRef.current = null;
    }, 1500);
  }, []);

  const updateDeviceSetting = useCallback(
    (patch: Partial<DeviceSettingsDto>) => {
      if (patch.language !== undefined) {
        setLocale(resolveLocale(patch.language));
      }
      onUpdateSettings({ ...settings, ...patch });
      flashSaved();
    },
    [flashSaved, onUpdateSettings, setLocale, settings],
  );

  const handleCopySnippet = async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedTarget(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedTarget(null);
        copyTimerRef.current = null;
      }, 1800);
    }
  };

  const selectedLanguageValue = settings.language === "system" ? "system" : locale;

  const handleThemeSwatchKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const total = GREXA_THEMES.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % total;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + total) % total;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    const cards = themeGridRef.current?.querySelectorAll<HTMLButtonElement>(".theme-card");
    cards?.[nextIndex]?.focus();
  };

  const stdioConfigJson = useMemo(() => {
    const hostedTarget = mcpInfo.hosted_url || bookStatus?.host_url || "";
    const useRemoteStdio = bookMode === "hosted" || mcpInfo.stdio_command.includes("--url");
    if (useRemoteStdio) {
      const urlArg = hostedTarget || "https://ledger.example.com:8443";
      return JSON.stringify(
        {
          mcpServers: {
            caishen: {
              command: "caishen",
              args: ["mcp", "--url", urlArg],
              env: {
                CAISHEN_TOKEN_FILE: "/path/to/caishen-token.txt",
                CAISHEN_CERT_FILE: "/path/to/caishen-ca.pem",
              },
            },
          },
        },
        null,
        2,
      );
    }
    const bookArg = bookStatus?.path || "/path/to/household.caishen";
    return JSON.stringify(
      {
        mcpServers: {
          caishen: {
            command: "caishen",
            args: ["mcp", "--book", bookArg],
            env: {
              CAISHEN_PASSPHRASE_FILE: "/path/to/caishen-passphrase.txt",
            },
          },
        },
      },
      null,
      2,
    );
  }, [
    bookMode,
    bookStatus?.host_url,
    bookStatus?.path,
    mcpInfo.hosted_url,
    mcpInfo.stdio_command,
  ]);

  const remoteBaseUrl = useMemo(() => {
    if (mcpInfo.remote_mcp_url) {
      const pathSuffix = mcpInfo.remote_mcp_path || "/mcp";
      if (mcpInfo.remote_mcp_url.endsWith(pathSuffix)) {
        return mcpInfo.remote_mcp_url.slice(0, -pathSuffix.length).replace(/\/+$/, "");
      }
      return mcpInfo.remote_mcp_url.replace(/\/+$/, "");
    }
    const base = mcpInfo.hosted_url || bookStatus?.host_url || "https://ledger.example.com:8443";
    return base.replace(/\/+$/, "");
  }, [bookStatus?.host_url, mcpInfo.hosted_url, mcpInfo.remote_mcp_path, mcpInfo.remote_mcp_url]);

  const remoteEndpointUrl = useMemo(() => {
    if (mcpInfo.remote_mcp_url) {
      return mcpInfo.remote_mcp_url;
    }
    return `${remoteBaseUrl}${mcpInfo.remote_mcp_path || "/mcp"}`;
  }, [mcpInfo.remote_mcp_path, mcpInfo.remote_mcp_url, remoteBaseUrl]);

  const oauthDiscoveryUrl = useMemo(() => {
    const discPath = mcpInfo.oauth_discovery_path || "/.well-known/oauth-protected-resource";
    return `${remoteBaseUrl}${discPath.startsWith("/") ? discPath : `/${discPath}`}`;
  }, [mcpInfo.oauth_discovery_path, remoteBaseUrl]);

  const remoteConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "caishen-remote": {
              url: remoteEndpointUrl,
              headers: {
                Authorization: "Bearer YOUR_CAISHEN_HOST_TOKEN",
              },
            },
          },
        },
        null,
        2,
      ),
    [remoteEndpointUrl],
  );

  const clientSnippetJson = useMemo(() => {
    if (mcpClientTab === "claude") {
      return stdioConfigJson;
    }
    if (mcpClientTab === "chatgpt") {
      return JSON.stringify(
        {
          name: "CaiShen",
          mcp_server_url: remoteEndpointUrl,
          oauth_discovery_url: oauthDiscoveryUrl,
          default_scopes: mcpInfo.default_scopes ?? ["ledger:read", "ledger:write"],
        },
        null,
        2,
      );
    }
    if (mcpClientTab === "gemini") {
      return JSON.stringify(
        {
          mcpServers: {
            caishen: {
              httpUrl: remoteEndpointUrl,
              headers: {
                Authorization: "Bearer YOUR_CAISHEN_HOST_TOKEN",
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          caishen: {
            transport: "streamable-http",
            url: remoteEndpointUrl,
            oauthDiscovery: oauthDiscoveryUrl,
          },
        },
      },
      null,
      2,
    );
  }, [
    mcpClientTab,
    mcpInfo.default_scopes,
    oauthDiscoveryUrl,
    remoteEndpointUrl,
    stdioConfigJson,
  ]);

  const handleSelectBlade = (blade: SettingsBladeId) => {
    setActiveBlade(blade);
    if (blade === "about") {
      setAboutSubView("about");
    }
  };

  return (
    <div className="settings-shell" data-testid="settings-page">
      <aside className="settings-sidebar" aria-label={t("settings-nav-label")}>
        <div className="settings-sidebar-top">
          <div className="brand-lockup settings-brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={24}
              height={24}
              className="brand-emblem"
            />
            <div className="brand-copy">
              <strong className="settings-brand-title">{t("nav-settings")}</strong>
              <span className="field-hint">{t("app-name")}</span>
            </div>
          </div>
        </div>

        <nav className="settings-blade-nav" aria-label={t("settings-nav-label")}>
          <div className="settings-blade-group">
            <div className="settings-blade-group-label">{t("settings-group-preferences")}</div>
            <button
              type="button"
              className="settings-blade-item"
              aria-current={activeBlade === "appearance" ? "page" : undefined}
              data-testid="settings-blade-appearance"
              onClick={() => handleSelectBlade("appearance")}
            >
              <span>{t("settings-blade-appearance")}</span>
            </button>
            <button
              type="button"
              className="settings-blade-item"
              aria-current={activeBlade === "language" ? "page" : undefined}
              data-testid="settings-blade-language"
              onClick={() => handleSelectBlade("language")}
            >
              <span>{t("settings-blade-language")}</span>
            </button>
          </div>

          {unlocked && (
            <div className="settings-blade-group">
              <div className="settings-blade-group-label">{t("settings-group-ledger")}</div>
              <button
                type="button"
                className="settings-blade-item"
                aria-current={activeBlade === "ledger-security" ? "page" : undefined}
                data-testid="settings-blade-ledger-security"
                onClick={() => handleSelectBlade("ledger-security")}
              >
                <span>{t("settings-blade-ledger-security")}</span>
              </button>
              <button
                type="button"
                className="settings-blade-item"
                aria-current={activeBlade === "backup-export" ? "page" : undefined}
                data-testid="settings-blade-backup-export"
                onClick={() => handleSelectBlade("backup-export")}
              >
                <span>{t("nav-backup-export")}</span>
              </button>
              <button
                type="button"
                className="settings-blade-item"
                aria-current={activeBlade === "ai-mcp" ? "page" : undefined}
                data-testid="settings-blade-ai-mcp"
                onClick={() => handleSelectBlade("ai-mcp")}
              >
                <span>{t("settings-blade-ai-mcp")}</span>
              </button>
            </div>
          )}

          <div className="settings-blade-group">
            <div className="settings-blade-group-label">{t("settings-group-info")}</div>
            <button
              type="button"
              className="settings-blade-item"
              aria-current={activeBlade === "about" ? "page" : undefined}
              data-testid="settings-blade-about"
              onClick={() => handleSelectBlade("about")}
            >
              <span>{t("nav-about")}</span>
            </button>
          </div>
        </nav>

        <div className="settings-sidebar-footer">
          <span className="about-pill mono-num" data-testid="settings-version-pill">
            v{aboutInfo.version}
          </span>
        </div>
      </aside>

      <main className="settings-main">
        <header className="settings-topbar" data-testid="settings-topbar">
          <div className="topbar-actions">
            <button
              type="button"
              className="settings-back-btn"
              data-testid="settings-back-btn"
              onClick={onBack}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>{unlocked ? t("settings-back-to-ledger") : t("settings-back")}</span>
            </button>
          </div>
        </header>
        {activeBlade === "appearance" && (
          <div className="settings-subpage" data-testid="settings-panel-appearance">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-appearance")}</h2>
                <p className="settings-pane-subtitle">{t("settings-subtitle")}</p>
              </div>
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-theme")}</h3>
                  <p className="field-hint">{t("settings-theme-desc")}</p>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="settings-theme-select">
                    {t("settings-theme")}
                  </label>
                  <select
                    id="settings-theme-select"
                    value={settings.theme}
                    onChange={(e) => updateDeviceSetting({ theme: e.target.value as ThemeId })}
                  >
                    {GREXA_THEMES.map((theme) => (
                      <option key={theme.id} value={theme.id}>
                        {t(theme.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>

                <div
                  ref={themeGridRef}
                  className="theme-swatch-grid"
                  role="group"
                  aria-label={t("settings-theme")}
                >
                  {GREXA_THEMES.map((theme, index) => (
                    <button
                      key={theme.id}
                      type="button"
                      className="theme-card"
                      aria-pressed={settings.theme === theme.id}
                      data-theme-choice={theme.id}
                      onClick={() => updateDeviceSetting({ theme: theme.id })}
                      onKeyDown={(e) => handleThemeSwatchKeyDown(index, e)}
                    >
                      <div className="theme-swatch-dots" aria-hidden="true">
                        <span
                          className="theme-swatch-dot"
                          style={{ background: theme.swatch.surface0 }}
                        />
                        <span
                          className="theme-swatch-dot"
                          style={{ background: theme.swatch.surface1 }}
                        />
                        <span
                          className="theme-swatch-dot"
                          style={{ background: theme.swatch.textPrimary }}
                        />
                        <span
                          className="theme-swatch-dot"
                          style={{ background: theme.swatch.accent }}
                        />
                      </div>
                      <span>{t(theme.labelKey)}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-accessibility-title")}</h3>
                  <p className="field-hint">{t("settings-accessibility-desc")}</p>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="settings-density-select">
                    {t("settings-density")}
                  </label>
                  <select
                    id="settings-density-select"
                    value={settings.density}
                    onChange={(e) =>
                      updateDeviceSetting({ density: e.target.value as DensityMode })
                    }
                  >
                    <option value="compact">{t("settings-density-compact")}</option>
                    <option value="normal">{t("settings-density-normal")}</option>
                    <option value="spacious">{t("settings-density-spacious")}</option>
                  </select>
                </div>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={settings.high_contrast}
                    onChange={(e) => updateDeviceSetting({ high_contrast: e.target.checked })}
                  />
                  <span>
                    <strong>{t("settings-high-contrast")}</strong>
                    <div className="field-hint">{t("settings-high-contrast-help")}</div>
                  </span>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={settings.reduced_motion}
                    onChange={(e) => updateDeviceSetting({ reduced_motion: e.target.checked })}
                  />
                  <span>
                    <strong>{t("settings-reduced-motion")}</strong>
                    <div className="field-hint">{t("settings-reduced-motion-help")}</div>
                  </span>
                </label>
              </section>
            </div>
          </div>
        )}

        {activeBlade === "language" && (
          <div className="settings-subpage" data-testid="settings-panel-language">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-language")}</h2>
                <p className="settings-pane-subtitle">{t("settings-language-desc")}</p>
              </div>
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card">
                <div className="field">
                  <label className="field-label" htmlFor="settings-language-select">
                    {t("settings-language")}
                  </label>
                  <select
                    id="settings-language-select"
                    value={selectedLanguageValue}
                    onChange={(e) => updateDeviceSetting({ language: e.target.value })}
                  >
                    <option value="system">{t("settings-language-system")}</option>
                    {supportedLocales.map((code) => (
                      <option key={code} value={code}>
                        {getLocaleDisplayName(code, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              </section>
            </div>
          </div>
        )}

        {unlocked && activeBlade === "ledger-security" && (
          <div className="settings-subpage" data-testid="settings-panel-ledger-security">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-ledger-security")}</h2>
                <p className="settings-pane-subtitle">{t("settings-ledger-security-desc")}</p>
              </div>
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-ledger-status-title")}</h3>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("settings-connection-status")}</span>
                    {bookMode === "hosted" && bookStatus?.host_url ? (
                      <span className="mono-num" data-testid="book-status-hosted">
                        {t("book-status-hosted", { url: bookStatus.host_url })}
                      </span>
                    ) : bookStatus?.path ? (
                      <span className="mono-num" data-testid="settings-book-status-unlocked">
                        {t("book-status-unlocked", { path: bookStatus.path })}
                      </span>
                    ) : (
                      <span className="mono-num">{t("settings-status-unlocked")}</span>
                    )}
                  </div>

                  {today && bookStatus?.time_zone && (
                    <div className="secret-row secret-row--bordered">
                      <span className="field-label">{t("auth-time-zone")}</span>
                      <span className="mono-num" data-testid="settings-book-today">
                        {t("book-status-today", {
                          date: formatDate(today),
                          timeZone: bookStatus.time_zone,
                        })}
                      </span>
                    </div>
                  )}

                  <div className="secret-row secret-row--bordered">
                    <span className="field-label" data-testid="settings-default-currency-label">
                      {t("settings-default-currency")}
                    </span>
                    <span className="mono-num" data-testid="settings-default-currency-value">
                      {t("book-status-reporting", { currency: reportingCurrency })}
                    </span>
                  </div>

                  <div className="secret-row secret-row--bordered">
                    <span className="field-label">{t("settings-autolock-label")}</span>
                    <span className="mono-num" data-testid="settings-autolock-value">
                      {t("book-status-idle", { minutes: bookStatus?.idle_minutes || 5 })}
                    </span>
                  </div>
                </div>
              </section>

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-ledger-actions-title")}</h3>
                  <p className="field-hint">{t("settings-ledger-actions-desc")}</p>
                </div>
                <div className="btn-row">
                  {onLaunchSetupWizard && (
                    <button
                      type="button"
                      disabled={isReadOnlyMismatch}
                      data-testid="settings-launch-wizard-btn"
                      onClick={onLaunchSetupWizard}
                    >
                      {t("settings-launch-wizard")}
                    </button>
                  )}
                  {onLockBook && (
                    <button
                      type="button"
                      className="btn-danger"
                      data-testid="settings-lock-book-btn"
                      onClick={onLockBook}
                    >
                      {t("nav-lock")}
                    </button>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {unlocked && activeBlade === "backup-export" && exportableRegisters && (
          <div className="settings-subpage settings-subpage--backup" data-testid="settings-panel-backup-export">
            <div className="settings-pane-scroll">
              <BackupExportScreen
                client={client}
                exportable={exportableRegisters}
                mode={bookMode}
                readOnly={isReadOnlyMismatch}
                lockEpoch={lockEpoch}
                sessionGenRef={sessionGenRef}
                onLockedError={onLockedError ?? (() => {})}
              />
            </div>
          </div>
        )}

        {unlocked && activeBlade === "ai-mcp" && (
          <div className="settings-subpage" data-testid="settings-panel-ai-mcp">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-ai-mcp")}</h2>
                <p className="settings-pane-subtitle">{t("mcp-subtitle")}</p>
              </div>
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("mcp-overview-title")}</h3>
                  <p className="field-hint">{t("mcp-overview-desc")}</p>
                </div>

                <div className="mcp-stats-grid" data-testid="mcp-stats">
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-protocol-label")}</span>
                    <strong className="mono-num" data-testid="mcp-protocol-version">
                      {mcpInfo.protocol_version}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-tools-label")}</span>
                    <strong className="mono-num" data-testid="mcp-tool-count">
                      {formatInt(mcpInfo.tool_count)}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-resources-label")}</span>
                    <strong className="mono-num" data-testid="mcp-resource-count">
                      {formatInt(mcpInfo.resource_count)}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-templates-label")}</span>
                    <strong className="mono-num" data-testid="mcp-resource-template-count">
                      {formatInt(mcpInfo.resource_template_count ?? 12)}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-prompts-label")}</span>
                    <strong className="mono-num" data-testid="mcp-prompt-count">
                      {formatInt(mcpInfo.prompt_count)}
                    </strong>
                  </div>
                </div>
              </section>

              <section className="settings-card" data-testid="mcp-scopes-card">
                <div className="settings-card-head">
                  <h3>{t("mcp-scopes-title")}</h3>
                  <p className="field-hint">{t("mcp-scopes-desc")}</p>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-scopes-default-label")}</span>
                    <div className="mcp-scopes-row" data-testid="mcp-default-scopes">
                      {(mcpInfo.default_scopes ?? ["ledger:read", "ledger:write"]).map((scope) => (
                        <span key={scope} className="mcp-scope-pill mcp-scope-pill--default">
                          {scope}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="secret-row secret-row--bordered">
                    <span className="field-label">{t("mcp-scopes-optin-label")}</span>
                    <div className="mcp-scopes-row" data-testid="mcp-opt-in-scopes">
                      {(
                        mcpInfo.opt_in_scopes ?? ["ledger:secrets", "ledger:delete", "ledger:admin"]
                      ).map((scope) => (
                        <span key={scope} className="mcp-scope-pill mcp-scope-pill--opt-in">
                          {scope}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <p className="field-hint">{t("mcp-scopes-flags-hint")}</p>
              </section>

              <section className="settings-card" data-testid="mcp-oauth-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-oauth-title")}</h3>
                    <p className="field-hint">{t("mcp-oauth-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    data-testid="mcp-copy-oauth-btn"
                    onClick={() => void handleCopySnippet("oauth", oauthDiscoveryUrl)}
                  >
                    {copiedTarget === "oauth" ? t("about-copied") : t("secret-copy")}
                  </button>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-oauth-discovery-label")}</span>
                    <span className="mono" data-testid="mcp-oauth-discovery-url">
                      {oauthDiscoveryUrl}
                    </span>
                  </div>
                </div>
              </section>

              <section className="settings-card" data-testid="mcp-clients-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-clients-title")}</h3>
                    <p className="field-hint">{t("mcp-clients-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    data-testid="mcp-copy-client-snippet-btn"
                    onClick={() => void handleCopySnippet("client", clientSnippetJson)}
                  >
                    {copiedTarget === "client" ? t("about-copied") : t("mcp-copy-config")}
                  </button>
                </div>

                <TabBar
                  ariaLabel={t("mcp-clients-title")}
                  activeTab={mcpClientTab}
                  tabs={[
                    { id: "claude" as const, label: t("mcp-client-claude"), testId: "mcp-client-tab-claude" },
                    { id: "chatgpt" as const, label: t("mcp-client-chatgpt"), testId: "mcp-client-tab-chatgpt" },
                    { id: "gemini" as const, label: t("mcp-client-gemini"), testId: "mcp-client-tab-gemini" },
                    { id: "grok" as const, label: t("mcp-client-grok"), testId: "mcp-client-tab-grok" },
                  ]}
                  onSelect={setMcpClientTab}
                />

                <pre className="mcp-code-block mono" data-testid="mcp-client-snippet-json">
                  {clientSnippetJson}
                </pre>
              </section>

              <section className="settings-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-remote-title")}</h3>
                    <p className="field-hint">{t("mcp-remote-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    data-testid="mcp-copy-remote-config-btn"
                    onClick={() => void handleCopySnippet("remote", remoteConfigJson)}
                  >
                    {copiedTarget === "remote" ? t("about-copied") : t("mcp-copy-config")}
                  </button>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-endpoint-label")}</span>
                    <span className="mono" data-testid="mcp-remote-endpoint">
                      {remoteEndpointUrl}
                    </span>
                  </div>
                  <div className="secret-row secret-row--bordered">
                    <span className="field-label">{t("mcp-path-label")}</span>
                    <span className="mono" data-testid="mcp-remote-path">
                      {mcpInfo.remote_mcp_path}
                    </span>
                  </div>
                </div>

                <pre className="mcp-code-block mono" data-testid="mcp-remote-config-json">
                  {remoteConfigJson}
                </pre>
              </section>

              <section className="settings-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-stdio-title")}</h3>
                    <p className="field-hint">{t("mcp-stdio-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    data-testid="mcp-copy-stdio-config-btn"
                    onClick={() => void handleCopySnippet("stdio", stdioConfigJson)}
                  >
                    {copiedTarget === "stdio" ? t("about-copied") : t("mcp-copy-config")}
                  </button>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-command-label")}</span>
                    <span className="mono" data-testid="mcp-stdio-command">
                      {mcpInfo.stdio_command}
                    </span>
                  </div>
                </div>

                <pre className="mcp-code-block mono" data-testid="mcp-stdio-config-json">
                  {stdioConfigJson}
                </pre>
              </section>
            </div>
          </div>
        )}

        {activeBlade === "about" && (
          <AboutPages
            client={client}
            info={aboutInfo}
            subView={aboutSubView}
            onChangeSubView={setAboutSubView}
            unlocked={unlocked}
            bookMode={bookMode}
            onLockedError={onLockedError}
          />
        )}
      </main>
    </div>
  );
});
