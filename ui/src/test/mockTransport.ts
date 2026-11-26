import { createClient, IpcClientError, type CaiShenClient, type IpcTransport } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountsViewDto,
  BookStatusDto,
  CopySecretDto,
  CreateAccountReq,
  CreateBookReq,
  CreatePersonReq,
  DeviceSettingsDto,
  FooterDto,
  NeedsReviewDto,
  OpenBookReq,
  PersonDto,
  RegisterFilterDto,
  SaveBalanceReq,
  SaveBalanceResponseDto,
  SearchHitDto,
  SecretFieldReq,
  SnapshotDto,
  UndoResponseDto,
} from "@/ipc/types";
import { defaultCurrencyScale } from "@/i18n/format";

export interface MockCall {
  command: string;
  args?: Record<string, unknown>;
}

export interface MockBackendOptions {
  unlocked?: boolean;
  today?: string;
  idleMinutes?: number;
  autoClearSupported?: boolean;
  people?: PersonDto[];
  accounts?: AccountRowDto[];
  secrets?: Record<string, string>;
  settings?: Partial<DeviceSettingsDto>;
}

export function makeQaRow(overrides: Partial<AccountRowDto> = {}): AccountRowDto {
  return {
    id: 1,
    name: "qa-verify-card",
    kind: "credit_card",
    subtype: null,
    currency: "USD",
    currency_scale: 2,
    bucket: "liability",
    business: false,
    counts_toward_net_worth: true,
    opened_on: "2026-01-01",
    closed_on: null,
    last_checked: null,
    balance_minor: null,
    converted_balance_minor: null,
    staleness: "unknown",
    version: 1,
    last4: "1234",
    credit_limit_minor: "500000",
    pending_amount_minor: "0",
    annual_fee_minor: "10000",
    utilization: null,
    due_day: 15,
    statement_close_day: 20,
    login_id: 10,
    login_url: "https://example.test/qa-verify-login",
    login_username: "qa-verify-user",
    notes: "qa-verify ordinary note",
    has_secret_note: true,
    owner_ids: [1],
    owner_names: ["qa-verify-adult-1"],
    primary_owner_color: "#2D7FF9",
    is_joint: false,
    ...overrides,
  };
}

function parseExactDecimalToMinor(input: string, scale: number): string {
  const trimmed = input.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new IpcClientError("invalid_money");
  }
  const sign = match[1] === "-" ? -1n : 1n;
  const intDigits = match[2] ?? "0";
  const fracDigits = match[3] ?? "";
  if (fracDigits.length > scale) {
    throw new IpcClientError("invalid_money");
  }
  const paddedFrac = fracDigits.padEnd(scale, "0");
  const factor = 10n ** BigInt(scale);
  const value = sign * (BigInt(intDigits) * factor + BigInt(paddedFrac || "0"));
  return value.toString();
}

