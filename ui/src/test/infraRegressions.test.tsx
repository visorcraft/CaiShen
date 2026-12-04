import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { RootErrorBoundary, ScreenErrorBoundary } from "@/hooks/ScreenErrorBoundary";
import {
  bookDataReducer,
  createEmptyBookDataState,
  findSelectedAccountRow,
} from "@/hooks/useBookDataStore";
import { useDevicePreferences } from "@/hooks/useDevicePreferences";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import { useIdleLock } from "@/hooks/useIdleLock";
import { BoundedLruCache } from "@/i18n/cache";
import {
  I18nProvider,
  errorCodeToMessageId,
  formatMessageFromBundles,
  getLocaleDisplayName,
  normalizeLanguagePreference,
  translateMessage,
  useI18n,
} from "@/i18n/I18nProvider";
import {
  KNOWN_FIELD_LABEL_KEYS,
  KNOWN_SEARCH_TABLE_KEYS,
  localizeFieldName,
  localizeSearchTableName,
} from "@/i18n/fieldLabels";
import {
  computeUtilizationDecimalString,
  decimalRateToRationalStrings,
  formatCivilDate,
  formatInteger,
  formatMoneyExact,
  formatRationalRate,
  formatUtilization,
  minorUnitsToDecimalString,
  parseStrictBigInt,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import {
  IpcClientError,
  KNOWN_IPC_ERROR_CODES,
  createClient,
  hasIpcErrorCode,
  isConflictIpcError,
  isDisconnectedIpcError,
  isIpcClientError,
  isLockedIpcError,
  normalizeIpcError,
  type IpcTransport,
} from "@/ipc/client";
import {
  KNOWN_IPC_ERROR_CODE_LIST,
  type DeviceSettingsDto,
  type RegisterFilterDto,
  type SearchHitDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Wave 1 Infrastructure Regressions (hooks, bounded caches, formatting, IPC errors)", () => {
  it("BoundedLruCache enforces max capacity, refreshes recency on get, and rejects invalid capacities", () => {
    expect(() => new BoundedLruCache<string, number>(0)).toThrow(RangeError);
    expect(() => new BoundedLruCache<string, number>(-3)).toThrow(RangeError);
    expect(() => new BoundedLruCache<string, number>(1.5)).toThrow(RangeError);

    const cache = new BoundedLruCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    // Touch "a" so "b" becomes least recently used.
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);

    expect(cache.size).toBe(2);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
    expect(cache.get("c")).toBe(3);

    // Updating an existing key does not evict another entry.
    cache.set("a", 10);
    expect(cache.size).toBe(2);
    expect(cache.get("a")).toBe(10);
    expect(cache.get("c")).toBe(3);

    cache.clear();
    expect(cache.size).toBe(0);
  });

  it("format.ts rejects impossible civil dates, formats negative rational rates cleanly, and guards malformed money inputs", () => {
    // Impossible calendar dates must NOT roll over to the next month/year.
    expect(formatCivilDate("2026-02-31", "en-US")).toBe("2026-02-31");
    expect(formatCivilDate("2025-02-29", "en-US")).toBe("2025-02-29");
    expect(formatCivilDate("2026-13-01", "en-US")).toBe("2026-13-01");
    // Valid leap day still formats cleanly.
    expect(formatCivilDate("2024-02-29", "en-US")).toContain("29");
    expect(formatCivilDate("2024-02-29", "en-US")).toContain("Feb");

    // Negative rational rates must never produce "-.25" or "0.-1".
    expect(formatRationalRate("-1", "4")).toBe("-0.25");
    expect(formatRationalRate("-1", "100")).toBe("-0.01");
    expect(formatRationalRate("-5", "2")).toBe("-2.5");
    expect(formatRationalRate("-0", "4")).toBe("0");
    expect(formatRationalRate("1", "3")).toBe("1/3");
    expect(formatRationalRate("-2", "6")).toBe("-1/3");
    expect(formatRationalRate("3", "0")).toBe("3/0");

    // Malformed minor units string returns fallback instead of throwing SyntaxError.
    expect(formatMoneyExact("not-a-number", "USD", 2, "en", "-")).toBe("-");
    expect(formatMoneyExact("12.34", "USD", 2, "en", "-")).toBe("-");
    // Invalid scale falls back safely to currency default scale.
    expect(formatMoneyExact("500", "USD", -1, "en")).toContain("5.00");
    expect(minorUnitsToDecimalString("-5", 2)).toBe("-0.05");

    // Explicit sign strings and non-finite utilization values.
    expect(formatUtilization("+0.5", "en-US")).toBe("50.0%");
    expect(formatUtilization("NaN", "en-US", "-")).toBe("-");
    expect(formatUtilization(Number.POSITIVE_INFINITY, "en-US", "-")).toBe("-");
  });

  it("normalizeIpcError handles structured payloads, nested errors, JSON-wrapped Errors, bare known codes, and sanitizes bad details", () => {
    const existing = new IpcClientError("locked", { source: "test" });
    expect(normalizeIpcError(existing)).toBe(existing);
    expect(isIpcClientError(existing)).toBe(true);
    expect(isIpcClientError(new Error("nope"))).toBe(false);

    // Direct object with whitespace code falls back to internal; non-record details are dropped.
    expect(normalizeIpcError({ code: "   " }).code).toBe("internal");
    const badDetails = normalizeIpcError({ code: "conflict", details: ["bad"] });
    expect(badDetails.code).toBe("conflict");
    expect(badDetails.details).toBeUndefined();

    // Nested `{ error: { code, details } }` wrapper shape.
    const nested = normalizeIpcError({ error: { code: "book_busy", details: { pid: 42 } } });
    expect(nested.code).toBe("book_busy");
    expect(nested.details).toEqual({ pid: 42 });

    // Bare known code strings (e.g. "locked", "disconnected") are preserved instead of becoming "internal".
    expect(normalizeIpcError("locked").code).toBe("locked");
    expect(normalizeIpcError(" disconnected ").code).toBe("disconnected");
    expect(hasIpcErrorCode("wrong_passphrase", "wrong_passphrase")).toBe(true);
    expect(normalizeIpcError("arbitrary unknown error text").code).toBe("internal");

    // Error instance wrapping JSON payload (Tauri Error serialization edge case).
    const wrappedJson = new Error(JSON.stringify({ code: "disconnected", details: { retry: true } }));
    const parsedWrapped = normalizeIpcError(wrappedJson);
    expect(parsedWrapped.code).toBe("disconnected");
    expect(parsedWrapped.details).toEqual({ retry: true });

    // Error instance with bare known error code message.
    expect(normalizeIpcError(new Error("locked")).code).toBe("locked");

    // Every KnownIpcErrorCode has a matching Fluent `error-*` message in en & th.
    for (const code of KNOWN_IPC_ERROR_CODES) {
      const msgId = errorCodeToMessageId(code);
      expect(msgId, `missing Fluent error message for IPC code '${code}'`).not.toBeNull();
      expect(translateMessage("en", msgId!)).not.toBe(msgId);
      expect(translateMessage("th", msgId!)).not.toBe(msgId);
    }

    // Also verify helper utilities.
    expect(normalizeLanguagePreference("SYSTEM")).toBe("system");
    expect(getLocaleDisplayName("en", "en")).toBe("English");
    expect(formatMessageFromBundles(undefined, undefined, "missing-id")).toBe("missing-id");
  });

  it("useDevicePreferences ignores stale initial getDeviceSettings response after a user preference edit and flushes debounced layouts on unmount", async () => {
    const hydrateGate = deferred<DeviceSettingsDto>();
    const savedPayloads: DeviceSettingsDto[] = [];

    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "get_device_settings") {
          return (await hydrateGate.promise) as T;
        }
        if (command === "save_device_settings") {
          savedPayloads.push(args?.settings as DeviceSettingsDto);
          return undefined as T;
        }
        throw new Error(`Unexpected command ${command}`);
      },
    };
    const client = createClient(transport);

    const { result, unmount } = renderHook(() => useDevicePreferences(client));

    // User switches theme to "oled-black" BEFORE initial get_device_settings finishes.
    act(() => {
      result.current.updateSettings({
        ...result.current.settings,
        theme: "oled-black",
      });
    });
    expect(result.current.settings.theme).toBe("oled-black");

    // Now stale hydration arrives with "light" -> MUST NOT overwrite "oled-black"!
    await act(async () => {
      hydrateGate.resolve({
        theme: "light",
        language: "th",
        high_contrast: false,
        reduced_motion: false,
        density: "normal",
        register_layouts: {},
      });
      await Promise.resolve();
    });
    expect(result.current.settings.theme).toBe("oled-black");

    // Save register layout (debounced 300ms) -> unmounting flushes it immediately!
    const countBeforeLayout = savedPayloads.length;
    act(() => {
      result.current.saveRegisterLayout("register:all", {
        order: ["name", "balance"],
        hidden: ["notes"],
        widths: { name: 260 },
      });
    });
    expect(savedPayloads.length).toBe(countBeforeLayout);

    unmount();
    expect(savedPayloads.length).toBe(countBeforeLayout + 1);
    expect(savedPayloads.at(-1)?.register_layouts["register:all"]?.widths.name).toBe(260);
  });

  it("useIdleLock fires idle lock after inactivity, extends window on user activity, and clears cleanly when locked", () => {
    vi.useFakeTimers();
    const onLock = vi.fn();

    const { rerender } = renderHook(
      ({ unlocked, idleMinutes }) =>
        useIdleLock({
          unlocked,
          idleMinutes,
          isMobile: false,
          onLock,
        }),
      { initialProps: { unlocked: true, idleMinutes: 1 } },
    );

    // Advance 40s, then record mouse activity -> should NOT lock at 60s!
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    fireEvent(window, new Event("mousemove"));

    act(() => {
      vi.advanceTimersByTime(30_000); // 70s total, only 30s since activity
    });
    expect(onLock).not.toHaveBeenCalled();

    // Advance remaining 30s with no activity -> idle lock fires!
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(onLock).toHaveBeenCalledWith("idle");

    // Locking cancels any future timer.
    onLock.mockClear();
    rerender({ unlocked: false, idleMinutes: 1 });
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(onLock).not.toHaveBeenCalled();
  });

  it("useBookSession recovers cleanly when a register filter IPC fails transiently (no wedged stale view) and purges immediately on disconnected error", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "qa-infra-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "qa-infra-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "15000",
          converted_balance_minor: "15000",
          staleness: "fresh",
        }),
      ],
    });

    let failNextCardsFilter = true;
    let triggerDisconnectedOnAgenda = false;
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (
          command === "list_accounts" &&
          failNextCardsFilter &&
          (args?.filter as RegisterFilterDto | undefined)?.filter_value === "qa-infra-card"
        ) {
          failNextCardsFilter = false;
          throw { code: "internal" };
        }
        if (command === "get_agenda" && triggerDisconnectedOnAgenda) {
          throw "disconnected";
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // The column filter fails transiently once and shows an error banner.
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.selectOptions(screen.getByLabelText("Filter column"), "name");
    await user.type(screen.getByLabelText("Filter value"), "qa-infra-card");
    await screen.findByRole("alert");

    // Navigate away and back to Register to retry the filter.
    await user.click(screen.getByRole("button", { name: /^Needs review/i }));
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();
      expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();
    });

    // Trigger bare "disconnected" error string on Reminders -> synchronously purges rows and renders DisconnectedScreen!
    triggerDisconnectedOnAgenda = true;
    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    expect(await screen.findByTestId("disconnected-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("balance-cell-2")).not.toBeInTheDocument();
  });

  it("Wave 2 (I-06): bookDataReducer atomically purges all book slices, patches rows/custom values cleanly, and resolves selected rows", () => {
    const row1 = makeQaRow({ id: 1, name: "Checking", balance_minor: "10000", version: 1 });
    const row2 = makeQaRow({ id: 2, name: "Card", balance_minor: "5000", version: 2 });

    let state = createEmptyBookDataState();
    state = bookDataReducer(state, {
      type: "SET_ACCOUNTS",
      accountsView: {
        rows: [row1, row2],
        footer: state.accountsView.footer,
        snapshot: null,
        filterable_fields: ["name"],
      },
    });
    expect(findSelectedAccountRow(state, 2)?.name).toBe("Card");

    // Local balance patch updates row1 & footer immediately.
    const updatedRow1 = { ...row1, balance_minor: "25000", version: 2 };
    state = bookDataReducer(state, {
      type: "PATCH_BALANCE_SAVED",
      res: {
        outcome: "applied",
        row: updatedRow1,
        footer: { ...state.accountsView.footer, visible_total_minor: "30000" },
        snapshot: null,
      },
    });
    expect(state.accountsView.rows[0]?.balance_minor).toBe("25000");
    expect(state.accountsView.footer.visible_total_minor).toBe("30000");

    // Local custom column patch inserts, bumps row version, then deletes on null.
    state = bookDataReducer(state, {
      type: "PATCH_CUSTOM_VALUE_SAVED",
      defId: 9,
      recordId: 1,
      saved: { id: 99, column_def_id: 9, record_id: 1, value_text: "gold", version: 1 },
      nextRowVersion: 3,
    });
    expect(state.customColumnValues).toHaveLength(1);
    expect(state.accountsView.rows[0]?.version).toBe(3);

    state = bookDataReducer(state, {
      type: "PATCH_CUSTOM_VALUE_SAVED",
      defId: 9,
      recordId: 1,
      saved: null,
      nextRowVersion: 4,
    });
    expect(state.customColumnValues).toHaveLength(0);
    expect(state.accountsView.rows[0]?.version).toBe(4);

    // Atomic PURGE_ALL clears every slice in one transition.
    state = bookDataReducer(state, { type: "PURGE_ALL" });
    expect(state.accountsView.rows).toHaveLength(0);
    expect(state.people).toHaveLength(0);
    expect(state.customColumnValues).toHaveLength(0);
    expect(findSelectedAccountRow(state, 1)).toBeNull();
  });

  it("Wave 2 (I-06): global search routes hits for secondary tables (property, vehicle, loyalty_program, identity_document, service) to their screens", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    const mockHits: SearchHitDto[] = [
      { table: "property", record_id: 10, field: "nickname", label: "Maple House" },
      { table: "vehicle", record_id: 20, field: "nickname", label: "Civic Touring" },
      { table: "loyalty_program", record_id: 30, field: "name", label: "SkyMiles" },
      { table: "identity_document", record_id: 40, field: "doc_type", label: "Passport" },
      { table: "service", record_id: 50, field: "name", label: "Fiber Internet" },
    ];
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "search_book") {
          return mockHits as T;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    const checkRoute = async (label: string, expectedHeading: RegExp) => {
      fireEvent.change(searchInput, { target: { value: "" } });
      fireEvent.change(searchInput, { target: { value: `find-${label}` } });
      const hitBtn = await screen.findByRole("option", { name: new RegExp(label, "i") });
      await user.click(hitBtn);
      expect(await screen.findByRole("heading", { name: expectedHeading })).toBeInTheDocument();
    };

    await checkRoute("Maple House", /Assets & property/i);
    await checkRoute("Civic Touring", /Assets & property/i);
    await checkRoute("SkyMiles", /Loyalty/i);
    await checkRoute("Passport", /Identity/i);
    await checkRoute("Fiber Internet", /Budget/i);
  });

  it("Wave 2 (I-06): shared-entity sequence guard prevents slow refreshBudget properties from overwriting newer Loans & Property data", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    await backend.client.createProperty({
      nickname: "Initial Condo",
      kind: "primary_residence",
      primary_owner_id: 1,
    });

    const slowBudgetPropsGate = deferred<void>();
    let listPropsCall = 0;
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "list_properties") {
          listPropsCall += 1;
          const callNum = listPropsCall;
          const res = await backend.transport.invoke<T>(command, args);
          if (callNum === 1) {
            // Stall Budget's background properties fetch while Loans & Property fetches newer data!
            await slowBudgetPropsGate.promise;
          }
          return res;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open Budget -> kicks off stalled list_properties #1 (with only "Initial Condo").
    await user.click(screen.getByRole("button", { name: /^Budget/i }));
    await waitFor(() => {
      expect(listPropsCall).toBe(1);
    });

    // Add a newer property in backend, then switch to Loans & property -> fetches fresh list_properties #2!
    await backend.client.createProperty({
      nickname: "Newer Lakehouse",
      kind: "rental",
      primary_owner_id: 1,
    });
    await user.click(screen.getByRole("button", { name: /^Assets & property/i }));
    await user.click(await screen.findByRole("tab", { name: /Propert/i }));
    expect(await screen.findByText("Newer Lakehouse")).toBeInTheDocument();

    // Now release the stale Budget list_properties #1 -> MUST be dropped so Newer Lakehouse stays visible!
    slowBudgetPropsGate.resolve();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByText("Newer Lakehouse")).toBeInTheDocument();
  });

  it("Wave 2 (I-07): ScreenErrorBoundary isolates render failures with localized fallback and recovers on Retry or resetKey change", async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onRetry = vi.fn();

    let shouldThrow = true;
    function FlakyScreen() {
      if (shouldThrow) {
        throw new Error("simulated render failure");
      }
      return <div data-testid="recovered-screen">Healthy screen</div>;
    }

    try {
      const { rerender } = render(
        <I18nProvider initialLocale="en">
          <ScreenErrorBoundary resetKey="register:0" onRetry={onRetry}>
            <FlakyScreen />
          </ScreenErrorBoundary>
        </I18nProvider>,
      );

      const fallback = screen.getByTestId("screen-error-boundary");
      expect(fallback).toHaveAttribute("role", "alert");
      expect(fallback).toHaveTextContent("Something went wrong on this screen");
      expect(fallback).not.toHaveTextContent("simulated render failure");

      // Fix underlying condition and click Reload screen -> recovers cleanly & invokes onRetry!
      shouldThrow = false;
      await user.click(screen.getByTestId("screen-error-retry-btn"));
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("recovered-screen")).toBeInTheDocument();

      // Trigger another error and verify changing resetKey (e.g., switching screen/locking) auto-resets!
      shouldThrow = true;
      rerender(
        <I18nProvider initialLocale="en">
          <ScreenErrorBoundary resetKey="budget:0" onRetry={onRetry}>
            <FlakyScreen />
          </ScreenErrorBoundary>
        </I18nProvider>,
      );
      expect(screen.getByTestId("screen-error-boundary")).toBeInTheDocument();

      shouldThrow = false;
      rerender(
        <I18nProvider initialLocale="en">
          <ScreenErrorBoundary resetKey="agenda:0" onRetry={onRetry}>
            <FlakyScreen />
          </ScreenErrorBoundary>
        </I18nProvider>,
      );
      expect(screen.getByTestId("recovered-screen")).toBeInTheDocument();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it("Wave 2 (I-08 & I-10): hardens quote-rate parsing against malformed commas/DoS, supports Thai numerals & leading decimals, and provides IPC error predicates", async () => {
    // Leading decimals & Thai numerals in money sanitizer.
    expect(trySanitizeMoneyInput(".50", "en-US")).toEqual({ ok: true, value: "0.50" });
    expect(trySanitizeMoneyInput("$.50", "en-US")).toEqual({ ok: true, value: "0.50" });
    expect(trySanitizeMoneyInput("($.50)", "en-US")).toEqual({ ok: true, value: "-0.50" });
    expect(trySanitizeMoneyInput(",50", "de-DE")).toEqual({ ok: true, value: "0.50" });
    expect(trySanitizeMoneyInput("฿๑,๒๕๐.๕๐", "th")).toEqual({ ok: true, value: "1250.50" });
    expect(trySanitizeMoneyInput(".", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput(",", "de-DE").ok).toBe(false);
    expect(trySanitizeMoneyInput("100.", "en-US").ok).toBe(false);

    // Quote-rate parser: leading-dot, valid thousands, Thai digits, malformed comma rejection, and DoS bound.
    expect(decimalRateToRationalStrings(".03")).toEqual({ numerator: "3", denominator: "100" });
    expect(decimalRateToRationalStrings("60,000.5")).toEqual({
      numerator: "120001",
      denominator: "2",
    });
    expect(decimalRateToRationalStrings("๓๕.๒๕")).toEqual({ numerator: "141", denominator: "4" });
    expect(decimalRateToRationalStrings("1,23")).toBeNull();
    expect(decimalRateToRationalStrings(".")).toBeNull();
    expect(decimalRateToRationalStrings("0.00")).toBeNull();

    const t0 = performance.now();
    expect(decimalRateToRationalStrings(`0.${"1".repeat(50_000)}`)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(5);

    // IPC error predicates & mockTransport i64 overflow parity.
    expect(isLockedIpcError("locked")).toBe(true);
    expect(isLockedIpcError("conflict")).toBe(false);
    expect(isDisconnectedIpcError(new Error('{"code":"disconnected"}'))).toBe(true);
    expect(isConflictIpcError({ code: "conflict" })).toBe(true);

    const backend = createMockBackend({ unlocked: true });
    await expect(
      backend.client.parseMoneyInput("92233720368547758.08", "USD"),
    ).rejects.toMatchObject({ code: "money_overflow" });
  });

  it("Wave 3 (I-11 & I-14): rejects blank/hex BigInt strings & non-finite integers, normalizes error codes, syncs I18nProvider initialLocale, and localizes all search tables & field labels", () => {
    // Strict base-10 BigInt parsing rejects whitespace-only & non-decimal radixes.
    expect(parseStrictBigInt("   ")).toBeNull();
    expect(parseStrictBigInt("0x10")).toBeNull();
    expect(parseStrictBigInt("0b101")).toBeNull();
    expect(parseStrictBigInt("0o77")).toBeNull();
    expect(parseStrictBigInt(" -42 ")).toBe(-42n);

    expect(formatInteger("en", "   ")).toBe("");
    expect(formatInteger("en", Number.NaN)).toBe("");
    expect(formatInteger("en", Number.POSITIVE_INFINITY)).toBe("");
    expect(formatInteger("en", "0x10")).toBe("0x10");
    expect(formatInteger("en", "1234567")).toBe("1,234,567");

    expect(() => minorUnitsToDecimalString("   ", 2)).toThrow(SyntaxError);
    expect(formatMoneyExact("   ", "USD", 2, "en", "-")).toBe("-");
    expect(formatMoneyExact("0x10", "USD", 2, "en", "-")).toBe("-");
    expect(computeUtilizationDecimalString("   ", "100")).toBeNull();
    expect(computeUtilizationDecimalString("0x10", "100")).toBeNull();
    expect(formatRationalRate("   ", "4")).toBe("   /4");
    expect(formatRationalRate("0x10", "4")).toBe("0x10/4");

    // errorCodeToMessageId strips optional error- prefix and handles whitespace/case.
    expect(errorCodeToMessageId("  LOCKED  ")).toBe("error-locked");
    expect(errorCodeToMessageId("error_locked")).toBe("error-locked");
    expect(errorCodeToMessageId("error-book-busy")).toBe("error-book-busy");
    expect(errorCodeToMessageId("   ")).toBeNull();

    // Dynamic initialLocale prop update works on standalone I18nProvider.
    function LocaleProbe() {
      const { locale, t } = useI18n();
      return <div data-testid="locale-probe">{`${locale}:${t("nav-register")}`}</div>;
    }
    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <LocaleProbe />
      </I18nProvider>,
    );
    expect(screen.getByTestId("locale-probe")).toHaveTextContent("en:Register");
    rerender(
      <I18nProvider initialLocale="th">
        <LocaleProbe />
      </I18nProvider>,
    );
    expect(screen.getByTestId("locale-probe")).toHaveTextContent("th:ทะเบียนบัญชี");

    // All known search tables & field labels localize into both English and Thai.
    const tEn = (id: Parameters<typeof translateMessage>[1]) => translateMessage("en", id);
    const tTh = (id: Parameters<typeof translateMessage>[1]) => translateMessage("th", id);
    expect(KNOWN_SEARCH_TABLE_KEYS).toHaveLength(21);
    for (const table of KNOWN_SEARCH_TABLE_KEYS) {
      expect(localizeSearchTableName(table, tEn)).not.toBe(table.replace(/_/g, " "));
      expect(localizeSearchTableName(table, tTh)).not.toBe(table.replace(/_/g, " "));
    }
    for (const field of KNOWN_FIELD_LABEL_KEYS) {
      expect(localizeFieldName(field, tTh, "register").length).toBeGreaterThan(0);
    }
    expect(localizeFieldName("url", tEn)).toBe("URL");
    expect(localizeFieldName("login_url", tEn)).toBe("Login URL");
    expect(localizeFieldName("label", tEn)).toBe("Label");
    expect(localizeFieldName("label", tTh)).toBe("ป้ายกำกับ");
  });

  it("Wave 4 (I-16): skips redundant list_accounts on empty undo and avoids stale-filter double-fetch on account search hit", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "Alpha Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "50000",
          converted_balance_minor: "50000",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 2,
          name: "Beta Card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: "15000",
          converted_balance_minor: "15000",
          staleness: "fresh",
        }),
      ],
    });
    const listAccountsFilters: RegisterFilterDto[] = [];
    const searchHits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "Alpha Checking" },
    ];
    const wrappedTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "list_accounts") {
          listAccountsFilters.push((args?.filter ?? {}) as RegisterFilterDto);
        }
        if (command === "search_book") {
          return searchHits as T;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(<App client={createClient(wrappedTransport)} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    // The empty stack hides Undo, and Ctrl+Z must not trigger a redundant list_accounts IPC.
    listAccountsFilters.length = 0;
    expect(screen.queryByTestId("register-undo-btn")).not.toBeInTheDocument();
    const grid = screen.getByTestId("register-grid");
    grid.focus();
    fireEvent.keyDown(grid, { key: "z", ctrlKey: true });
    expect(await screen.findByText("Nothing to undo in this session.")).toBeInTheDocument();
    expect(listAccountsFilters).toHaveLength(0);

    // Apply a backend filter, then click a search hit outside its results.
    await user.click(screen.getByRole("button", { name: "Table tools" }));
    await user.selectOptions(screen.getByLabelText("Filter column"), "name");
    await user.type(screen.getByLabelText("Filter value"), "Beta Card");
    await waitFor(() => {
      expect(screen.getByTestId("balance-cell-2")).toBeInTheDocument();
      expect(screen.queryByTestId("balance-cell-1")).not.toBeInTheDocument();
    });

    listAccountsFilters.length = 0;
    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.change(searchInput, { target: { value: "alpha" } });
    const hitOption = await screen.findByRole("option", { name: /Alpha Checking/i });
    await user.click(hitOption);

    await screen.findByTestId("balance-cell-1");
    // Must perform exactly 1 unfiltered list_accounts fetch (zero stale credit_card pre-fetch).
    expect(listAccountsFilters).toHaveLength(1);
    expect(listAccountsFilters[0]?.filter_value ?? null).toBeNull();
  });

  it("Wave 4 (I-18 & I-19): handles bank trailing-minus & Swiss apostrophe money grouping and localizes all 33 IPC error codes", () => {
    // Bank/mainframe trailing sign support + double-sign rejections.
    expect(trySanitizeMoneyInput("1,234.56-", "en-US")).toEqual({ ok: true, value: "-1234.56" });
    expect(trySanitizeMoneyInput("$1,234.56-", "en-US")).toEqual({ ok: true, value: "-1234.56" });
    expect(trySanitizeMoneyInput("1,234.56- USD", "en-US")).toEqual({
      ok: true,
      value: "-1234.56",
    });
    expect(trySanitizeMoneyInput("1,234.56 -", "en-US")).toEqual({ ok: true, value: "-1234.56" });
    expect(trySanitizeMoneyInput("1,234.56+", "en-US")).toEqual({ ok: true, value: "1234.56" });
    expect(trySanitizeMoneyInput("-1,234.56-", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput("(1,234.56-)", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput("1,234.56--", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput("+100-", "en-US").ok).toBe(false);

    // Swiss apostrophe thousands grouping (ASCII ' and Unicode U+2019) + malformed rejections.
    expect(trySanitizeMoneyInput("CHF 1'234.56", "en-US")).toEqual({ ok: true, value: "1234.56" });
    expect(trySanitizeMoneyInput("1'234'567.89", "en-US")).toEqual({
      ok: true,
      value: "1234567.89",
    });
    expect(trySanitizeMoneyInput("1\u2019234.56", "en-US")).toEqual({ ok: true, value: "1234.56" });
    expect(trySanitizeMoneyInput("1'234,56", "de-DE")).toEqual({ ok: true, value: "1234.56" });
    expect(trySanitizeMoneyInput("1'234", "en-US")).toEqual({ ok: true, value: "1234" });
    expect(trySanitizeMoneyInput("-CHF 1'234.50", "en-US")).toEqual({
      ok: true,
      value: "-1234.50",
    });
    expect(trySanitizeMoneyInput("1'23.56", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput("1'23", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput("1'234 567.89", "en-US").ok).toBe(false);
    expect(trySanitizeMoneyInput("1'234,567.89", "en-US").ok).toBe(false);

    // Unified KNOWN_IPC_ERROR_CODE_LIST <-> KNOWN_IPC_ERROR_CODES & full en/th localization.
    expect(KNOWN_IPC_ERROR_CODES.size).toBe(KNOWN_IPC_ERROR_CODE_LIST.length);
    expect(KNOWN_IPC_ERROR_CODE_LIST.length).toBe(35);
    for (const code of [
      "directory_not_empty",
      "rate_limited",
      "keychain_unavailable",
      "invalid_date",
      "import_blocked_unclassified",
      "import_blocked_conflict",
      "import_already_populated",
      "import_parse",
    ] as const) {
      expect(normalizeIpcError(code).code).toBe(code);
      const msgId = errorCodeToMessageId(code);
      expect(msgId).not.toBeNull();
      expect(translateMessage("en", msgId!)).not.toBe(msgId);
      expect(translateMessage("th", msgId!)).not.toBe(msgId);
    }
  });

  it("Wave 5 (I-21): enforces idle lock across OS sleep/wake clock jumps, tracks wheel/pointerdown activity, flushes layouts on pagehide, skips no-op settings saves, and suppresses Ctrl+K inside modal dialogs", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-11-27T12:00:00Z").getTime();
    vi.setSystemTime(baseTime);

    const onLock = vi.fn();
    const { unmount: unmountIdle } = renderHook(() =>
      useIdleLock({
        unlocked: true,
        idleMinutes: 1,
        isMobile: false,
        onLock,
      }),
    );

    // Wheel and pointerdown events extend the active idle window cleanly.
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    fireEvent(window, new Event("wheel"));
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    expect(onLock).not.toHaveBeenCalled();

    fireEvent(window, new Event("pointerdown"));
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    expect(onLock).not.toHaveBeenCalled();

    // Simulate OS laptop sleep: system clock jumps 2 minutes ahead WITHOUT timers firing.
    // Incoming wake mousemove MUST lock immediately (once!) rather than resetting lastActivity.
    vi.setSystemTime(Date.now() + 120_000);
    fireEvent(window, new Event("mousemove"));
    fireEvent(document, new Event("visibilitychange"));
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(onLock).toHaveBeenCalledWith("idle");
    unmountIdle();
    vi.useRealTimers();

    // useDevicePreferences: skips no-op updateSettings and flushes debounced layouts on pagehide.
    const savedPayloads: DeviceSettingsDto[] = [];
    const prefsClient = createClient({
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "get_device_settings") {
          return {
            theme: "system",
            language: "en",
            high_contrast: false,
            reduced_motion: false,
            density: "normal",
            register_layouts: {},
          } as T;
        }
        if (command === "save_device_settings") {
          savedPayloads.push(args?.settings as DeviceSettingsDto);
          return undefined as T;
        }
        throw new Error(`Unexpected command ${command}`);
      },
    });

    const { result: prefsResult, unmount: unmountPrefs } = renderHook(() =>
      useDevicePreferences(prefsClient),
    );
    await waitFor(() => {
      expect(prefsResult.current.settings.theme).toBe("system");
    });

    const savesBeforeNoop = savedPayloads.length;
    act(() => {
      prefsResult.current.updateSettings({ ...prefsResult.current.settings });
    });
    expect(savedPayloads.length).toBe(savesBeforeNoop);

    act(() => {
      prefsResult.current.saveRegisterLayout("register:all", {
        order: ["name", "balance"],
        hidden: [],
        widths: { balance: 180 },
      });
    });
    expect(savedPayloads.length).toBe(savesBeforeNoop);
    fireEvent(window, new Event("pagehide"));
    expect(savedPayloads.length).toBe(savesBeforeNoop + 1);
    expect(savedPayloads.at(-1)?.register_layouts["register:all"]?.widths.balance).toBe(180);
    unmountPrefs();

    // useGlobalShortcuts: suppresses Ctrl+K while an aria-modal dialog is open, keeps Ctrl+Shift+L active.
    const onFocusSearch = vi.fn();
    const onLockShortcut = vi.fn();
    const { unmount: unmountShortcuts } = renderHook(() =>
      useGlobalShortcuts({
        enabled: true,
        onFocusSearch,
        onLockBook: onLockShortcut,
      }),
    );

    const modalEl = document.createElement("div");
    modalEl.setAttribute("role", "dialog");
    modalEl.setAttribute("aria-modal", "true");
    document.body.appendChild(modalEl);
    try {
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      expect(onFocusSearch).not.toHaveBeenCalled();

      fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
      expect(onLockShortcut).toHaveBeenCalledTimes(1);
    } finally {
      document.body.removeChild(modalEl);
      unmountShortcuts();
    }
  });

  it("Wave 5 (I-22 & I-23): provides RootErrorBoundary fallback, normalizes -0 formatting, exposes formatInt & safe blank formatError, and normalizes plain error-like IPC objects", async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onReload = vi.fn();

    function CrashingShell(): never {
      throw new Error("sensitive-secret-value-do-not-display");
    }

    try {
      render(
        <RootErrorBoundary onReload={onReload}>
          <CrashingShell />
        </RootErrorBoundary>,
      );
      const fallback = screen.getByTestId("root-error-boundary");
      expect(fallback).toHaveAttribute("role", "alert");
      expect(fallback).not.toHaveTextContent("sensitive-secret-value-do-not-display");
      await user.click(screen.getByTestId("root-error-reload-btn"));
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }

    // Negative zero must format cleanly without "-0" or "-0.0%".
    expect(formatInteger("en", -0)).toBe("0");
    expect(formatUtilization(-0, "en-US")).toBe("0.0%");

    // useI18n().formatInt and blank formatError guard.
    function I18nHelperProbe() {
      const { formatInt, formatError } = useI18n();
      return (
        <div>
          <span data-testid="probe-int">{formatInt(1234567)}</span>
          <span data-testid="probe-err">{formatError("   ")}</span>
        </div>
      );
    }
    render(
      <I18nProvider initialLocale="en">
        <I18nHelperProbe />
      </I18nProvider>,
    );
    expect(screen.getByTestId("probe-int")).toHaveTextContent("1,234,567");
    expect(screen.getByTestId("probe-err")).toHaveTextContent(
      translateMessage("en", "error-internal"),
    );

    // Cross-realm plain `{ message }` objects normalize cleanly.
    expect(normalizeIpcError({ message: '{"code":"locked"}' }).code).toBe("locked");
    expect(normalizeIpcError({ message: "disconnected" }).code).toBe("disconnected");
    expect(normalizeIpcError({ message: "opaque failure" }).code).toBe("internal");
  });
});
