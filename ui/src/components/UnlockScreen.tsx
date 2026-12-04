import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { normalizeHostedUrl } from "@/hooks/appDefaults";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { buildTimeZoneOptions } from "@/i18n/format";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import { normalizeIpcError } from "@/ipc/client";
import type {
  BookMode,
  BookStatusDto,
  DeviceSettingsDto,
  IpcErrorPayload,
  PassphraseValidationDto,
  RecentHostedBookDto,
  SavedCredentialsStatusDto,
} from "@/ipc/types";
import { FolderPathInput } from "./FolderPathInput";
import { MIN_PASSPHRASE_CHARS, PassphraseStrengthMeter } from "./PassphraseStrengthMeter";
import { PasswordInput } from "./PasswordInput";
import { QuickAppearanceBar } from "./SettingsModal";
import { StatusBanner } from "./StatusBanner";
import { useConfirmDialog } from "./ConfirmDialog";
import { TabBar, type TabOption } from "./TabBar";

function detectLocalTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      return tz;
    }
  } catch {
    // Fallback below
  }
  return "UTC";
}

function localPassphraseCheck(first: string, second: string): PassphraseValidationDto {
  if (first.length === 0) {
    return { ok: false, error: "empty" };
  }
  if (Array.from(first).length < MIN_PASSPHRASE_CHARS) {
    return { ok: false, error: "too_short" };
  }
  if (first !== second) {
    return { ok: false, error: "mismatch" };
  }
  return { ok: true, error: null };
}

function isHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https:\/\//i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function extractBookBasename(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return "";
  }
  const withoutTrailing = trimmed.replace(/[\\/]+$/, "");
  if (!withoutTrailing || /^[A-Za-z]:$/.test(withoutTrailing)) {
    return trimmed;
  }
  const parts = withoutTrailing.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

export function appendCreateBookSubfolder(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return "";
  }
  const withoutTrailing = trimmed.replace(/[\\/]+$/, "");
  const isWindowsPath =
    (trimmed.includes("\\") && !trimmed.includes("/")) ||
    /^[A-Za-z]:\\|^\\\\/.test(trimmed);
  const sep = isWindowsPath ? "\\" : "/";

  if (withoutTrailing.length > 0 && !/^[A-Za-z]:$/.test(withoutTrailing)) {
    const parts = withoutTrailing.split(/[\\/]/).filter(Boolean);
    const basenameLower = (parts[parts.length - 1] ?? "").toLowerCase();
    if (basenameLower === "caishen" || basenameLower.endsWith(".caishen")) {
      return trimmed;
    }
  }

  if (trimmed.endsWith("/") || trimmed.endsWith("\\")) {
    return `${trimmed}CaiShen`;
  }
  return `${trimmed}${sep}CaiShen`;
}

export interface UnlockScreenProps {
  client: CaiShenClient;
  lockEpoch?: number;
  initialMode?: BookMode;
  initialPath?: string | null;
  initialHostUrl?: string | null;
  isMobile?: boolean;
  keychainHasToken?: boolean;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onRemoveRecentBook?: (bookPath: string) => void;
  onRemoveRecentHostedBook?: (url: string) => void;
  onOpenSettings: () => void;
  onKeychainCleared?: () => void;
  onUnlocked: (status: BookStatusDto, opts?: { newlyCreated?: boolean }) => void;
}

type AuthTabId = "unlock" | "create" | "hosted";

