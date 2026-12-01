// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { useDialogA11y } from "./useDialogA11y";

export interface ConfirmDialogOptions {
  /** Short dialog title (falls back to localized "Confirm action" / "Confirm delete"). */
  readonly title?: string;
  /** Body text explaining the consequence of confirming. */
  readonly message: string;
  /** Optional secondary warning line rendered prominently above buttons. */
  readonly warning?: string;
  /** Primary action button label (defaults to "Delete" when `danger` else "Confirm"). */
  readonly confirmLabel?: string;
  /** Cancel button label (defaults to "Cancel"). */
  readonly cancelLabel?: string;
  /** Renders the confirm button with `btn-danger` styling (default `true`). */
  readonly danger?: boolean;
  /**
   * When `true` (default), skips the dialog and resolves `true` immediately
   * unless `confirmBeforeDelete` is enabled (either via this call or the provider).
   * Set to `false` for high-impact actions that should always confirm.
   */
  readonly respectDeleteSetting?: boolean;
  /** Optional per-call override for `confirm_before_delete`. */
  readonly confirmBeforeDelete?: boolean;
}

interface PendingConfirmRequest {
  readonly id: number;
  readonly options: ConfirmDialogOptions;
  readonly resolve: (confirmed: boolean) => void;
}

export interface ConfirmDialogController {
  confirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  dismissConfirmDialog: () => void;
}

interface ConfirmDialogStore {
  readonly controller: ConfirmDialogController;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PendingConfirmRequest | null;
  setDefaultConfirmBeforeDelete: (enabled: boolean) => void;
  resolveById: (id: number, confirmed: boolean) => void;
  dispose: () => void;
}

const NOOP_CONFIRM_CONTROLLER: ConfirmDialogController = {
  // Fail closed when rendered outside ConfirmDialogProvider unless explicitly bypassed by setting.
  confirm: async (options) =>
    (options.respectDeleteSetting ?? true) && options.confirmBeforeDelete === false,
  dismissConfirmDialog: () => {},
};

const ConfirmDialogContext = createContext<ConfirmDialogController>(NOOP_CONFIRM_CONTROLLER);

const mountedStores = new Set<ConfirmDialogStore>();

/**
 * Synchronously dismisses any open confirmation dialog (resolving its Promise to
 * `false`). Safe to call from lock/purge/disconnect paths.
 */
export function dismissConfirmDialog(): void {
  for (const store of mountedStores) {
    store.controller.dismissConfirmDialog();
  }
}

export function useConfirmDialog(): ConfirmDialogController {
  return useContext(ConfirmDialogContext);
}

function createConfirmDialogStore(initialConfirmBeforeDelete: boolean): ConfirmDialogStore {
  let active: PendingConfirmRequest | null = null;
  let queue: PendingConfirmRequest[] = [];
  let nextId = 1;
  let defaultConfirmBeforeDelete = initialConfirmBeforeDelete;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const advance = () => {
    active = queue.shift() ?? null;
    emit();
  };

  const resolveById = (id: number, confirmed: boolean) => {
    if (!active || active.id !== id) {
      return;
    }
    const current = active;
    active = null;
    current.resolve(confirmed);
    advance();
  };

  const dismissAll = () => {
    const hadActive = active !== null || queue.length > 0;
    const toCancel: PendingConfirmRequest[] = [];
    if (active) {
      toCancel.push(active);
      active = null;
    }
    if (queue.length > 0) {
      toCancel.push(...queue);
      queue = [];
    }
    if (hadActive) {
      emit();
    }
    for (const req of toCancel) {
      req.resolve(false);
    }
  };

  const controller: ConfirmDialogController = {
    confirm(options: ConfirmDialogOptions): Promise<boolean> {
      const respectSetting = options.respectDeleteSetting ?? true;
      const shouldConfirm = respectSetting
        ? Boolean(options.confirmBeforeDelete ?? defaultConfirmBeforeDelete)
        : true;
      if (!shouldConfirm) {
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        const req: PendingConfirmRequest = {
          id: nextId++,
          options,
          resolve,
        };
        if (active === null) {
          active = req;
          emit();
        } else {
          queue.push(req);
        }
      });
    },
    dismissConfirmDialog: dismissAll,
  };

  return {
    controller,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return active;
    },
    setDefaultConfirmBeforeDelete(enabled: boolean) {
      defaultConfirmBeforeDelete = enabled;
    },
    resolveById,
    dispose() {
      dismissAll();
    },
  };
}