export function createMockBackend(opts: MockBackendOptions = {}) {
  const calls: MockCall[] = [];
  let unlocked = opts.unlocked ?? true;
  const today = opts.today ?? "2026-11-26";
  let bookPath = "/tmp/qa-verify-book";
  let timeZone = "UTC";
  const idleMinutes = opts.idleMinutes ?? 5;
  let autoClearSupported = opts.autoClearSupported ?? true;
  let forceNextConflict = false;

  let settings: DeviceSettingsDto = {
    theme: "system",
    language: "en",
    high_contrast: false,
    reduced_motion: false,
    density: "normal",
    register_layouts: {},
    ...opts.settings,
  };

  const people: PersonDto[] = opts.people
    ? [...opts.people]
    : [
        {
          id: 1,
          legal_name: "qa-verify-adult-1",
          preferred_name: "qa-verify-adult-1",
          kind: "adult",
          color: "#2D7FF9",
          relationship: null,
          archived: false,
        },
        {
          id: 2,
          legal_name: "qa-verify-adult-2",
          preferred_name: "qa-verify-adult-2",
          kind: "adult",
          color: "#00A878",
          relationship: "spouse",
          archived: false,
        },
      ];

  const accounts: AccountRowDto[] = opts.accounts
    ? opts.accounts.map((r) => ({ ...r }))
    : [
        makeQaRow({
          id: 1,
          name: "qa-verify-checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "1000000",
          converted_balance_minor: "1000000",
          last_checked: "2026-10-01",
          staleness: "stale",
          credit_limit_minor: null,
          annual_fee_minor: null,
          owner_ids: [1, 2],
          owner_names: ["qa-verify-adult-1", "qa-verify-adult-2"],
          primary_owner_color: "#2D7FF9",
          is_joint: true,
        }),
        makeQaRow({
          id: 2,
          name: "qa-verify-card",
          kind: "credit_card",
          bucket: "liability",
          balance_minor: null,
          converted_balance_minor: null,
          last_checked: null,
          staleness: "unknown",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
          primary_owner_color: "#2D7FF9",
          is_joint: false,
        }),
      ];

  const secrets: Record<string, string> = {
    "login:10:password": "qa-verify-secret-pw",
    "account:2:secret_note": "qa-verify-secret-note-value",
    "account:1:secret_note": "qa-verify-checking-secret",
    ...opts.secrets,
  };

  const undoStack: AccountRowDto[] = [];

  function computeFooterAndSnapshot(rows: AccountRowDto[], personId?: number | null): {
    footer: FooterDto;
    snapshot: SnapshotDto;
  } {
    const computeSum = (subset: AccountRowDto[]) => {
      let total = 0n;
      let excluded = 0;
      let cardLimit = 0n;
      let pending = 0n;
      let fee = 0n;
      for (const r of subset) {
        if (r.kind === "credit_card" && !r.closed_on) {
          if (r.credit_limit_minor) cardLimit += BigInt(r.credit_limit_minor);
          if (r.pending_amount_minor) pending += BigInt(r.pending_amount_minor);
          if (r.annual_fee_minor) fee += BigInt(r.annual_fee_minor);
        }
        if (r.balance_minor === null || r.balance_minor === undefined) {
          excluded += 1;
          continue;
        }
        const amt = BigInt(r.balance_minor);
        total += r.bucket === "liability" ? -amt : amt;
      }
      return { total, excluded, cardLimit, pending, fee };
    };

    const vis = computeSum(rows);
    const all = computeSum(accounts.filter((a) => !a.closed_on));

    let personShare: string | null = null;
    if (personId !== null && personId !== undefined) {
      let shareSum = 0n;
      for (const r of rows) {
        if (!r.owner_ids.includes(personId) || !r.balance_minor) continue;
        const amt = BigInt(r.balance_minor);
        const signed = r.bucket === "liability" ? -amt : amt;
        const count = BigInt(Math.max(1, r.owner_ids.length));
        const base = signed / count;
        const leftover = signed - base * count;
        shareSum += r.owner_ids[0] === personId ? base + leftover : base;
      }
      personShare = shareSum.toString();
    }

    const bucketTotals = new Map<string, bigint>();
    const gaps: SnapshotDto["gaps"] = [];
    for (const r of accounts) {
      if (r.balance_minor === null || r.balance_minor === undefined) {
        gaps.push({ account_id: r.id, property_id: null, reason: "unknown_balance" });
        continue;
      }
      const amt = BigInt(r.balance_minor);
      const signed = r.bucket === "liability" ? -amt : amt;
      bucketTotals.set(r.bucket, (bucketTotals.get(r.bucket) ?? 0n) + signed);
    }

    return {
      footer: {
        visible_total_minor: vis.total.toString(),
        person_share_minor: personShare,
        household_total_minor: all.total.toString(),
        visible_excluded_count: vis.excluded,
        household_excluded_count: all.excluded,
        credit_limit_total_minor: vis.cardLimit.toString(),
        pending_total_minor: vis.pending.toString(),
        annual_fee_total_minor: vis.fee.toString(),
      },
      snapshot: {
        id: 1,
        as_of: today,
        origin: "computed",
        revised: false,
        include_entities: true,
        unallocated_minor: "0",
        buckets: Array.from(bucketTotals.entries()).map(([bucket, val]) => ({
          bucket,
          total_minor: val.toString(),
        })),
        total_minor: all.total.toString(),
        gaps,
      },
    };
  }

  function ensureUnlocked() {
    if (!unlocked) {
      throw new IpcClientError("locked");
    }
  }

  const transport: IpcTransport = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      calls.push({ command, args });

      switch (command) {
        case "get_device_settings":
          return { ...settings } as T;

        case "save_device_settings": {
          const next = args?.settings as DeviceSettingsDto;
          settings = { ...next };
          return undefined as T;
        }

        case "validate_passphrase": {
          const first = String(args?.first ?? "");
          const second = String(args?.second ?? "");
          if (first.length === 0) return { ok: false, error: "empty" } as T;
          if (Array.from(first).length < 12) return { ok: false, error: "too_short" } as T;
          if (first !== second) return { ok: false, error: "mismatch" } as T;
          return { ok: true, error: null } as T;
        }

        case "create_book": {
          const req = args?.req as CreateBookReq;
          if (!req.acknowledged_loss) {
            throw new IpcClientError("loss_not_acknowledged");
          }
          if (req.passphrase.length < 12 || req.passphrase !== req.confirmed) {
            throw new IpcClientError("too_short");
          }
          unlocked = true;
          bookPath = req.path;
          timeZone = req.time_zone;
          return {
            unlocked: true,
            path: bookPath,
            time_zone: timeZone,
            idle_minutes: idleMinutes,
            reporting_currency: "USD",
            reporting_scale: 2,
            today,
          } satisfies BookStatusDto as T;
        }

        case "open_book": {
          const req = args?.req as OpenBookReq;
          if (req.passphrase === "wrong-passphrase") {
            throw new IpcClientError("wrong_passphrase");
          }
          unlocked = true;
          bookPath = req.path;
          return {
            unlocked: true,
            path: bookPath,
            time_zone: timeZone,
            idle_minutes: idleMinutes,
            reporting_currency: "USD",
            reporting_scale: 2,
            today,
          } satisfies BookStatusDto as T;
        }

        case "lock_book":
          unlocked = false;
          return undefined as T;

        case "book_status":
          return {
            unlocked,
            path: unlocked ? bookPath : null,
            time_zone: unlocked ? timeZone : null,
            idle_minutes: idleMinutes,
            reporting_currency: "USD",
            reporting_scale: 2,
            today: unlocked ? today : null,
          } satisfies BookStatusDto as T;

        case "list_people":
          ensureUnlocked();
          return [...people] as T;

        case "create_person": {
          ensureUnlocked();
          const req = args?.req as CreatePersonReq;
          const created: PersonDto = {
            id: people.length + 1,
            legal_name: req.legal_name,
            preferred_name: req.preferred_name,
            kind: req.kind,
            color: req.color,
            relationship: req.relationship ?? null,
            archived: false,
          };
          people.push(created);
          return created as T;
        }

        case "list_accounts": {
          ensureUnlocked();
          const filter = (args?.filter ?? {}) as RegisterFilterDto;
          let rows = [...accounts];
          if (!filter.include_closed) {
            rows = rows.filter((r) => !r.closed_on);
          }
          if (filter.include_entities === false) {
            rows = rows.filter((r) => !r.business);
          }
          if (filter.person_id != null) {
            rows = rows.filter((r) => r.owner_ids.includes(filter.person_id!));
          }
          if (filter.kinds && filter.kinds.length > 0) {
            rows = rows.filter((r) => filter.kinds!.includes(r.kind));
          }
          if (filter.filter_field && filter.filter_value) {
            const needle = filter.filter_value.toLowerCase();
            rows = rows.filter((r) => {
              const val = (r as unknown as Record<string, unknown>)[filter.filter_field!];
              return val !== null && val !== undefined && String(val).toLowerCase().includes(needle);
            });
          }
          const { footer, snapshot } = computeFooterAndSnapshot(rows, filter.person_id);
          return {
            rows,
            footer,
            snapshot,
            filterable_fields: [
              "name",
              "kind",
              "bucket",
              "last_checked",
              "last4",
              "notes",
              "credit_limit",
              "annual_fee",
              "due_day",
            ],
          } satisfies AccountsViewDto as T;
        }

        case "create_account": {
          ensureUnlocked();
          const req = args?.req as CreateAccountReq;
          const ownerIds = [req.primary_owner_id, ...req.additional_owner_ids];
          const primary = people.find((p) => p.id === req.primary_owner_id);
          const ownerNames = ownerIds.map(
            (id) => people.find((p) => p.id === id)?.preferred_name ?? `person-${id}`,
          );
          const created = makeQaRow({
            id: accounts.length + 1,
            name: req.name,
            kind: req.kind,
            subtype: req.subtype ?? null,
            currency: req.currency,
            currency_scale: defaultCurrencyScale(req.currency),
            bucket: req.bucket ?? (req.kind === "credit_card" ? "liability" : "cash"),
            business: Boolean(req.business),
            credit_limit_minor: req.credit_limit_minor ?? null,
            annual_fee_minor: req.annual_fee_minor ?? null,
            due_day: req.due_day ?? null,
            statement_close_day: req.statement_close_day ?? null,
            last4: req.last4 ?? null,
            login_url: req.login_url ?? null,
            login_username: req.login_username ?? null,
            notes: req.notes ?? null,
            has_secret_note: Boolean(req.secret_note),
            owner_ids: ownerIds,
            owner_names: ownerNames,
            primary_owner_color: primary?.color ?? "#2D7FF9",
            is_joint: ownerIds.length > 1,
          });
          accounts.push(created);
          return created as T;
        }

        case "needs_review": {
          ensureUnlocked();
          const rows = accounts.filter(
            (r) => !r.closed_on && (r.staleness === "stale" || r.staleness === "unknown"),
          );
          const { footer, snapshot } = computeFooterAndSnapshot(rows);
          return {
            rows,
            footer,
            snapshot,
            today,
          } satisfies NeedsReviewDto as T;
        }

        case "parse_money_input": {
          const input = String(args?.input ?? "");
          const currencyCode = String(args?.currency_code ?? "USD");
          return parseExactDecimalToMinor(input, defaultCurrencyScale(currencyCode)) as T;
        }

        case "save_balance": {
          ensureUnlocked();
          const req = args?.req as SaveBalanceReq;
          const idx = accounts.findIndex((a) => a.id === req.account_id);
          if (idx < 0) {
            throw new IpcClientError("not_found");
          }
          const existing = accounts[idx]!;
          if (forceNextConflict || req.expected_version !== existing.version) {
            forceNextConflict = false;
            existing.version += 1;
            const { footer, snapshot } = computeFooterAndSnapshot(accounts);
            return {
              outcome: "conflict",
              current_version: existing.version,
              row: { ...existing },
              footer,
              snapshot,
            } satisfies SaveBalanceResponseDto as T;
          }
          undoStack.push({ ...existing });

          if (req.edit.kind === "confirm_unchanged") {
            existing.last_checked = today;
            existing.staleness = existing.balance_minor !== null ? "fresh" : "unknown";
            existing.version += 1;
            const { footer, snapshot } = computeFooterAndSnapshot(accounts);
            return {
              outcome: "confirmed",
              row: { ...existing },
              footer,
              snapshot,
            } satisfies SaveBalanceResponseDto as T;
          }

          existing.balance_minor = req.edit.amount_minor;
          existing.converted_balance_minor = req.edit.amount_minor;
          existing.last_checked = today;
          existing.staleness = req.edit.amount_minor === null ? "unknown" : "fresh";
          existing.version += 1;
          const { footer, snapshot } = computeFooterAndSnapshot(accounts);
          return {
            outcome: "applied",
            row: { ...existing },
            footer,
            snapshot,
          } satisfies SaveBalanceResponseDto as T;
        }

        case "undo_last": {
          ensureUnlocked();
          const prev = undoStack.pop();
          if (!prev) {
            return { status: "refused", reason: "empty" } satisfies UndoResponseDto as T;
          }
          const idx = accounts.findIndex((a) => a.id === prev.id);
          if (idx >= 0) {
            accounts[idx] = { ...prev };
          }
          const { footer, snapshot } = computeFooterAndSnapshot(accounts);
          return {
            status: "undone",
            row: { ...prev },
            footer,
            snapshot,
          } satisfies UndoResponseDto as T;
        }

        case "search_book": {
          ensureUnlocked();
          const q = String(args?.query ?? "").trim().toLowerCase();
          if (!q) return [] as T;
          const hits: SearchHitDto[] = [];
          for (const a of accounts) {
            if (a.name.toLowerCase().includes(q)) {
              hits.push({ table: "account", record_id: a.id, field: "name", label: a.name });
            }
            if (a.notes && a.notes.toLowerCase().includes(q)) {
              hits.push({ table: "account", record_id: a.id, field: "notes", label: a.name });
            }
            if (a.last4 && a.last4.toLowerCase().includes(q)) {
              hits.push({ table: "account", record_id: a.id, field: "last4", label: a.name });
            }
          }
          return hits as T;
        }

        case "reveal_secret": {
          ensureUnlocked();
          const req = args?.req as SecretFieldReq;
          const key = `${req.entity}:${req.id}:${req.field}`;
          return { value: secrets[key] ?? null } as T;
        }

        case "copy_secret_to_clipboard": {
          ensureUnlocked();
          return {
            copied: true,
            auto_clear_supported: autoClearSupported,
            clear_after_seconds: 30,
          } satisfies CopySecretDto as T;
        }

        case "open_login_url": {
          const url = String(args?.url ?? "");
          if (!url.startsWith("https://") && !url.startsWith("http://")) {
            throw new IpcClientError("invalid_url");
          }
          return undefined as T;
        }

        default:
          throw new IpcClientError("internal", { command });
      }
    },
  };

  const client: CaiShenClient = createClient(transport);

  return {
    client,
    calls,
    getSettings: () => settings,
    setAutoClearSupported: (val: boolean) => {
      autoClearSupported = val;
    },
    setForceNextConflict: (val: boolean) => {
      forceNextConflict = val;
    },
  };
}
