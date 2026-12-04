// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { StalenessCode } from "@/ipc/types";

export function normalizeStaleness(value: string): StalenessCode {
  const lower = value.trim().toLowerCase();
  if (lower === "fresh" || lower === "aging" || lower === "stale" || lower === "unknown") {
    return lower;
  }
  return "unknown";
}

export const StalenessShapeIcon = memo(function StalenessShapeIcon({
  code,
  size = 10,
  className,
}: {
  code: StalenessCode;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 10 10"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {code === "fresh" && <circle cx="5" cy="5" r="4" fill="currentColor" />}
      {code === "aging" && (
        <path d="M5 1 A4 4 0 1 1 5 9 Z" fill="currentColor" stroke="currentColor" strokeWidth="1" />
      )}
      {code === "stale" && <polygon points="5,1 9,9 1,9" fill="currentColor" />}
      {code === "unknown" && (
        <rect x="2" y="2" width="6" height="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      )}
    </svg>
  );
});

export const StalenessBadge = memo(function StalenessBadge({ staleness }: { staleness: string }) {
  const { t } = useI18n();
  const code = normalizeStaleness(staleness);

  const labelKey: StaticMessageId =
    code === "fresh"
      ? "staleness-fresh"
      : code === "aging"
        ? "staleness-aging"
        : code === "stale"
          ? "staleness-stale"
          : "staleness-unknown";

  return (
    <span className={`status-badge status-badge--${code}`} data-staleness={code}>
      <StalenessShapeIcon code={code} />
      <span>{t(labelKey)}</span>
    </span>
  );
});

const KIND_MESSAGE_MAP: Record<string, StaticMessageId> = {
  checking: "kind-checking",
  savings: "kind-savings",
  cash: "kind-cash",
  gift_card: "kind-gift-card",
  credit_card: "kind-credit-card",
  debit_card: "kind-debit-card",
  brokerage: "kind-brokerage",
  crypto_exchange: "kind-crypto-exchange",
  crypto_wallet: "kind-crypto-wallet",
  receivable: "kind-receivable",
  expected_inflow: "kind-expected-inflow",
  other_asset: "kind-other-asset",
  retirement: "kind-retirement",
  education: "kind-education",
  loan: "kind-loan",
};

const BUCKET_MESSAGE_MAP: Record<string, StaticMessageId> = {
  cash: "bucket-cash",
  invested: "bucket-invested",
  retirement: "bucket-retirement",
  real_estate: "bucket-real-estate",
  other_asset: "bucket-other-asset",
  liability: "bucket-liability",
};

const SNAPSHOT_BUCKET_MESSAGE_MAP: Record<string, StaticMessageId> = {
  cash: "snapshot-bucket-cash",
  invested: "snapshot-bucket-invested",
  retirement: "snapshot-bucket-retirement",
  real_estate: "snapshot-bucket-real-estate",
  other_asset: "snapshot-bucket-other-asset",
  liability: "snapshot-bucket-liability",
  unallocated: "snapshot-bucket-unallocated",
};

function localizeWithMap(
  map: Record<string, StaticMessageId>,
  value: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const key = map[value.toLowerCase()];
  return key ? t(key) : value;
}

export function localizeKind(kind: string, t: ReturnType<typeof useI18n>["t"]): string {
  return localizeWithMap(KIND_MESSAGE_MAP, kind, t);
}

export function localizeBucket(bucket: string, t: ReturnType<typeof useI18n>["t"]): string {
  return localizeWithMap(BUCKET_MESSAGE_MAP, bucket, t);
}

export function localizeSnapshotBucket(bucket: string, t: ReturnType<typeof useI18n>["t"]): string {
  return localizeWithMap(SNAPSHOT_BUCKET_MESSAGE_MAP, bucket, t);
}
