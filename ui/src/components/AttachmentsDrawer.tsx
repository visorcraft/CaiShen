import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type MutableRefObject,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { AttachmentMetaDto } from "@/ipc/types";
import { EmptyState } from "./EmptyState";
import { useLedgerReadOnly } from "./LedgerWriteControls";
import { ScreenLoadingSkeleton } from "./LoadingSkeleton";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { useConfirmDialog } from "./ConfirmDialog";
import { formatByteSize } from "./formHelpers";
import { useDialogA11y } from "./useDialogA11y";

export type AttachmentMimeKind =
  | "pdf"
  | "image"
  | "spreadsheet"
  | "text"
  | "archive"
  | "generic";

export type AttachmentSortMode = "newest" | "name" | "size";

/**
 * Exact metadata-only byte sum across attachment metadata rows using BigInt
 * accumulation (ZERO attachment blob reads).
 */
export function computeTotalAttachmentBytes(
  items: readonly Pick<AttachmentMetaDto, "byte_len">[],
): number {
  let total = 0n;
  for (const item of items) {
    if (Number.isFinite(item.byte_len) && item.byte_len > 0) {
      total += BigInt(Math.floor(item.byte_len));
    }
  }
  return total > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(total);
}

export function filterAndSortAttachments(
  items: readonly AttachmentMetaDto[],
  query: string,
  sortMode: AttachmentSortMode,
): AttachmentMetaDto[] {
  const trimmed = query.trim().toLowerCase();
  const filtered =
    trimmed.length === 0
      ? items.slice()
      : items.filter((item) => {
          const filename = item.filename.toLowerCase();
          const mime = item.mime_type.toLowerCase();
          const notes = (item.notes ?? "").toLowerCase();
          return filename.includes(trimmed) || mime.includes(trimmed) || notes.includes(trimmed);
        });

  filtered.sort((a, b) => {
    if (sortMode === "name") {
      const cmp = a.filename.localeCompare(b.filename, undefined, {
        sensitivity: "base",
        numeric: true,
      });
      return cmp !== 0 ? cmp : a.id - b.id;
    }
    if (sortMode === "size") {
      const sizeDiff = b.byte_len - a.byte_len;
      if (sizeDiff !== 0) {
        return sizeDiff;
      }
      const nameCmp = a.filename.localeCompare(b.filename, undefined, {
        sensitivity: "base",
        numeric: true,
      });
      return nameCmp !== 0 ? nameCmp : b.id - a.id;
    }
    // Default: "newest" -> created_at desc, fallback id desc
    const timeDiff = b.created_at - a.created_at;
    return timeDiff !== 0 ? timeDiff : b.id - a.id;
  });

  return filtered;
}

export function classifyAttachmentMime(
  mime: string | null | undefined,
  filename?: string | null,
): AttachmentMimeKind {
  const normMime = (mime ?? "").trim().toLowerCase().split(";")[0]?.trim() ?? "";
  const normName = (filename ?? "").trim().toLowerCase();

  if (normMime === "application/pdf" || normName.endsWith(".pdf")) {
    return "pdf";
  }
  if (
    normMime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|svg|bmp|avif|heic)$/.test(normName)
  ) {
    return "image";
  }
  if (
    normMime === "text/csv" ||
    normMime === "application/csv" ||
    normMime === "application/vnd.ms-excel" ||
    normMime.includes("spreadsheetml") ||
    normMime.includes("opendocument.spreadsheet") ||
    /\.(csv|xlsx?|ods)$/.test(normName)
  ) {
    return "spreadsheet";
  }
  if (
    normMime.startsWith("text/") ||
    normMime === "application/json" ||
    /\.(txt|md|markdown|json|log|ya?ml|xml)$/.test(normName)
  ) {
    return "text";
  }
  if (
    normMime === "application/zip" ||
    normMime === "application/x-zip-compressed" ||
    normMime === "application/gzip" ||
    normMime === "application/x-gzip" ||
    normMime === "application/x-tar" ||
    normMime === "application/x-7z-compressed" ||
    normMime === "application/vnd.rar" ||
    /\.(zip|tar|gz|tgz|7z|rar)$/.test(normName)
  ) {
    return "archive";
  }
  return "generic";
}

