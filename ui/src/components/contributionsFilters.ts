// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type {
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionRoomDto,
} from "@/ipc/types";

export type ContributionBucketFilter = "all" | string;

export interface ContributionBucketOption {
  /** Stable unique bucket key (`${accountKind}:${subtypeCode}`, e.g. `"retirement:401k"`). */
  readonly key: string;
  readonly subtypeId: number;
  readonly subtypeCode: string;
  readonly label: string;
  readonly accountKind: string;
  readonly count: number;
}

export interface ContributionBucketCounts {
  readonly all: number;
  readonly buckets: readonly ContributionBucketOption[];
  readonly byKey: ReadonlyMap<string, number>;
}

const CANONICAL_SUBTYPE_ORDER: readonly string[] = [
  "401k",
  "403b",
  "traditional_ira",
  "roth_ira",
  "rollover",
  "hsa",
  "pension",
  "529",
  "prepaid_tuition",
  "other",
];

function bucketOrderRank(accountKind: string, subtypeCode: string): number {
  const codeRank = CANONICAL_SUBTYPE_ORDER.indexOf(subtypeCode.trim().toLowerCase());
  const kindBias = accountKind.trim().toLowerCase() === "education" ? 100 : 0;
  return kindBias + (codeRank >= 0 ? codeRank : 50);
}

/**
 * Builds a stable, normalized bucket key from `(accountKind, subtypeCode)`.
 */
export function normalizeContributionBucketKey(
  accountKind: string,
  subtypeCode: string,
): string {
  return `${accountKind.trim().toLowerCase()}:${subtypeCode.trim().toLowerCase()}`;
}

/**
 * Returns the canonical bucket key for a contribution room or limit.
 */
export function getRoomBucketKey(
  room: Pick<ContributionRoomDto, "account_kind" | "subtype_code">,
): string {
  return normalizeContributionBucketKey(room.account_kind, room.subtype_code);
}

/**
 * Checks whether a `(accountKind, subtypeCode)` pair matches `bucketFilter`.
 * Supports `"all"`, full `"kind:code"` keys (e.g. `"retirement:401k"`), and bare
 * subtype codes (e.g. `"401k"`).
 */
export function matchesContributionBucket(
  accountKind: string,
  subtypeCode: string,
  bucketFilter: ContributionBucketFilter,
): boolean {
  if (bucketFilter === "all") {
    return true;
  }
  const normalizedFilter = bucketFilter.trim().toLowerCase();
  if (!normalizedFilter || normalizedFilter === "all") {
    return true;
  }
  if (normalizeContributionBucketKey(accountKind, subtypeCode) === normalizedFilter) {
    return true;
  }
  if (!normalizedFilter.includes(":")) {
    return subtypeCode.trim().toLowerCase() === normalizedFilter;
  }
  return false;
}

/**
 * Computes live per-person room counts across the current tax year's rooms
 * (zero extra IPC calls).
 */
