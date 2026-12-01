// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo } from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";

export interface NavScreenIconProps {
  screen: ActiveScreen;
  className?: string;
  size?: number;
}

export const NavScreenIcon = memo(function NavScreenIcon({
  screen,
  className = "nav-item-icon",
  size = 16,
}: NavScreenIconProps) {
  const common = {
    className,
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    focusable: false as const,
  };

  switch (screen) {
    case "needs-review":
      return (
        <svg {...common}>
          <path d="M9 11l3 3 8-8" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      );
    case "net-worth":
      return (
        <svg {...common}>
          <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
          <polyline points="16 7 22 7 22 13" />
        </svg>
      );
    case "register":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <line x1="3" y1="10" x2="21" y2="10" />
          <line x1="9" y1="4" x2="9" y2="20" />
        </svg>
      );
    case "credit-cards":
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <line x1="2" y1="10" x2="22" y2="10" />
          <line x1="6" y1="15" x2="10" y2="15" />
        </svg>
      );
    case "bank-accounts":
      return (
        <svg {...common}>
          <polygon points="12 2 2 7 22 7 12 2" />
          <line x1="4" y1="22" x2="20" y2="22" />
          <line x1="6" y1="10" x2="6" y2="18" />
          <line x1="10" y1="10" x2="10" y2="18" />
          <line x1="14" y1="10" x2="14" y2="18" />
          <line x1="18" y1="10" x2="18" y2="18" />
        </svg>
      );
    case "investments":
      return (
        <svg {...common}>
          <line x1="18" y1="20" x2="18" y2="10" />
          <line x1="12" y1="20" x2="12" y2="4" />
          <line x1="6" y1="20" x2="6" y2="14" />
          <line x1="2" y1="20" x2="22" y2="20" />
        </svg>
      );
    case "retirement":
      return (
        <svg {...common}>
          <path d="M12 3v3" />
          <path d="M4.93 7.93l2.12 2.12" />
          <path d="M19.07 7.93l-2.12 2.12" />
          <path d="M7 16a5 5 0 0 1 10 0" />
          <line x1="2" y1="16" x2="22" y2="16" />
          <line x1="5" y1="20" x2="19" y2="20" />
        </svg>
      );
    case "education":
      return (
        <svg {...common}>
          <polygon points="12 3 2 8 12 13 22 8 12 3" />
          <path d="M6 10.5v5.5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5.5" />
          <line x1="22" y1="8" x2="22" y2="14" />
        </svg>
      );
    case "benefits":
      return (
        <svg {...common}>
          <rect x="3" y="8" width="18" height="4" rx="1" />
          <path d="M12 8v13" />
          <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
          <path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5" />
        </svg>
      );
    case "assets-property":
      return (
        <svg {...common}>
          <path d="M3 10.5L12 3l9 7.5" />
          <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
          <path d="M9 21v-6h6v6" />
        </svg>
      );
    case "insurance":
      return (
        <svg {...common}>
          <path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );
    case "budget":
      return (
        <svg {...common}>
          <path d="M21 12A9 9 0 1 1 12 3v9z" />
          <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
        </svg>
      );
    case "contributions":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <polyline points="16 12 12 8 8 12" />
          <line x1="12" y1="16" x2="12" y2="8" />
        </svg>
      );
    case "tax":
      return (
        <svg {...common}>
          <path d="M4 2v20l3-2 2.5 2 2.5-2 2.5 2 2.5-2 3 2V2H4z" />
          <line x1="8" y1="8" x2="16" y2="8" />
          <line x1="8" y1="12" x2="16" y2="12" />
          <line x1="8" y1="16" x2="12" y2="16" />
        </svg>
      );
    case "loyalty":
      return (
        <svg {...common}>
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
      );
    case "identity":
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <circle cx="8" cy="11" r="2" />
          <path d="M5.5 16a3 3 0 0 1 5 0" />
          <line x1="14" y1="10" x2="19" y2="10" />
          <line x1="14" y1="14" x2="18" y2="14" />
        </svg>
      );
    case "agenda":
      return (
        <svg {...common}>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
      );
    case "backup-export":
      return (
        <svg {...common}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
      );
  }
});

export const SidebarToggleIcon = memo(function SidebarToggleIcon({
  collapsed,
}: {
  collapsed: boolean;
}) {
  return (
    <svg
      className="sidebar-toggle-icon"
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="9" y1="3" x2="9" y2="21" />
      {collapsed ? (
        <polyline points="13 9 16 12 13 15" />
      ) : (
        <polyline points="16 9 13 12 16 15" />
      )}
    </svg>
  );
});

export const SidebarActionIcon = memo(function SidebarActionIcon({
  kind,
}: {
  kind: "add-person" | "add-account" | "lock";
}) {
  const common = {
    className: "sidebar-action-icon",
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    focusable: false as const,
  };

  if (kind === "add-person") {
    return (
      <svg {...common}>
        <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="8.5" cy="7" r="4" />
        <line x1="20" y1="8" x2="20" y2="14" />
        <line x1="17" y1="11" x2="23" y2="11" />
      </svg>
    );
  }
  if (kind === "add-account") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <line x1="12" y1="8" x2="12" y2="16" />
        <line x1="8" y1="12" x2="16" y2="12" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
});

export const ChevronIcon = memo(function ChevronIcon({
  direction = "down",
  size = 12,
  className = "ui-chevron-icon",
}: {
  direction?: "up" | "down" | "left" | "right";
  size?: number;
  className?: string;
}) {
  const points =
    direction === "up"
      ? "3 7.5 6 4.5 9 7.5"
      : direction === "left"
        ? "7.5 3 4.5 6 7.5 9"
        : direction === "right"
          ? "4.5 3 7.5 6 4.5 9"
          : "3 4.5 6 7.5 9 4.5";
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <polyline points={points} />
    </svg>
  );
});

export const ReorderIcon = memo(function ReorderIcon({
  size = 14,
  className = "ui-reorder-icon",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <polyline points="5 5.5 8 2.5 11 5.5" />
      <polyline points="5 10.5 8 13.5 11 10.5" />
      <line x1="8" y1="2.5" x2="8" y2="13.5" />
    </svg>
  );
});

export const SortArrowIcon = memo(function SortArrowIcon({
  direction,
  size = 11,
  className = "ui-sort-icon",
}: {
  direction: "asc" | "desc" | "none";
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {direction === "asc" ? (
        <polyline points="3 7.5 6 4 9 7.5" />
      ) : direction === "desc" ? (
        <polyline points="3 4.5 6 8 9 4.5" />
      ) : (
        <>
          <polyline points="3.5 4.5 6 2 8.5 4.5" />
          <polyline points="3.5 7.5 6 10 8.5 7.5" />
        </>
      )}
    </svg>
  );
});

export const CheckIcon = memo(function CheckIcon({
  size = 12,
  className = "ui-check-icon",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <polyline points="2.5 6.5 5 9 9.5 3.5" />
    </svg>
  );
});

export const CloseIcon = memo(function CloseIcon({
  size = 12,
  className = "ui-close-icon",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <line x1="3" y1="3" x2="9" y2="9" />
      <line x1="9" y1="3" x2="3" y2="9" />
    </svg>
  );
});