function mimeKindLabelKey(
  kind: AttachmentMimeKind,
):
  | "att-mime-pdf"
  | "att-mime-image"
  | "att-mime-spreadsheet"
  | "att-mime-text"
  | "att-mime-archive"
  | "att-mime-generic" {
  switch (kind) {
    case "pdf":
      return "att-mime-pdf";
    case "image":
      return "att-mime-image";
    case "spreadsheet":
      return "att-mime-spreadsheet";
    case "text":
      return "att-mime-text";
    case "archive":
      return "att-mime-archive";
    case "generic":
      return "att-mime-generic";
  }
}

function AttachmentMimeIcon({
  attId,
  kind,
  title,
}: {
  attId: number;
  kind: AttachmentMimeKind;
  title: string;
}) {
  return (
    <span
      className={`att-mime-badge att-mime-badge--${kind}`}
      data-testid={`att-mime-icon-${attId}`}
      data-mime-kind={kind}
      aria-hidden="true"
      title={title}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        {kind === "pdf" && (
          <>
            <path d="M4 1.75h5.25L12.5 5v9.25H4z" />
            <path d="M9.25 1.75V5h3.25" />
            <path d="M6 9.5h4" />
            <path d="M6 11.75h2.5" />
          </>
        )}
        {kind === "image" && (
          <>
            <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
            <circle cx="5.75" cy="6" r="1" />
            <path d="M3 11.5l3.25-3 2.25 2 2-2 2.5 3" />
          </>
        )}
        {kind === "spreadsheet" && (
          <>
            <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
            <path d="M2 6h12" />
            <path d="M2 9.75h12" />
            <path d="M6.5 2.5v11" />
          </>
        )}
        {kind === "text" && (
          <>
            <path d="M4 1.75h5.25L12.5 5v9.25H4z" />
            <path d="M9.25 1.75V5h3.25" />
            <path d="M6 8h4" />
            <path d="M6 10.75h4" />
          </>
        )}
        {kind === "archive" && (
          <>
            <rect x="2.25" y="2.5" width="11.5" height="3.25" rx="1" />
            <path d="M3.25 5.75v7.75h9.5V5.75" />
            <path d="M6.75 8.5h2.5" />
          </>
        )}
        {kind === "generic" && (
          <>
            <path d="M4 1.75h5.25L12.5 5v9.25H4z" />
            <path d="M9.25 1.75V5h3.25" />
          </>
        )}
      </svg>
    </span>
  );
}

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function uint8ToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return "";
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = has2 ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triple >> 18) & 0x3f];
    out += BASE64_CHARS[(triple >> 12) & 0x3f];
    out += has1 ? BASE64_CHARS[(triple >> 6) & 0x3f] : "=";
    out += has2 ? BASE64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

export function base64ToUint8(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.replace(/\s+/g, "");
  if (cleaned.length === 0) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const pad = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  const outLen = Math.max(0, Math.floor((cleaned.length / 4) * 3) - pad);
  const out = new Uint8Array(new ArrayBuffer(outLen));
  let pos = 0;
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(cleaned[i] ?? "A");
    const c1 = BASE64_CHARS.indexOf(cleaned[i + 1] ?? "A");
    const c2 = cleaned[i + 2] === "=" ? 0 : BASE64_CHARS.indexOf(cleaned[i + 2] ?? "A");
    const c3 = cleaned[i + 3] === "=" ? 0 : BASE64_CHARS.indexOf(cleaned[i + 3] ?? "A");
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (pos < outLen) out[pos++] = (triple >> 16) & 0xff;
    if (pos < outLen) out[pos++] = (triple >> 8) & 0xff;
    if (pos < outLen) out[pos++] = triple & 0xff;
  }
  return out;
}

async function readFileAsBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    const buf = await file.arrayBuffer();
    return new Uint8Array(buf);
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("file_read_error"));
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        resolve(new Uint8Array(0));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

export interface AttachmentTarget {
  recordTable: string;
  recordId: number;
  recordLabel: string;
}

