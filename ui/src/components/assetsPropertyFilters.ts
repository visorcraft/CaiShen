// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type { LoanRowDto, PropertyRowDto, VehicleRowDto } from "@/ipc/types";

export type AssetsPropertyTab = "property" | "vehicles" | "loans";

export interface AssetsPropertyCollections {
  properties: readonly PropertyRowDto[];
  vehicles: readonly VehicleRowDto[];
  loans: readonly LoanRowDto[];
}

/**
 * Returns deduplicated owner person IDs for a property (primary + co-owners).
 */
export function getPropertyOwnerIds(prop: PropertyRowDto): number[] {
  const seen = new Set<number>();
  for (const ownerId of prop.owner_ids) {
    if (typeof ownerId === "number" && Number.isFinite(ownerId)) {
      seen.add(ownerId);
    }
  }
  return Array.from(seen);
}

/**
 * Returns owner person IDs for a vehicle (`owner_person_id`).
 */
export function getVehicleOwnerIds(vehicle: VehicleRowDto): number[] {
  if (typeof vehicle.owner_person_id === "number" && Number.isFinite(vehicle.owner_person_id)) {
    return [vehicle.owner_person_id];
  }
  return [];
}

/**
 * Returns deduplicated owner person IDs for a loan (primary + co-owners on the underlying account).
 */
export function getLoanOwnerIds(loan: LoanRowDto): number[] {
  const seen = new Set<number>();
  for (const ownerId of loan.account.owner_ids) {
    if (typeof ownerId === "number" && Number.isFinite(ownerId)) {
      seen.add(ownerId);
    }
  }
  return Array.from(seen);
}

/**
 * Computes zero-IPC per-person property counts. Joint properties increment each co-owner's count.
 */
export function computePropertyPersonCounts(
  properties: readonly PropertyRowDto[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const prop of properties) {
    for (const ownerId of getPropertyOwnerIds(prop)) {
      counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Computes zero-IPC per-person vehicle counts from `owner_person_id`.
 */
export function computeVehiclePersonCounts(
  vehicles: readonly VehicleRowDto[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const vehicle of vehicles) {
    for (const ownerId of getVehicleOwnerIds(vehicle)) {
      counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Computes zero-IPC per-person loan counts. Joint loans increment each co-owner's count.
 */
export function computeLoanPersonCounts(loans: readonly LoanRowDto[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const loan of loans) {
    for (const ownerId of getLoanOwnerIds(loan)) {
      counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Computes zero-IPC per-person item counts for the active Assets & Property tab.
 */
export function computeAssetsPersonCounts(
  items: AssetsPropertyCollections,
  tab: AssetsPropertyTab,
): Map<number, number> {
  switch (tab) {
    case "property":
      return computePropertyPersonCounts(items.properties);
    case "vehicles":
      return computeVehiclePersonCounts(items.vehicles);
    case "loans":
      return computeLoanPersonCounts(items.loans);
  }
}

/**
 * Filters properties to those owned (or co-owned) by `personId`, or all when `personId === null`.
 */
export function filterPropertiesByPerson(
  properties: readonly PropertyRowDto[],
  personId: number | null,
): PropertyRowDto[] {
  if (personId === null) {
    return [...properties];
  }
  return properties.filter((prop) => prop.owner_ids.includes(personId));
}

/**
 * Filters vehicles to those owned by `personId`, or all when `personId === null`.
 */
export function filterVehiclesByPerson(
  vehicles: readonly VehicleRowDto[],
  personId: number | null,
): VehicleRowDto[] {
  if (personId === null) {
    return [...vehicles];
  }
  return vehicles.filter((vehicle) => vehicle.owner_person_id === personId);
}

/**
 * Filters loans to those owned (or co-owned) by `personId`, or all when `personId === null`.
 */
export function filterLoansByPerson(
  loans: readonly LoanRowDto[],
  personId: number | null,
): LoanRowDto[] {
  if (personId === null) {
    return [...loans];
  }
  return loans.filter((loan) => loan.account.owner_ids.includes(personId));
}

/**
 * Generic zero-IPC person filter for Properties, Vehicles, or Loans rows.
 */
export function filterAssetsByPerson<T extends PropertyRowDto | VehicleRowDto | LoanRowDto>(
  items: readonly T[],
  personId: number | null,
): T[] {
  if (personId === null) {
    return [...items];
  }
  return items.filter((item) => {
    if ("owner_person_id" in item) {
      return item.owner_person_id === personId;
    }
    if ("account" in item) {
      return item.account.owner_ids.includes(personId);
    }
    return item.owner_ids.includes(personId);
  });
}