export function computeContributionPersonCounts(
  rooms: readonly ContributionRoomDto[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const room of rooms) {
    counts.set(room.person_id, (counts.get(room.person_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Computes live bucket/subtype pill counts across `rooms` (typically the
 * person-filtered rooms). Pass `universeRooms` to preserve 0-count pills for
 * buckets that exist in the current year for other household members.
 */
export function computeContributionBucketCounts(
  rooms: readonly ContributionRoomDto[],
  universeRooms?: readonly ContributionRoomDto[],
): ContributionBucketCounts {
  const metaByKey = new Map<
    string,
    {
      subtypeId: number;
      subtypeCode: string;
      label: string;
      accountKind: string;
    }
  >();

  const seedSource = universeRooms ?? rooms;
  for (const room of seedSource) {
    const key = getRoomBucketKey(room);
    if (!metaByKey.has(key)) {
      metaByKey.set(key, {
        subtypeId: room.subtype_id,
        subtypeCode: room.subtype_code,
        label: room.subtype_label,
        accountKind: room.account_kind,
      });
    }
  }

  const byKey = new Map<string, number>();
  for (const key of metaByKey.keys()) {
    byKey.set(key, 0);
  }

  for (const room of rooms) {
    const key = getRoomBucketKey(room);
    if (!metaByKey.has(key)) {
      metaByKey.set(key, {
        subtypeId: room.subtype_id,
        subtypeCode: room.subtype_code,
        label: room.subtype_label,
        accountKind: room.account_kind,
      });
    }
    byKey.set(key, (byKey.get(key) ?? 0) + 1);
  }

  const buckets: ContributionBucketOption[] = Array.from(metaByKey.entries())
    .map(([key, meta]) => ({
      key,
      subtypeId: meta.subtypeId,
      subtypeCode: meta.subtypeCode,
      label: meta.label,
      accountKind: meta.accountKind,
      count: byKey.get(key) ?? 0,
    }))
    .sort((a, b) => {
      const rankDiff =
        bucketOrderRank(a.accountKind, a.subtypeCode) -
        bucketOrderRank(b.accountKind, b.subtypeCode);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      const labelDiff = a.label.localeCompare(b.label);
      if (labelDiff !== 0) {
        return labelDiff;
      }
      return a.key.localeCompare(b.key);
    });

  return {
    all: rooms.length,
    buckets,
    byKey,
  };
}

function filterRowsByPersonAndBucket<
  T extends { person_id: number; account_kind: string; subtype_code: string },
>(
  rows: readonly T[],
  personId: number | null,
  bucketFilter: ContributionBucketFilter,
): T[] {
  if (personId === null && bucketFilter === "all") {
    return [...rows];
  }
  return rows.filter((row) => {
    if (personId !== null && row.person_id !== personId) {
      return false;
    }
    if (!matchesContributionBucket(row.account_kind, row.subtype_code, bucketFilter)) {
      return false;
    }
    return true;
  });
}

/**
 * Pure zero-IPC filter for contribution rooms by person and bucket/subtype.
 */
export function filterContributionRooms(
  rooms: readonly ContributionRoomDto[],
  personId: number | null,
  bucketFilter: ContributionBucketFilter,
): ContributionRoomDto[] {
  return filterRowsByPersonAndBucket(rooms, personId, bucketFilter);
}

/**
 * Pure zero-IPC filter for contribution limits by person and bucket/subtype.
 */
export function filterContributionLimits(
  limits: readonly ContributionLimitDto[],
  personId: number | null,
  bucketFilter: ContributionBucketFilter,
): ContributionLimitDto[] {
  return filterRowsByPersonAndBucket(limits, personId, bucketFilter);
}

/**
 * Pure zero-IPC filter for contribution entries by person and bucket/subtype,
 * resolving subtype metadata via the current year's rooms.
 */
export function filterContributionEntries(
  entries: readonly ContributionEntryDto[],
  rooms: readonly ContributionRoomDto[],
  personId: number | null,
  bucketFilter: ContributionBucketFilter,
): ContributionEntryDto[] {
  if (personId === null && bucketFilter === "all") {
    return [...entries];
  }

  const personIdsByAccountId = new Map<number, Set<number>>();
  const bucketBySubtypeId = new Map<number, { accountKind: string; subtypeCode: string }>();
  const bucketByAccountId = new Map<number, { accountKind: string; subtypeCode: string }>();
  const bucketByKindAndLabel = new Map<string, { accountKind: string; subtypeCode: string }>();

  for (const room of rooms) {
    const info = { accountKind: room.account_kind, subtypeCode: room.subtype_code };
    if (!bucketBySubtypeId.has(room.subtype_id)) {
      bucketBySubtypeId.set(room.subtype_id, info);
    }
    const labelKey = `${room.account_kind.trim().toLowerCase()}:${room.subtype_label.trim().toLowerCase()}`;
    if (!bucketByKindAndLabel.has(labelKey)) {
      bucketByKindAndLabel.set(labelKey, info);
    }
    for (const acc of room.accounts) {
      let owners = personIdsByAccountId.get(acc.account_id);
      if (!owners) {
        owners = new Set<number>();
        personIdsByAccountId.set(acc.account_id, owners);
      }
      owners.add(room.person_id);
      if (!bucketByAccountId.has(acc.account_id)) {
        bucketByAccountId.set(acc.account_id, info);
      }
    }
  }

  return entries.filter((entry) => {
    if (personId !== null) {
      if (entry.primary_owner_id != null) {
        if (entry.primary_owner_id !== personId) {
          return false;
        }
      } else {
        const linkedOwners = personIdsByAccountId.get(entry.account_id);
        if (!linkedOwners || !linkedOwners.has(personId)) {
          return false;
        }
      }
    }

    if (bucketFilter !== "all") {
      let bucketInfo =
        entry.subtype_id != null ? bucketBySubtypeId.get(entry.subtype_id) : undefined;
      if (!bucketInfo) {
        bucketInfo = bucketByAccountId.get(entry.account_id);
      }
      if (!bucketInfo && entry.subtype_label) {
        const labelKey = `${entry.account_kind.trim().toLowerCase()}:${entry.subtype_label.trim().toLowerCase()}`;
        bucketInfo = bucketByKindAndLabel.get(labelKey);
      }
      if (!bucketInfo) {
        return false;
      }
      if (!matchesContributionBucket(bucketInfo.accountKind, bucketInfo.subtypeCode, bucketFilter)) {
        return false;
      }
    }

    return true;
  });
}