export interface AttachmentsDrawerProps {
  client: CaiShenClient;
  target: AttachmentTarget | null;
  lockEpoch: number;
  sessionGenRef?: MutableRefObject<number>;
  onClose: () => void;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

interface ScopedAttachmentState {
  lockEpoch: number;
  targetKey: string | null;
  loading: boolean;
  items: AttachmentMetaDto[];
  selectedFile: File | null;
  notesInput: string;
  searchQuery: string;
  sortMode: AttachmentSortMode;
  banner: BannerMessage | null;
}

function emptyAttachmentState(
  lockEpoch: number,
  targetKey: string | null,
): ScopedAttachmentState {
  return {
    lockEpoch,
    targetKey,
    loading: targetKey !== null,
    items: [],
    selectedFile: null,
    notesInput: "",
    searchQuery: "",
    sortMode: "newest",
    banner: null,
  };
}

export const AttachmentsDrawer = memo(function AttachmentsDrawer({
  client,
  target,
  lockEpoch,
  sessionGenRef,
  onClose,
  onDataUpdated,
  onLockedError,
}: AttachmentsDrawerProps) {
  const { locale, t, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const numFmt = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);
  const localGenRef = useRef(0);
  const mountedRef = useRef(true);
  const activeTargetKey = target ? `${target.recordTable}:${target.recordId}` : null;
  const latestScopeRef = useRef<{ lockEpoch: number; targetKey: string | null }>({
    lockEpoch,
    targetKey: activeTargetKey,
  });

  const [scoped, setScoped] = useState<ScopedAttachmentState>(() =>
    emptyAttachmentState(lockEpoch, activeTargetKey),
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const deleteOwnerTokenRef = useRef(0);
  const readOnly = useLedgerReadOnly();
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const [isDragging, setIsDragging] = useState(false);
  const searchQueryRef = useRef("");

  // Pure render-time derivation: idempotent across StrictMode double-renders.
  const viewState =
    scoped.lockEpoch === lockEpoch && scoped.targetKey === activeTargetKey
      ? scoped
      : emptyAttachmentState(lockEpoch, activeTargetKey);

  const patchScoped = useCallback(
    (patch: Partial<Omit<ScopedAttachmentState, "lockEpoch" | "targetKey">>) => {
      setScoped((prev) => {
        const { lockEpoch: curEpoch, targetKey: curTarget } = latestScopeRef.current;
        const base =
          prev.lockEpoch === curEpoch && prev.targetKey === curTarget
            ? prev
            : emptyAttachmentState(curEpoch, curTarget);
        return { ...base, ...patch };
      });
    },
    [],
  );

  useLayoutEffect(() => {
    const prev = latestScopeRef.current;
    if (prev.lockEpoch !== lockEpoch || prev.targetKey !== activeTargetKey) {
      latestScopeRef.current = { lockEpoch, targetKey: activeTargetKey };
      localGenRef.current += 1;
      busyRef.current = false;
      deleteOwnerTokenRef.current += 1;
      setBusy(false);
      dragDepthRef.current = 0;
      searchQueryRef.current = "";
      setIsDragging(false);
      setScoped(emptyAttachmentState(lockEpoch, activeTargetKey));
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }, [lockEpoch, activeTargetKey]);

  useLayoutEffect(() => {
    searchQueryRef.current = viewState.searchQuery;
  }, [viewState.searchQuery]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      localGenRef.current += 1;
      dragDepthRef.current = 0;
    };
  }, []);

  const handleDialogEscape = useCallback(() => {
    if (searchQueryRef.current.length > 0) {
      searchQueryRef.current = "";
      patchScoped({ searchQuery: "" });
      return;
    }
    onClose();
  }, [onClose, patchScoped]);

  useDialogA11y({
    open: Boolean(target),
    containerRef: dialogRef,
    onClose: handleDialogEscape,
  });

  const totalBytes = useMemo(
    () => computeTotalAttachmentBytes(viewState.items),
    [viewState.items],
  );
  const visibleItems = useMemo(
    () => filterAndSortAttachments(viewState.items, viewState.searchQuery, viewState.sortMode),
    [viewState.items, viewState.searchQuery, viewState.sortMode],
  );
  const hasActiveSearch = viewState.searchQuery.trim().length > 0;

  const captureSessionToken = useCallback(
    () => ({
      sessionGen: sessionGenRef?.current ?? 0,
      localGen: localGenRef.current,
      lockEpoch: latestScopeRef.current.lockEpoch,
      targetKey: latestScopeRef.current.targetKey,
    }),
    [sessionGenRef],
  );

  const isSessionTokenValid = useCallback(
    (token: {
      sessionGen: number;
      localGen: number;
      lockEpoch: number;
      targetKey: string | null;
    }) =>
      mountedRef.current &&
      (sessionGenRef ? sessionGenRef.current === token.sessionGen : true) &&
      localGenRef.current === token.localGen &&
      latestScopeRef.current.lockEpoch === token.lockEpoch &&
      latestScopeRef.current.targetKey === token.targetKey,
    [sessionGenRef],
  );

  // Listing metadata ONLY - NEVER calls read_attachment_bytes on drawer open!
  const loadMeta = useCallback(async () => {
    if (!target) {
      return;
    }
    const token = captureSessionToken();
    try {
      const metaList = await client.listAttachmentsMeta(target.recordTable, target.recordId);
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({ items: metaList, loading: false });
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      patchScoped({ loading: false, banner: { kind: "error", text: formatError(ipcErr.code) } });
    }
  }, [
    captureSessionToken,
    client,
    formatError,
    isSessionTokenValid,
    onLockedError,
    patchScoped,
    target,
  ]);

  useEffect(() => {
    if (target) {
      void loadMeta();
    }
  }, [target, lockEpoch, loadMeta]);

  if (!target) {
    return null;
  }

  const uploadFile = async (fileToUpload: File) => {
    const notesText = viewState.notesInput.trim() || null;
    const token = captureSessionToken();
    setBusy(true);
    patchScoped({ banner: null });
    try {
      const bytes = await readFileAsBytes(fileToUpload);
      if (!isSessionTokenValid(token)) {
        return;
      }
      const bytesBase64 = uint8ToBase64(bytes);
      const saved = await client.addAttachment({
        record_table: target.recordTable,
        record_id: target.recordId,
        filename: fileToUpload.name,
        mime_type: fileToUpload.type || "application/octet-stream",
        bytes_base64: bytesBase64,
        notes: notesText,
      });
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({ selectedFile: null, notesInput: "" });
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await loadMeta();
      if (!isSessionTokenValid(token)) {
        return;
      }
      await onDataUpdated();
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({
        banner: { kind: "success", text: t("att-uploaded", { filename: saved.filename }) },
      });
      pushToast({
        kind: "success",
        text: t("att-toast-uploaded", { filename: saved.filename }),
      });
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      patchScoped({ banner: { kind: "error", text: formatError(ipcErr.code) } });
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!viewState.selectedFile) {
      return;
    }
    await uploadFile(viewState.selectedFile);
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy || readOnly) {
      return;
    }
    dragDepthRef.current += 1;
    if (dragDepthRef.current === 1) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = busy || readOnly ? "none" : "copy";
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (busy || readOnly) {
      return;
    }
    const droppedFile = e.dataTransfer?.files?.[0] ?? null;
    if (!droppedFile) {
      return;
    }
    void uploadFile(droppedFile);
  };

  // Explicit single-item blob read ONLY on user download click.
  const handleDownload = async (meta: AttachmentMetaDto) => {
    const token = captureSessionToken();
    setBusy(true);
    patchScoped({ banner: null });
    try {
      const payload = await client.readAttachmentBytes(meta.id);
      if (!isSessionTokenValid(token)) {
        return;
      }
      const bytes = base64ToUint8(payload.bytes_base64);
      const blob = new Blob([bytes], {
        type: payload.meta.mime_type || "application/octet-stream",
      });
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const objectUrl = URL.createObjectURL(blob);
        try {
          if (!isSessionTokenValid(token)) {
            return;
          }
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = payload.meta.filename;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } finally {
          if (typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objectUrl);
          }
        }
      }
      if (!isSessionTokenValid(token)) {
        return;
      }
      patchScoped({
        banner: {
          kind: "success",
          text: t("att-downloaded", {
            filename: payload.meta.filename,
            size: formatByteSize(bytes.length, t, numFmt),
          }),
        },
      });
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      patchScoped({ banner: { kind: "error", text: formatError(ipcErr.code) } });
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleDelete = async (meta: AttachmentMetaDto) => {
    if (busy || busyRef.current || readOnlyRef.current) {
      return;
    }
    const token = captureSessionToken();
    const deleteOwner = deleteOwnerTokenRef.current + 1;
    deleteOwnerTokenRef.current = deleteOwner;
    busyRef.current = true;
    try {
      const ok = await confirm({
        message: t("confirm-delete-attachment-prompt", { name: meta.filename }),
        respectDeleteSetting: true,
      });
      if (!ok || !isSessionTokenValid(token) || readOnlyRef.current) {
        return;
      }
      setBusy(true);
      patchScoped({ banner: null });
      try {
        await client.deleteAttachment(meta.id);
        if (!isSessionTokenValid(token)) {
          return;
        }
        await loadMeta();
        if (!isSessionTokenValid(token)) {
          return;
        }
        await onDataUpdated();
        if (!isSessionTokenValid(token)) {
          return;
        }
        patchScoped({
          banner: { kind: "success", text: t("att-deleted", { filename: meta.filename }) },
        });
        pushToast({
          kind: "info",
          text: t("att-toast-deleted", { filename: meta.filename }),
        });
      } catch (err) {
        if (!isSessionTokenValid(token)) {
          return;
        }
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return;
        }
        patchScoped({ banner: { kind: "error", text: formatError(ipcErr.code) } });
      } finally {
        if (mountedRef.current && deleteOwnerTokenRef.current === deleteOwner) {
          setBusy(false);
        }
      }
    } finally {
      if (deleteOwnerTokenRef.current === deleteOwner || !mountedRef.current) {
        busyRef.current = false;
      }
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="attachments-drawer-title"
      data-testid="attachments-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <aside className="drawer-panel">
        <div className="modal-header">
          <div>
            <h2 id="attachments-drawer-title">{t("att-title")}</h2>
            <div className="field-hint">
              {t("att-subtitle", { name: target.recordLabel })}
            </div>
          </div>
          <button type="button" className="btn-sm btn-subtle" disabled={busy} onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <StatusBanner
          banner={{ kind: "info", text: t("att-export-note") }}
          role="note"
          testId="att-export-note"
        />

        <StatusBanner
          banner={viewState.banner}
          onDismiss={() => patchScoped({ banner: null })}
          testId="att-banner"
        />

        <form
          className="secret-box"
          data-testid="att-upload-form"
          aria-busy={busy || undefined}
          onSubmit={(e) => {
            if (readOnly) {
              e.preventDefault();
              return;
            }
            void handleUpload(e);
          }}
        >
          <strong>{t("att-upload-title")}</strong>
          <div
            className={`att-dropzone${isDragging ? " att-dropzone--active" : ""}`}
            data-testid="att-dropzone"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <div className="att-dropzone-prompt" data-testid="att-dropzone-prompt">
              <span className="att-dropzone-icon" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  focusable="false"
                >
                  <path d="M8 10.5V2.75" />
                  <path d="M5 5.5 8 2.5l3 3" />
                  <path d="M2.5 10.25v2a1.25 1.25 0 0 0 1.25 1.25h8.5a1.25 1.25 0 0 0 1.25-1.25v-2" />
                </svg>
              </span>
              <span>{isDragging ? t("att-drop-active") : t("att-drop-prompt")}</span>
            </div>
            <label className="field">
              <span className="field-label">{t("att-file-label")}</span>
              <input
                ref={fileInputRef}
                type="file"
                disabled={busy || readOnly}
                data-testid="att-file-input"
                onChange={(e) => patchScoped({ selectedFile: e.target.files?.[0] ?? null })}
              />
            </label>
          </div>
          <label className="field">
            <span className="field-label">{t("att-notes-label")}</span>
            <input
              type="text"
              disabled={busy || readOnly}
              data-testid="att-notes-input"
              value={viewState.notesInput}
              onChange={(e) => patchScoped({ notesInput: e.target.value })}
            />
          </label>
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || readOnly || !viewState.selectedFile}
            data-testid="att-upload-btn"
          >
            {t("att-upload-submit")}
          </button>
        </form>

        <section className="secret-box" data-testid="att-list">
          {viewState.loading && viewState.items.length === 0 ? (
            <ScreenLoadingSkeleton
              variant="drawer"
              label={t("att-loading")}
              testId="att-loading-skeleton"
            />
          ) : viewState.items.length === 0 ? (
            <EmptyState compact={true} testId="att-empty" message={t("att-empty")} />
          ) : (
            <>
              <div className="att-storage-summary" data-testid="att-storage-summary">
                <span
                  className="att-storage-summary-total"
                  title={t("att-size-exact-bytes", { bytes: numFmt.format(totalBytes) })}
                >
                  {t("att-storage-summary", {
                    count: viewState.items.length,
                    size: formatByteSize(totalBytes, t, numFmt),
                  })}
                </span>
                {hasActiveSearch && (
                  <span className="att-filter-showing" data-testid="att-filter-showing">
                    {t("att-filter-showing", {
                      shown: visibleItems.length,
                      total: viewState.items.length,
                    })}
                  </span>
                )}
              </div>

              <div className="att-filter-toolbar" data-testid="att-filter-toolbar">
                <div className="att-search-wrap">
                  <input
                    type="text"
                    className="att-search-input"
                    data-testid="att-search-input"
                    aria-label={t("att-search-aria")}
                    placeholder={t("att-search-placeholder")}
                    value={viewState.searchQuery}
                    onChange={(e) => {
                      const next = e.target.value;
                      searchQueryRef.current = next;
                      patchScoped({ searchQuery: next });
                    }}
                  />
                  {viewState.searchQuery.length > 0 && (
                    <button
                      type="button"
                      className="att-search-clear-inline"
                      data-testid="att-search-clear-inline"
                      aria-label={t("att-search-clear")}
                      onClick={() => {
                        searchQueryRef.current = "";
                        patchScoped({ searchQuery: "" });
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
                <div
                  className="att-sort-group"
                  role="group"
                  aria-label={t("att-sort-aria")}
                >
                  {(
                    [
                      ["newest", "att-sort-newest"],
                      ["name", "att-sort-name"],
                      ["size", "att-sort-size"],
                    ] as const
                  ).map(([mode, labelKey]) => {
                    const active = viewState.sortMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        className={`att-sort-btn${active ? " att-sort-btn--active" : ""}`}
                        data-testid={`att-sort-${mode}`}
                        aria-pressed={active}
                        onClick={() => patchScoped({ sortMode: mode })}
                      >
                        {t(labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {visibleItems.length === 0 ? (
                <div className="att-search-empty" data-testid="att-search-empty">
                  <span>{t("att-search-no-matches", { query: viewState.searchQuery.trim() })}</span>
                  <button
                    type="button"
                    className="btn-sm"
                    data-testid="att-search-clear-btn"
                    onClick={() => {
                      searchQueryRef.current = "";
                      patchScoped({ searchQuery: "" });
                    }}
                  >
                    {t("att-search-clear")}
                  </button>
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t("att-col-filename")}</th>
                        <th>{t("att-col-type")}</th>
                        <th className="num">{t("att-col-size")}</th>
                        <th>{t("att-col-actions")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleItems.map((att) => {
                        const mimeKind = classifyAttachmentMime(att.mime_type, att.filename);
                        const exactBytesTitle = t("att-size-exact-bytes", {
                          bytes: numFmt.format(att.byte_len),
                        });
                        return (
                          <tr key={att.id} data-testid={`att-row-${att.id}`}>
                            <td>
                              <div className="att-file-cell">
                                <AttachmentMimeIcon
                                  attId={att.id}
                                  kind={mimeKind}
                                  title={t(mimeKindLabelKey(mimeKind))}
                                />
                                <div className="att-file-meta">
                                  <strong>{att.filename}</strong>
                                  {att.notes && <div className="muted-text">{att.notes}</div>}
                                </div>
                              </div>
                            </td>
                            <td className="mono">{att.mime_type}</td>
                            <td
                              className="num mono-num"
                              title={exactBytesTitle}
                              data-testid={`att-size-${att.id}`}
                            >
                              {formatByteSize(att.byte_len, t, numFmt)}
                            </td>
                            <td>
                              <div className="inline-meta">
                                <button
                                  type="button"
                                  className="btn-sm"
                                  disabled={busy}
                                  data-testid={`att-download-${att.id}`}
                                  onClick={() => void handleDownload(att)}
                                >
                                  {t("att-download")}
                                </button>
                                <button
                                  type="button"
                                  className="btn-sm btn-danger"
                                  disabled={busy || readOnly}
                                  data-testid={`att-delete-${att.id}`}
                                  onClick={() => void handleDelete(att)}
                                >
                                  {t("att-delete")}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      </aside>
    </div>
  );
});