const ConfirmDialogModal = memo(function ConfirmDialogModal({
  request,
  onResolve,
}: {
  request: PendingConfirmRequest;
  onResolve: (id: number, confirmed: boolean) => void;
}) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const resolvedRef = useRef(false);
  const backdropDownRef = useRef(false);
  const titleId = useId();
  const descId = useId();
  const warningId = useId();

  const handleResolve = useCallback(
    (confirmed: boolean) => {
      if (resolvedRef.current) {
        return;
      }
      resolvedRef.current = true;
      onResolve(request.id, confirmed);
    },
    [onResolve, request.id],
  );

  useDialogA11y({
    open: true,
    containerRef: panelRef,
    onClose: () => handleResolve(false),
  });

  const { options } = request;
  const isDanger = options.danger ?? true;
  const title =
    options.title ?? (isDanger ? t("confirm-dialog-delete-title") : t("confirm-dialog-default-title"));
  const confirmLabel =
    options.confirmLabel ?? (isDanger ? t("nw-action-delete") : t("confirm-dialog-confirm"));
  const cancelLabel = options.cancelLabel ?? t("dialog-cancel");
  const describedBy = options.warning ? `${descId} ${warningId}` : descId;

  return (
    <div
      className="modal-backdrop confirm-dialog-backdrop"
      data-testid="confirm-dialog-backdrop"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onPointerCancel={() => {
        backdropDownRef.current = false;
      }}
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          handleResolve(false);
        }
        backdropDownRef.current = false;
      }}
    >
      <div
        ref={panelRef}
        className="modal-panel confirm-dialog-panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        data-testid="confirm-dialog"
      >
        <div className="modal-header">
          <h3 id={titleId}>{title}</h3>
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={() => handleResolve(false)}
            data-testid="confirm-dialog-close"
          >
            {t("settings-close")}
          </button>
        </div>
        <div className="modal-body confirm-dialog-body">
          <p id={descId} className="confirm-dialog-message" data-testid="confirm-dialog-message">
            {options.message}
          </p>
          {options.warning && (
            <p
              id={warningId}
              className="confirm-dialog-warning"
              data-testid="confirm-dialog-warning"
            >
              {options.warning}
            </p>
          )}
        </div>
        <div className="modal-footer confirm-dialog-footer">
          <button
            type="button"
            className="btn-sm btn-subtle"
            data-autofocus="true"
            onClick={() => handleResolve(false)}
            data-testid="confirm-dialog-cancel"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={isDanger ? "btn-sm btn-danger" : "btn-sm btn-primary"}
            onClick={() => handleResolve(true)}
            data-testid="confirm-dialog-confirm"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
});

const ConfirmDialogOverlay = memo(function ConfirmDialogOverlay({
  store,
}: {
  store: ConfirmDialogStore;
}) {
  const active = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!active) {
    return null;
  }
  return <ConfirmDialogModal key={active.id} request={active} onResolve={store.resolveById} />;
});

export interface ConfirmDialogProviderProps {
  confirmBeforeDelete?: boolean;
  lockEpoch?: number;
  children: ReactNode;
}

export function ConfirmDialogProvider({
  confirmBeforeDelete = true,
  lockEpoch = 0,
  children,
}: ConfirmDialogProviderProps) {
  const storeRef = useRef<ConfirmDialogStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = createConfirmDialogStore(confirmBeforeDelete);
  }
  const store = storeRef.current;
  const prevLockEpochRef = useRef(lockEpoch);

  useLayoutEffect(() => {
    if (prevLockEpochRef.current !== lockEpoch) {
      prevLockEpochRef.current = lockEpoch;
      store.controller.dismissConfirmDialog();
    }
  }, [lockEpoch, store]);

  useLayoutEffect(() => {
    store.setDefaultConfirmBeforeDelete(confirmBeforeDelete);
  }, [confirmBeforeDelete, store]);

  useEffect(() => {
    mountedStores.add(store);
    return () => {
      mountedStores.delete(store);
      store.dispose();
    };
  }, [store]);

  return (
    <ConfirmDialogContext.Provider value={store.controller}>
      {children}
      <ConfirmDialogOverlay store={store} />
    </ConfirmDialogContext.Provider>
  );
}
