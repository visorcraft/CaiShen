// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useSyncExternalStore, type ReactNode } from "react";

export interface LiveAnnouncementSnapshot {
  readonly message: string;
  readonly revision: number;
  readonly toggle: boolean;
}

export interface LiveAnnouncerController {
  readonly announce: (message: string) => void;
  readonly clear: () => void;
}

interface LiveAnnouncerStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => LiveAnnouncementSnapshot;
  announce: (message: string) => void;
  clear: () => void;
}

const INITIAL_SNAPSHOT: LiveAnnouncementSnapshot = Object.freeze({
  message: "",
  revision: 0,
  toggle: false,
});

function createLiveAnnouncerStore(): LiveAnnouncerStore {
  let snapshot: LiveAnnouncementSnapshot = INITIAL_SNAPSHOT;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const announce = (rawMessage: string) => {
    const trimmed = rawMessage.trim();
    if (!trimmed) {
      return;
    }
    const isRepeat = snapshot.message === trimmed;
    snapshot = Object.freeze({
      message: trimmed,
      revision: snapshot.revision + 1,
      toggle: isRepeat ? !snapshot.toggle : false,
    });
    emit();
  };

  const clear = () => {
    if (snapshot.message === "") {
      return;
    }
    snapshot = Object.freeze({
      message: "",
      revision: snapshot.revision + 1,
      toggle: false,
    });
    emit();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    announce,
    clear,
  };
}

const defaultStore = createLiveAnnouncerStore();

/**
 * Announces a polite non-secret status message to assistive technology.
 * Never pass monetary amounts, account numbers, or secret values here.
 */
export function announcePolite(message: string): void {
  defaultStore.announce(message);
}

/**
 * Synchronously clears the active ARIA live announcement (e.g. on ledger lock).
 */
export function clearAnnouncement(): void {
  defaultStore.clear();
}

const STABLE_CONTROLLER: LiveAnnouncerController = Object.freeze({
  announce: announcePolite,
  clear: clearAnnouncement,
});

/**
 * Returns stable `{ announce, clear }` callbacks without subscribing to store updates,
 * ensuring sibling consumers experience zero re-renders when announcements fire.
 */
export function useLiveAnnouncer(): LiveAnnouncerController {
  return STABLE_CONTROLLER;
}

/**
 * Render-isolated polite ARIA live region backed by `useSyncExternalStore`.
 * Mount once at the application root so assistive technologies observe mutations reliably.
 */
export const LiveAnnouncerRegion = memo(function LiveAnnouncerRegion() {
  const snapshot = useSyncExternalStore(
    defaultStore.subscribe,
    defaultStore.getSnapshot,
    defaultStore.getSnapshot,
  );
  // Alternate a trailing zero-width space when identical messages fire back-to-back
  // so screen readers reliably detect a text mutation without unmounting the live region.
  const displayText = snapshot.message
    ? snapshot.toggle
      ? `${snapshot.message}\u200B`
      : snapshot.message
    : "";

  return (
    <div
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="live-announcer"
      data-announcement-revision={snapshot.revision}
    >
      {displayText}
    </div>
  );
});

export interface LiveAnnouncerProviderProps {
  children: ReactNode;
}

export function LiveAnnouncerProvider({ children }: LiveAnnouncerProviderProps) {
  return (
    <>
      {children}
      <LiveAnnouncerRegion />
    </>
  );
}