export const UnlockScreen = memo(function UnlockScreen({
  client,
  lockEpoch = 0,
  initialMode,
  initialPath,
  initialHostUrl,
  isMobile = false,
  keychainHasToken = false,
  settings,
  onUpdateSettings,
  onRemoveRecentBook,
  onRemoveRecentHostedBook,
  onOpenSettings,
  onKeychainCleared,
  onUnlocked,
}: UnlockScreenProps) {
  const { t, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const startsHosted =
    isMobile || initialMode === "hosted" ||
    (initialMode !== "embedded" && settings.last_opened_mode === "hosted");
  const [tab, setTab] = useState<AuthTabId>(startsHosted ? "hosted" : "unlock");
  const [showMobileManualConnect, setShowMobileManualConnect] = useState(
    !keychainHasToken,
  );
  const recentBooks = useMemo(
    () => settings.recent_books ?? [],
    [settings.recent_books],
  );
  const recentHostedBooks = useMemo(
    () => settings.recent_hosted_books ?? [],
    [settings.recent_hosted_books],
  );
  const defaultHostUrl = initialHostUrl || (!isMobile ? recentHostedBooks[0]?.url : "") || "";
  const defaultHostedTarget = normalizeHostedUrl(defaultHostUrl);
  const defaultHostedBook = recentHostedBooks.find((entry) => entry.url === defaultHostedTarget);
  const defaultUnlockPath = (initialPath && initialPath.trim()) || recentBooks[0] || "";

  const [unlockPath, setUnlockPath] = useState(defaultUnlockPath);
  const [createPath, setCreatePath] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const [showSecretInput, setShowSecretInput] = useState(false);
  const [acknowledgedLoss, setAcknowledgedLoss] = useState(false);
  const [timeZone, setTimeZone] = useState<string>(() => detectLocalTimeZone());
  const [validation, setValidation] = useState<PassphraseValidationDto>(() =>
    localPassphraseCheck("", ""),
  );

  // Hosted connect state (token only - NEVER book passphrase)
  const [hostUrl, setHostUrl] = useState(defaultHostUrl);
  const [hostToken, setHostToken] = useState("");
  const prevLockEpochRef = useRef(lockEpoch);
  const credentialActionBusyRef = useRef(false);
  useLayoutEffect(() => {
    if (prevLockEpochRef.current !== lockEpoch) {
      prevLockEpochRef.current = lockEpoch;
      setPassphrase("");
      setConfirmed("");
      setHostToken("");
      setShowSecretInput(false);
    }
  }, [lockEpoch]);
  const [trustedCertPem, setTrustedCertPem] = useState(defaultHostedBook?.trusted_cert_pem ?? "");
  const [trustPublicRoots, setTrustPublicRoots] = useState(defaultHostedBook?.trust_public_roots ?? false);
  const [saveToKeychain, setSaveToKeychain] = useState(true);

  const [savedCredentials, setSavedCredentials] = useState<SavedCredentialsStatusDto>();
  const [credentialRevision, setCredentialRevision] = useState(0);
  const [passphraseChoice, setPassphraseChoice] = useState<{ target: string; checked: boolean }>();
  const [tokenChoice, setTokenChoice] = useState<{ target: string; checked: boolean }>();
  const unlockTarget = unlockPath.trim();
  const hostedTarget = normalizeHostedUrl(hostUrl);
  const candidatePaths = useMemo(
    () => [...new Set([unlockTarget, ...recentBooks])].filter(Boolean),
    [unlockTarget, recentBooks],
  );
  const candidateHostUrls = useMemo(
    () => [...new Set([hostedTarget, ...recentHostedBooks.map((entry) => entry.url)])].filter(Boolean),
    [hostedTarget, recentHostedBooks],
  );
  const keyringAvailable = !isMobile && savedCredentials?.available === true;
  const savedBookPaths = new Set(keyringAvailable ? savedCredentials?.saved_book_paths : []);
  const savedHostUrls = new Set(keyringAvailable ? savedCredentials?.saved_host_urls : []);
  const rememberPassphrase = keyringAvailable && (
    passphraseChoice?.target === unlockTarget ? passphraseChoice.checked : savedBookPaths.has(unlockTarget)
  );
  const rememberHostedToken = keyringAvailable && (
    tokenChoice?.target === hostedTarget ? tokenChoice.checked : savedHostUrls.has(hostedTarget)
  );

  useEffect(() => {
    if (isMobile) {
      return;
    }
    let cancelled = false;
    void client.savedCredentialsStatus(candidatePaths, candidateHostUrls).then((status) => {
      if (!cancelled) {
        setSavedCredentials(status);
      }
    }).catch(() => {
      if (!cancelled) {
        setSavedCredentials(undefined);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [candidatePaths, candidateHostUrls, client, credentialRevision, isMobile]);

  const [submitting, setSubmitting] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [errorPayload, setErrorPayload] = useState<IpcErrorPayload | null>(null);
  const unlockPathDirtyRef = useRef(false);
  const tabDirtyRef = useRef(false);
  const hostUrlDirtyRef = useRef(false);
  const formDirtyRef = useRef(false);
  const hostedTokenInputRef = useRef<HTMLInputElement | null>(null);
  const focusRecentRef = useRef<"unlock" | "hosted" | null>(null);
  const unlockPathInputRef = useRef<HTMLInputElement | null>(null);
  const unlockPassphraseInputRef = useRef<HTMLInputElement | null>(null);
  const unlockFormRef = useRef<HTMLFormElement | null>(null);
  const createPathInputRef = useRef<HTMLInputElement | null>(null);
  const recentBookButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mountedRef = useRef(true);
  const tabRef = useRef<AuthTabId>(tab);
  const pendingUnlockRefocusRef = useRef(false);
  const unlockSubmitGenRef = useRef(0);
  tabRef.current = tab;

  // Populate unlockPath cleanly when device settings hydrate with recent_books
  // before the user has edited the field.
  useEffect(() => {
    if (
      !unlockPathDirtyRef.current &&
      unlockPath.trim().length === 0 &&
      defaultUnlockPath.length > 0
    ) {
      setUnlockPath(defaultUnlockPath);
    }
  }, [defaultUnlockPath, unlockPath]);

  // Auto-focus passphrase on Open-book mode when a book path is already prefilled
  // on mount (e.g. waking from lock curtain or launching with recent_books loaded).
  useEffect(() => {
    if (!isMobile && defaultUnlockPath.length > 0) {
      unlockPassphraseInputRef.current?.focus();
    }
    // Intentionally run once on mount so async hydration does not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (hostUrlDirtyRef.current || formDirtyRef.current) {
      return;
    }
    setHostUrl(defaultHostUrl);
    setTrustPublicRoots(defaultHostedBook?.trust_public_roots ?? false);
    setTrustedCertPem(defaultHostedBook?.trusted_cert_pem ?? "");
    if (
      !tabDirtyRef.current &&
      startsHosted &&
      (isMobile || initialMode === "hosted" || recentHostedBooks.length > 0)
    ) {
      setTab("hosted");
    }
  }, [defaultHostUrl, defaultHostedBook, initialMode, isMobile, recentHostedBooks, startsHosted]);

  useEffect(() => {
    if (tab === "hosted" && hostUrl && !hostUrlDirtyRef.current && !formDirtyRef.current) {
      hostedTokenInputRef.current?.focus();
    }
  }, [tab, hostUrl]);

  useEffect(() => {
    if (focusRecentRef.current === tab) {
      focusRecentRef.current = null;
      const input = tab === "hosted" ? hostedTokenInputRef : unlockPassphraseInputRef;
      input.current?.focus();
    }
  }, [tab]);

  useEffect(() => {
    if (isMobile) {
      setTab("hosted");
      setSaveToKeychain(true);
    }
  }, [isMobile]);

  useEffect(() => {
    setShowMobileManualConnect(!keychainHasToken);
  }, [keychainHasToken]);

  useEffect(() => {
    if (tab !== "create") {
      return;
    }
    const local = localPassphraseCheck(passphrase, confirmed);
    setValidation(local);

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void client
        .validatePassphrase(passphrase, confirmed)
        .then((res) => {
          if (!cancelled) {
            setValidation(res);
          }
        })
        .catch(() => {
          // Keep local validation result if transport check is unavailable.
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, passphrase, confirmed, client]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      unlockSubmitGenRef.current += 1;
      pendingUnlockRefocusRef.current = false;
    };
  }, []);

  // After a failed Open, return focus to the passphrase field once submitting
  // settles, unless the user already moved to another tab or control.
  useEffect(() => {
    if (submitting || !pendingUnlockRefocusRef.current) {
      return;
    }
    pendingUnlockRefocusRef.current = false;
    if (isMobile || tab !== "unlock") {
      return;
    }
    const input = unlockPassphraseInputRef.current;
    if (!input || input.disabled) {
      return;
    }
    const active = document.activeElement;
    const focusStillInUnlockForm = unlockFormRef.current?.contains(active) ?? false;
    if (
      active === document.body ||
      active === null ||
      active === input ||
      focusStillInUnlockForm
    ) {
      input.focus();
    }
  }, [submitting, tab, isMobile, errorPayload]);

  const timeZoneOptions = useMemo(() => buildTimeZoneOptions([timeZone]), [timeZone]);

  const authTabs = useMemo<readonly TabOption<AuthTabId>[]>(
    () => [
      { id: "unlock", label: t("auth-tab-unlock") },
      { id: "create", label: t("auth-tab-create") },
      { id: "hosted", label: t("auth-tab-hosted"), testId: "auth-tab-hosted" },
    ],
    [t],
  );

  const canCreate =
    !submitting &&
    createPath.trim().length > 0 &&
    validation.ok &&
    acknowledgedLoss;

  const canUnlock = !submitting && unlockPath.trim().length > 0 && passphrase.length > 0;

  const hostUrlTrimmed = hostUrl.trim();
  const hostSchemeInsecure =
    hostUrlTrimmed.length > 0 && !isHttpsUrl(hostUrlTrimmed);
  const canConnectHosted =
    !submitting &&
    isHttpsUrl(hostUrlTrimmed) &&
    hostToken.trim().length > 0 &&
    (trustPublicRoots || trustedCertPem.trim().length > 0);

  const clearError = () => {
    setErrorPayload(null);
  };

  const clearPassphrases = () => {
    setPassphrase("");
    setConfirmed("");
    setHostToken("");
    setShowSecretInput(false);
  };

  const handleTabSelect = (nextTab: AuthTabId) => {
    tabDirtyRef.current = true;
    tabRef.current = nextTab;
    unlockSubmitGenRef.current += 1;
    pendingUnlockRefocusRef.current = false;
    setTab(nextTab);
    if (nextTab === "hosted" && tab !== "hosted" && !hostUrlDirtyRef.current) {
      setHostUrl(defaultHostUrl);
      setTrustPublicRoots(defaultHostedBook?.trust_public_roots ?? false);
      setTrustedCertPem(defaultHostedBook?.trusted_cert_pem ?? "");
      if (defaultHostUrl) {
        focusRecentRef.current = "hosted";
      }
    }
    setErrorPayload(null);
    clearPassphrases();
  };

  const handleUnlockPathChange = (nextVal: string) => {
    unlockPathDirtyRef.current = true;
    setUnlockPath(nextVal);
    clearError();
  };

  const handleCreatePathChange = (nextVal: string) => {
    setCreatePath(nextVal);
    clearError();
  };

  const handlePassphraseChange = (nextVal: string) => {
    setPassphrase(nextVal);
    clearError();
  };

  const handleConfirmedChange = (nextVal: string) => {
    setConfirmed(nextVal);
    clearError();
  };

  const localRecents = recentBooks.map((target) => ({ kind: "local" as const, target }));
  const hostedRecents = recentHostedBooks.map((book) => ({
    kind: "hosted" as const, target: book.url, book,
  }));
  const recentLedgers = tab === "hosted" || settings.last_opened_mode === "hosted"
    ? [...hostedRecents, ...localRecents]
    : [...localRecents, ...hostedRecents];

  const handleSelectRecentBook = (bookPath: string) => {
    handleTabSelect("unlock");
    unlockPathDirtyRef.current = true;
    setUnlockPath(bookPath);
    setPassphraseChoice(undefined);
    if (tab === "unlock") {
      unlockPassphraseInputRef.current?.focus();
    } else {
      focusRecentRef.current = "unlock";
    }
  };

  const handleSelectRecentHostedBook = (book: RecentHostedBookDto) => {
    hostUrlDirtyRef.current = true;
    handleTabSelect("hosted");
    setHostUrl(book.url);
    setTrustPublicRoots(book.trust_public_roots);
    setTrustedCertPem(book.trusted_cert_pem ?? "");
    setTokenChoice(undefined);
    if (tab === "hosted") {
      hostedTokenInputRef.current?.focus();
    } else {
      focusRecentRef.current = "hosted";
    }
  };

  const handleRecentBookKeyDown = (
    e: KeyboardEvent<HTMLButtonElement>,
    idx: number,
    select: () => void,
  ) => {
    const count = recentLedgers.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      recentBookButtonRefs.current[(idx + 1) % count]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      recentBookButtonRefs.current[(idx - 1 + count) % count]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      recentBookButtonRefs.current[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      recentBookButtonRefs.current[count - 1]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      select();
    }
  };

  const handleRemoveRecentBook = (bookPath: string) => {
    const nextRecent = recentBooks.filter((entry) => entry !== bookPath);
    if (onRemoveRecentBook) {
      onRemoveRecentBook(bookPath);
    } else {
      onUpdateSettings({
        ...settings,
        recent_books: nextRecent,
      });
    }
    if (unlockPath.trim() === bookPath) {
      unlockPathDirtyRef.current = true;
      setUnlockPath(nextRecent[0] ?? "");
    }
  };

  const handleRemoveRecentHostedBook = (url: string) => {
    hostUrlDirtyRef.current = true;
    if (onRemoveRecentHostedBook) {
      onRemoveRecentHostedBook(url);
    } else {
      onUpdateSettings({
        ...settings,
        recent_hosted_books: recentHostedBooks.filter((entry) => entry.url !== url),
      });
    }
  };

  const handleHostUrlChange = (value: string) => {
    hostUrlDirtyRef.current = true;
    const nextTarget = normalizeHostedUrl(value);
    if (!isMobile && hostedTarget !== nextTarget) {
      const recent = recentHostedBooks.find((entry) => entry.url === nextTarget);
      if (recent || recentHostedBooks.some((entry) => entry.url === hostedTarget)) {
        setTrustPublicRoots(recent?.trust_public_roots ?? false);
        setTrustedCertPem(recent?.trusted_cert_pem ?? "");
      }
    }
    setHostUrl(value);
    clearError();
  };

  const handleBrowseDirectory = async (mode: "open" | "create") => {
    if (browsing || submitting) {
      return;
    }
    formDirtyRef.current = true;
    setBrowsing(true);
    try {
      const currentPath = mode === "open" ? unlockPath.trim() : createPath.trim();
      const picked = await client.pickBookDirectory(mode, currentPath || null);
      if (picked && picked.trim().length > 0) {
        const resolved = mode === "create" ? appendCreateBookSubfolder(picked) : picked;
        if (mode === "open") {
          unlockPathDirtyRef.current = true;
          setUnlockPath(resolved);
        } else {
          setCreatePath(resolved);
        }
        setErrorPayload(null);
        const inputEl =
          mode === "open" ? unlockPathInputRef.current : createPathInputRef.current;
        if (inputEl) {
          inputEl.focus();
          const len = resolved.length;
          inputEl.setSelectionRange(len, len);
        }
      }
    } catch {
      // Leave existing editable path intact if native dialog is unavailable.
    } finally {
      setBrowsing(false);
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canCreate) {
      return;
    }
    setSubmitting(true);
    setErrorPayload(null);
    const reqPath = createPath.trim();
    const first = passphrase;
    const second = confirmed;
    clearPassphrases();

    try {
      const status = await client.createBook({
        path: reqPath,
        passphrase: first,
        confirmed: second,
        acknowledged_loss: acknowledgedLoss,
        time_zone: timeZone,
      });
      setAcknowledgedLoss(false);
      onUnlocked(status, { newlyCreated: true });
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorPayload({ code: ipcErr.code, details: ipcErr.details });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canUnlock) {
      return;
    }
    const submitGen = ++unlockSubmitGenRef.current;
    const activeAtSubmit = document.activeElement;
    const activeBeforeSubmit =
      activeAtSubmit === document.body ||
      activeAtSubmit === null ||
      activeAtSubmit === unlockPassphraseInputRef.current ||
      (unlockFormRef.current?.contains(activeAtSubmit) ?? false);
    setSubmitting(true);
    setErrorPayload(null);
    const reqPath = unlockPath.trim();
    const secret = passphrase;
    clearPassphrases();

    try {
      const status = await client.openBook({
        path: reqPath,
        passphrase: secret,
        remember_passphrase: rememberPassphrase,
      });
      if (mountedRef.current) {
        onUnlocked(status);
      }
    } catch (err) {
      if (!mountedRef.current || submitGen !== unlockSubmitGenRef.current) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      setErrorPayload({ code: ipcErr.code, details: ipcErr.details });
      if (activeBeforeSubmit && !isMobile && tabRef.current === "unlock") {
        pendingUnlockRefocusRef.current = true;
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleConnectHostedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUrl = hostUrl.trim();
    if (!isHttpsUrl(trimmedUrl)) {
      setErrorPayload({ code: "insecure_scheme" });
      return;
    }
    if (!canConnectHosted) {
      return;
    }
    setSubmitting(true);
    setErrorPayload(null);
    const token = hostToken.trim();
    const certPem = trustedCertPem.trim();
    setHostToken("");
    setShowSecretInput(false);

    try {
      const status = await client.connectHosted({
        url: trimmedUrl,
        token,
        trusted_cert_pem: certPem,
        trust_public_roots: trustPublicRoots,
        save_to_keychain: isMobile ? saveToKeychain : rememberHostedToken,
      });
      onUnlocked(status);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorPayload({ code: ipcErr.code, details: ipcErr.details });
    } finally {
      setSubmitting(false);
    }
  };

  const runSavedCredentialAction = async (action: () => Promise<void>) => {
    if (submitting) {
      return;
    }
    const currentTab = tab;
    setSubmitting(true);
    setErrorPayload(null);
    try {
      await action();
    } catch (err) {
      if (mountedRef.current && tabRef.current === currentTab) {
        const ipcErr = normalizeIpcError(err);
        setErrorPayload({ code: ipcErr.code, details: ipcErr.details });
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false);
        setCredentialRevision((revision) => revision + 1);
      }
    }
  };

  const handleSavedUnlock = () => runSavedCredentialAction(async () => {
    clearPassphrases();
    const status = await client.unlockSavedBook(unlockTarget);
    if (mountedRef.current) {
      onUnlocked(status);
    }
  });

  const handleSavedConnect = () => runSavedCredentialAction(async () => {
    clearPassphrases();
    const status = await client.connectSavedHosted({
      url: hostedTarget,
      trusted_cert_pem: trustedCertPem.trim(),
      trust_public_roots: trustPublicRoots,
    });
    if (mountedRef.current) {
      onUnlocked(status);
    }
  });

  const handleForgetCredential = async (kind: "local" | "hosted", target: string) => {
    if (submitting || credentialActionBusyRef.current) {
      return;
    }
    credentialActionBusyRef.current = true;
    let ok = false;
    try {
      const displayTarget = kind === "local" ? extractBookBasename(target) || target : target;
      ok = await confirm({
        title: t(kind === "local" ? "confirm-forget-book-title" : "confirm-forget-hosted-title"),
        message: t(
          kind === "local" ? "confirm-forget-book-prompt" : "confirm-forget-hosted-prompt",
          { target: displayTarget },
        ),
        confirmLabel: t(kind === "local" ? "auth-forget-saved-book" : "auth-forget-saved-hosted"),
        danger: true,
        respectDeleteSetting: false,
      });
      if (!ok || !mountedRef.current) {
        return;
      }
      await runSavedCredentialAction(async () => {
        await client.forgetSavedCredential(kind, target);
        if (mountedRef.current) {
          if (kind === "local") {
            setPassphraseChoice({ target, checked: false });
          } else {
            setTokenChoice({ target, checked: false });
          }
        }
      });
    } finally {
      credentialActionBusyRef.current = false;
    }
  };

  const handleMobileKeychainUnlock = async () => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorPayload(null);
    try {
      // Explicit OS unlock prompt happens natively in the OS keychain backend.
      const status = await client.unlockFromKeychain();
      onUnlocked(status);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorPayload({ code: ipcErr.code, details: ipcErr.details });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearKeychain = async () => {
    if (submitting || credentialActionBusyRef.current) {
      return;
    }
    credentialActionBusyRef.current = true;
    try {
      const ok = await confirm({
        title: t("confirm-forget-keychain-title"),
        message: t("confirm-forget-keychain-prompt"),
        confirmLabel: t("auth-mobile-clear-keychain"),
        danger: true,
        respectDeleteSetting: false,
      });
      if (!ok || !mountedRef.current) {
        return;
      }
      setSubmitting(true);
      setErrorPayload(null);
      try {
        await client.clearMobileKeychainToken();
        if (!mountedRef.current) {
          return;
        }
        setShowMobileManualConnect(true);
        onKeychainCleared?.();
      } catch (err) {
        if (mountedRef.current) {
          const ipcErr = normalizeIpcError(err);
          setErrorPayload({ code: ipcErr.code, details: ipcErr.details });
        }
      } finally {
        if (mountedRef.current) {
          setSubmitting(false);
        }
      }
    } finally {
      credentialActionBusyRef.current = false;
    }
  };

  const errorBanner = errorPayload
    ? { kind: "error" as const, text: formatError(errorPayload.code, errorPayload.details) }
    : null;

  return (
    <div className="auth-page" data-testid={isMobile ? "mobile-unlock-screen" : "unlock-screen"}>
      <header className="auth-topbar">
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
            <div className="brand-tagline">{t("app-tagline")}</div>
          </div>
        </div>
        {onOpenSettings && <QuickAppearanceBar onOpenFullSettings={onOpenSettings} />}
      </header>

      <main className="auth-center">
        <section
          className="auth-card"
          onChangeCapture={() => { formDirtyRef.current = true; }}
        >
          {!isMobile ? (
            <TabBar
              tabs={authTabs}
              activeTab={tab}
              variant="auth"
              ariaLabel={t("app-name")}
              onSelect={handleTabSelect}
            />
          ) : (
            <h2 style={{ margin: 0 }}>{t("auth-mobile-title")}</h2>
          )}

          <StatusBanner banner={errorBanner} testId="auth-error-banner" role="alert" />

          {!isMobile && tab !== "create" && recentLedgers.length > 0 && (
            <div
              className="recent-books-section"
              data-testid="recent-books-section"
              aria-labelledby="recent-books-heading"
            >
              <div id="recent-books-heading" className="recent-books-heading">
                {t("auth-recent-books-title")}
              </div>
              <ul
                className="recent-books-list"
                data-testid="recent-books-list"
                aria-labelledby="recent-books-heading"
              >
                {recentLedgers.map((entry, idx) => {
                  const { kind, target } = entry;
                  const local = kind === "local";
                  const isSelected = local
                    ? tab === "unlock" && unlockTarget === target
                    : tab === "hosted" && hostedTarget === target;
                  const isSaved = local ? savedBookPaths.has(target) : savedHostUrls.has(target);
                  const displayName = local ? extractBookBasename(target) || target : target;
                  const select = () => local
                    ? handleSelectRecentBook(target)
                    : handleSelectRecentHostedBook(entry.book);
                  const removeLabel = t("auth-recent-book-remove-aria", {
                    name: displayName,
                  });
                  return (
                    <li
                      key={`${kind}:${target}`}
                      className={`recent-book-item ${isSelected ? "recent-book-item--active" : ""}`}
                      data-testid={`recent-book-item-${idx}`}
                      data-selected={isSelected ? "true" : "false"}
                    >
                      <button
                        ref={(el) => {
                          recentBookButtonRefs.current[idx] = el;
                        }}
                        type="button"
                        className="recent-book-select-btn"
                        aria-pressed={isSelected}
                        data-testid={`recent-book-select-${idx}`}
                        disabled={submitting}
                        onClick={select}
                        onKeyDown={(e) => handleRecentBookKeyDown(e, idx, select)}
                      >
                        <span className="recent-book-name">{displayName}</span>
                        {local && (
                          <span className="recent-book-path mono" title={target}>{target}</span>
                        )}
                      </button>
                      <span className="recent-book-badge">
                        {local ? t("auth-recent-local") : t("auth-recent-hosted")}
                      </span>
                      {isSaved && <span className="recent-book-badge">{t("auth-recent-saved")}</span>}
                      <button
                        type="button"
                        className="recent-book-remove-btn"
                        aria-label={removeLabel}
                        title={t("auth-recent-remove")}
                        data-testid={`recent-book-remove-${idx}`}
                        disabled={submitting}
                        onClick={() => local
                          ? handleRemoveRecentBook(target)
                          : handleRemoveRecentHostedBook(target)}
                      >
                        ×
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {isMobile && keychainHasToken && !showMobileManualConnect ? (
            <div className="form-grid" data-testid="mobile-keychain-unlock-card">
              <div className="secret-box">
                <strong>{t("auth-mobile-keychain-title")}</strong>
                <div className="field-hint">{t("auth-mobile-keychain-note")}</div>
                {hostUrl && (
                  <div className="mono-num" style={{ fontSize: "12px" }}>
                    {t("book-status-hosted", { url: hostUrl })}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn-primary"
                disabled={submitting}
                data-testid="mobile-os-unlock-btn"
                onClick={() => void handleMobileKeychainUnlock()}
              >
                {submitting ? t("auth-hosted-connecting") : t("auth-mobile-os-unlock-submit")}
              </button>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={submitting}
                  data-testid="mobile-new-host-btn"
                  onClick={() => {
                    setErrorPayload(null);
                    setShowMobileManualConnect(true);
                  }}
                >
                  {t("auth-mobile-new-connection")}
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={submitting}
                  data-testid="mobile-clear-keychain-btn"
                  onClick={() => void handleClearKeychain()}
                >
                  {t("auth-mobile-clear-keychain")}
                </button>
              </div>
            </div>
          ) : tab === "hosted" || isMobile ? (
            <form
              className="form-grid"
              data-testid="hosted-connect-form"
              onSubmit={(e) => void handleConnectHostedSubmit(e)}
            >
              <div className="field-hint">{t("auth-hosted-notice")}</div>

              <div className="field">
                <label className="field-label" htmlFor="hosted-url">
                  {t("auth-hosted-url")}
                </label>
                <input
                  id="hosted-url"
                  type="url"
                  data-testid="hosted-url-input"
                  value={hostUrl}
                  aria-invalid={hostSchemeInsecure || undefined}
                  aria-describedby={hostSchemeInsecure ? "hosted-insecure-scheme-hint" : undefined}
                  onChange={(e) => handleHostUrlChange(e.target.value)}
                  placeholder={t("auth-hosted-url-placeholder")}
                  autoComplete="url"
                />
                {hostSchemeInsecure && (
                  <div
                    id="hosted-insecure-scheme-hint"
                    className="field-hint field-error"
                    role="alert"
                    data-testid="hosted-insecure-scheme-hint"
                  >
                    {formatError("insecure_scheme")}
                  </div>
                )}
              </div>

              {savedHostUrls.has(hostedTarget) && (
                <div className="saved-credential-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    data-testid="hosted-connect-saved-btn"
                    disabled={submitting || (!trustPublicRoots && !trustedCertPem.trim())}
                    onClick={() => void handleSavedConnect()}
                  >
                    {t("auth-hosted-connect-saved")}
                  </button>
                  <button
                    type="button"
                    className="btn-subtle"
                    data-testid="forget-saved-hosted-btn"
                    disabled={submitting}
                    onClick={() => void handleForgetCredential("hosted", hostedTarget)}
                  >
                    {t("auth-forget-saved-hosted")}
                  </button>
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="hosted-token">
                  {t("auth-hosted-token")}
                </label>
                <PasswordInput
                  key="hosted-token"
                  id="hosted-token"
                  inputRef={hostedTokenInputRef}
                  value={hostToken}
                  revealed={showSecretInput}
                  lockEpoch={lockEpoch}
                  onChange={(val) => {
                    setHostToken(val);
                    clearError();
                  }}
                  onToggleReveal={() => setShowSecretInput((prev) => !prev)}
                  autoComplete="off"
                  inputTestId="hosted-token-input"
                  toggleTestId="hosted-token-toggle-btn"
                />
                <div className="field-hint">{t("auth-hosted-token-hint")}</div>
              </div>

              <div className="field">
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="hosted-trust-public-roots-checkbox"
                    checked={trustPublicRoots}
                    onChange={(e) => {
                      setTrustPublicRoots(e.target.checked);
                      clearError();
                    }}
                  />
                  <span>{t("auth-hosted-trust-public-roots")}</span>
                </label>
                <div className="field-hint">{t("auth-hosted-trust-public-roots-hint")}</div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="hosted-cert-pem">
                  {trustPublicRoots
                    ? t("auth-hosted-cert-pem-optional")
                    : t("auth-hosted-cert-pem")}
                </label>
                <textarea
                  id="hosted-cert-pem"
                  rows={4}
                  data-testid="hosted-cert-input"
                  value={trustedCertPem}
                  onChange={(e) => {
                    setTrustedCertPem(e.target.value);
                    clearError();
                  }}
                  placeholder={t("auth-hosted-cert-placeholder")}
                />
              </div>

              {isMobile && (
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="hosted-save-keychain-checkbox"
                    checked={saveToKeychain}
                    onChange={(e) => setSaveToKeychain(e.target.checked)}
                  />
                  <span>{t("auth-hosted-save-keychain")}</span>
                </label>
              )}

              {!isMobile && (
                <div>
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      data-testid="hosted-remember-token-checkbox"
                      checked={rememberHostedToken}
                      disabled={!keyringAvailable || submitting}
                      aria-describedby={keyringAvailable ? undefined : "auth-keyring-unavailable"}
                      onChange={(e) => setTokenChoice({ target: hostedTarget, checked: e.target.checked })}
                    />
                    <span>{t("auth-hosted-remember-token")}</span>
                  </label>
                  {!keyringAvailable && (
                    <div id="auth-keyring-unavailable" className="field-hint">
                      {t("auth-keyring-unavailable")}
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                className="btn-primary"
                disabled={!canConnectHosted}
                aria-busy={submitting || undefined}
                data-testid="hosted-connect-submit-btn"
              >
                {submitting ? t("auth-hosted-connecting") : t("auth-hosted-connect-submit")}
              </button>

              {isMobile && keychainHasToken && (
                <button
                  type="button"
                  className="btn-subtle"
                  onClick={() => {
                    setErrorPayload(null);
                    setShowMobileManualConnect(false);
                  }}
                >
                  {t("auth-mobile-os-unlock-submit")}
                </button>
              )}
            </form>
          ) : tab === "unlock" ? (
            <form
              ref={unlockFormRef}
              className="form-grid"
              aria-busy={submitting || undefined}
              onSubmit={(e) => void handleUnlockSubmit(e)}
            >
              <div className="field-hint">{t("auth-unlock-notice")}</div>
              <div className="field">
                <label className="field-label" htmlFor="unlock-path">
                  {t("auth-book-path")}
                </label>
                <FolderPathInput
                  id="unlock-path"
                  inputRef={unlockPathInputRef}
                  value={unlockPath}
                  placeholder={t("auth-book-path-placeholder")}
                  inputTestId="unlock-path-input"
                  browseTestId="unlock-browse-btn"
                  browseTitle={t("auth-browse-folder-aria")}
                  browseLabel={t("auth-browse-folder")}
                  disabled={submitting || browsing}
                  onChange={handleUnlockPathChange}
                  onBrowse={() => void handleBrowseDirectory("open")}
                />
              </div>

              {savedBookPaths.has(unlockTarget) && (
                <div className="saved-credential-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    data-testid="unlock-saved-book-btn"
                    disabled={submitting || browsing}
                    onClick={() => void handleSavedUnlock()}
                  >
                    {t("auth-unlock-saved-book")}
                  </button>
                  <button
                    type="button"
                    className="btn-subtle"
                    data-testid="forget-saved-book-btn"
                    disabled={submitting}
                    onClick={() => void handleForgetCredential("local", unlockTarget)}
                  >
                    {t("auth-forget-saved-book")}
                  </button>
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="unlock-passphrase">
                  {t("auth-passphrase")}
                </label>
                <PasswordInput
                  key="unlock-passphrase"
                  id="unlock-passphrase"
                  inputRef={unlockPassphraseInputRef}
                  value={passphrase}
                  revealed={showSecretInput}
                  lockEpoch={lockEpoch}
                  onChange={handlePassphraseChange}
                  onToggleReveal={() => setShowSecretInput((prev) => !prev)}
                  autoComplete="current-password"
                  toggleTestId="unlock-passphrase-toggle-btn"
                  capsLockTestId="unlock-capslock-warning"
                />
              </div>

              <div>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="unlock-remember-passphrase-checkbox"
                    checked={rememberPassphrase}
                    disabled={!keyringAvailable || submitting}
                    aria-describedby={keyringAvailable ? undefined : "auth-keyring-unavailable"}
                    onChange={(e) => setPassphraseChoice({ target: unlockTarget, checked: e.target.checked })}
                  />
                  <span>{t("auth-unlock-remember-passphrase")}</span>
                </label>
                {!keyringAvailable && (
                  <div id="auth-keyring-unavailable" className="field-hint">
                    {t("auth-keyring-unavailable")}
                  </div>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary"
                disabled={!canUnlock}
                aria-busy={submitting || undefined}
              >
                {submitting ? t("auth-unlocking") : t("auth-unlock-submit")}
              </button>
            </form>
          ) : (
            <form
              className="form-grid"
              aria-busy={submitting || undefined}
              onSubmit={(e) => void handleCreateSubmit(e)}
            >
              <StatusBanner banner={{ kind: "warning", text: t("auth-loss-warning") }} role="note" />

              <div className="field">
                <label className="field-label" htmlFor="create-path">
                  {t("auth-book-path")}
                </label>
                <FolderPathInput
                  id="create-path"
                  inputRef={createPathInputRef}
                  value={createPath}
                  placeholder={t("auth-book-path-placeholder")}
                  inputTestId="create-path-input"
                  browseTestId="create-browse-btn"
                  browseTitle={t("auth-browse-folder-aria")}
                  browseLabel={t("auth-browse-folder")}
                  mode="create"
                  disabled={submitting || browsing}
                  onChange={handleCreatePathChange}
                  onBrowse={() => void handleBrowseDirectory("create")}
                />
                <div className="field-hint">{t("auth-book-create-path-hint")}</div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-passphrase">
                  {t("auth-passphrase")}
                </label>
                <PasswordInput
                  key="create-passphrase"
                  id="create-passphrase"
                  value={passphrase}
                  revealed={showSecretInput}
                  lockEpoch={lockEpoch}
                  onChange={handlePassphraseChange}
                  onToggleReveal={() => setShowSecretInput((prev) => !prev)}
                  autoComplete="new-password"
                  toggleTestId="create-passphrase-toggle-btn"
                  capsLockTestId="unlock-capslock-warning"
                />
                <div className="field-hint">{t("auth-passphrase-hint")}</div>
                <PassphraseStrengthMeter
                  passphrase={passphrase}
                  confirmPassphrase={confirmed}
                  showMatchCheck
                  testId="create-passphrase-strength-meter"
                />
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-passphrase-confirm">
                  {t("auth-passphrase-confirm")}
                </label>
                <PasswordInput
                  key="create-passphrase-confirm"
                  id="create-passphrase-confirm"
                  value={confirmed}
                  revealed={showSecretInput}
                  lockEpoch={lockEpoch}
                  disabled={submitting}
                  onChange={handleConfirmedChange}
                  onToggleReveal={() => setShowSecretInput((prev) => !prev)}
                  autoComplete="new-password"
                  capsLockTestId="create-confirm-capslock-warning"
                  ariaInvalid={
                    !validation.ok &&
                    Boolean(validation.error) &&
                    (passphrase.length > 0 || confirmed.length > 0)
                  }
                  ariaDescribedBy={
                    !validation.ok &&
                    validation.error &&
                    (passphrase.length > 0 || confirmed.length > 0)
                      ? "create-passphrase-error"
                      : undefined
                  }
                />
                {!validation.ok &&
                  validation.error &&
                  (passphrase.length > 0 || confirmed.length > 0) && (
                    <div
                      id="create-passphrase-error"
                      className="field-hint field-error"
                      role="alert"
                    >
                      {formatError(validation.error)}
                    </div>
                  )}
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-timezone">
                  {t("auth-time-zone")}
                </label>
                <select
                  id="create-timezone"
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                >
                  {timeZoneOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={acknowledgedLoss}
                  onChange={(e) => setAcknowledgedLoss(e.target.checked)}
                />
                <span>{t("auth-loss-acknowledge")}</span>
              </label>

              <button type="submit" className="btn-primary" disabled={!canCreate}>
                {submitting ? t("auth-creating") : t("auth-create-submit")}
              </button>
            </form>
          )}
        </section>
      </main>

      <footer className="auth-origin">
        <span>{t("app-about-origin")}</span>
      </footer>
    </div>
  );
});
