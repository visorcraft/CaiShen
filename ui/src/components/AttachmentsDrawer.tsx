import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { AttachmentMetaDto } from "@/ipc/types";
import { useDialogA11y } from "./useDialogA11y";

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

export function AttachmentsDrawer({
  client,
  target,
  lockEpoch,
  sessionGenRef,
  onClose,
  onDataUpdated,
  onLockedError,
}: AttachmentsDrawerProps) {
  const { locale, t, formatError } = useI18n();
  const numFmt = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const localGenRef = useRef(0);
  const prevLockEpochRef = useRef(lockEpoch);
  const mountedRef = useRef(true);
  const activeTargetKey = target ? `${target.recordTable}:${target.recordId}` : null;
  const activeTargetKeyRef = useRef<string | null>(activeTargetKey);
  activeTargetKeyRef.current = activeTargetKey;

  if (prevLockEpochRef.current !== lockEpoch) {
    prevLockEpochRef.current = lockEpoch;
    localGenRef.current += 1;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      localGenRef.current += 1;
    };
  }, []);

  useDialogA11y({
    open: Boolean(target),
    containerRef: dialogRef,
    onClose,
  });

  const captureSessionToken = useCallback(
    () => ({
      sessionGen: sessionGenRef?.current ?? 0,
      localGen: localGenRef.current,
      targetKey: activeTargetKeyRef.current,
    }),
    [sessionGenRef],
  );

  const isSessionTokenValid = useCallback(
    (token: { sessionGen: number; localGen: number; targetKey: string | null }) =>
      mountedRef.current &&
      (sessionGenRef ? sessionGenRef.current === token.sessionGen : true) &&
      localGenRef.current === token.localGen &&
      activeTargetKeyRef.current === token.targetKey,
    [sessionGenRef],
  );

  const [items, setItems] = useState<AttachmentMetaDto[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [notesInput, setNotesInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  const formatByteLen = (byteLen: number): string => {
    if (byteLen >= 1024 * 1024) {
      const whole = Math.floor(byteLen / (1024 * 1024));
      const tenths = Math.floor(((byteLen % (1024 * 1024)) * 10) / (1024 * 1024));
      return t("att-size-mb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
    }
    if (byteLen >= 1024) {
      const whole = Math.floor(byteLen / 1024);
      const tenths = Math.floor(((byteLen % 1024) * 10) / 1024);
      return t("att-size-kb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
    }
    return t("att-size-bytes", { value: numFmt.format(byteLen) });
  };

  // Wipe all attachment metadata & transient form state immediately on lock.
  useEffect(() => {
    setItems([]);
    setSelectedFile(null);
    setNotesInput("");
    setBanner(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [lockEpoch]);

  // Listing metadata ONLY — NEVER calls read_attachment_bytes on drawer open!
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
      setItems(metaList);
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    }
  }, [captureSessionToken, client, formatError, isSessionTokenValid, onLockedError, target]);

  useEffect(() => {
    setBanner(null);
    setSelectedFile(null);
    setNotesInput("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (target) {
      void loadMeta();
    } else {
      setItems([]);
    }
  }, [target, loadMeta]);

  if (!target) {
    return null;
  }

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      return;
    }
    const token = captureSessionToken();
    setBusy(true);
    setBanner(null);
    try {
      const bytes = await readFileAsBytes(selectedFile);
      if (!isSessionTokenValid(token)) {
        return;
      }
      const bytesBase64 = uint8ToBase64(bytes);
      const saved = await client.addAttachment({
        record_table: target.recordTable,
        record_id: target.recordId,
        filename: selectedFile.name,
        mime_type: selectedFile.type || "application/octet-stream",
        bytes_base64: bytesBase64,
        notes: notesInput.trim() || null,
      });
      if (!isSessionTokenValid(token)) {
        return;
      }
      setSelectedFile(null);
      setNotesInput("");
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
      setBanner({ kind: "success", text: t("att-uploaded", { filename: saved.filename }) });
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  // Explicit single-item blob read ONLY on user download click.
  const handleDownload = async (meta: AttachmentMetaDto) => {
    const token = captureSessionToken();
    setBusy(true);
    setBanner(null);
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
      setBanner({
        kind: "success",
        text: t("att-downloaded", {
          filename: payload.meta.filename,
          size: formatByteLen(bytes.length),
        }),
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
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleDelete = async (meta: AttachmentMetaDto) => {
    const token = captureSessionToken();
    setBusy(true);
    setBanner(null);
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
      setBanner({ kind: "success", text: t("att-deleted", { filename: meta.filename }) });
    } catch (err) {
      if (!isSessionTokenValid(token)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      if (mountedRef.current) {
        setBusy(false);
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
    >
      <aside className="drawer-panel">
        <div className="modal-header">
          <div>
            <h2 id="attachments-drawer-title">{t("att-title")}</h2>
            <div className="field-hint">
              {t("att-subtitle", { name: target.recordLabel })}
            </div>
          </div>
          <button type="button" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <div className="banner banner--info" data-testid="att-export-note">
          <span>{t("att-export-note")}</span>
        </div>

        {banner && (
          <div
            className={`banner banner--${banner.kind}`}
            role={banner.kind === "error" ? "alert" : "status"}
            data-testid="att-banner"
          >
            <span>{banner.text}</span>
          </div>
        )}

        <form
          className="secret-box"
          data-testid="att-upload-form"
          onSubmit={(e) => void handleUpload(e)}
        >
          <strong>{t("att-upload-title")}</strong>
          <label className="field">
            <span>{t("att-file-label")}</span>
            <input
              ref={fileInputRef}
              type="file"
              data-testid="att-file-input"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <label className="field">
            <span>{t("att-notes-label")}</span>
            <input
              type="text"
              data-testid="att-notes-input"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || !selectedFile}
            data-testid="att-upload-btn"
          >
            {t("att-upload-submit")}
          </button>
        </form>

        <section className="secret-box" data-testid="att-list">
          {items.length === 0 ? (
            <p className="muted-text" data-testid="att-empty">
              {t("att-empty")}
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("att-col-filename")}</th>
                    <th>{t("att-col-type")}</th>
                    <th>{t("att-col-size")}</th>
                    <th>{t("att-col-actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((att) => (
                    <tr key={att.id} data-testid={`att-row-${att.id}`}>
                      <td>
                        <strong>{att.filename}</strong>
                        {att.notes && <div className="muted-text">{att.notes}</div>}
                      </td>
                      <td className="mono">{att.mime_type}</td>
                      <td className="mono">{formatByteLen(att.byte_len)}</td>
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
                            disabled={busy}
                            data-testid={`att-delete-${att.id}`}
                            onClick={() => void handleDelete(att)}
                          >
                            {t("att-delete")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
