// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

export type HostedUrlValidationStatus =
  | "empty"
  | "valid-https"
  | "insecure-http"
  | "invalid-scheme"
  | "invalid-url";

export interface HostedUrlValidationResult {
  status: HostedUrlValidationStatus;
  normalizedOrigin: string | null;
  hostname: string | null;
  isLoopback: boolean;
  hasTrailingPath: boolean;
  hasEmbeddedCredentials: boolean;
}

function isLoopbackHostname(hostname: string | null): boolean {
  if (!hostname) {
    return false;
  }
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:1" ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

function authorityHasAtSign(trimmedUrl: string): boolean {
  const schemeSep = trimmedUrl.indexOf("://");
  if (schemeSep === -1) {
    return false;
  }
  const afterScheme = trimmedUrl.slice(schemeSep + 3);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  return authority.includes("@");
}

function hostedUrlResult(
  status: HostedUrlValidationStatus,
  fields: Partial<Omit<HostedUrlValidationResult, "status">> = {},
): HostedUrlValidationResult {
  return {
    status,
    normalizedOrigin: null,
    hostname: null,
    isLoopback: false,
    hasTrailingPath: false,
    hasEmbeddedCredentials: false,
    ...fields,
  };
}

/**
 * Pure validator for CaiShen hosted server URLs.
 *
 * - Enforces HTTPS-only (`https://`).
 * - Explicitly flags plaintext `http://` as `"insecure-http"`.
 * - Rejects embedded `user:pass@` credentials in URLs as `"invalid-url"` for security.
 * - Normalizes valid HTTPS URLs to their origin (stripping trailing slashes, paths,
 *   queries, and fragments).
 */
export function validateHostedServerUrl(rawUrl: string): HostedUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return hostedUrlResult("empty");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return hostedUrlResult("invalid-url");
  }

  const hasEmbeddedCredentials =
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    authorityHasAtSign(trimmed);

  if (hasEmbeddedCredentials) {
    return hostedUrlResult("invalid-url", { hasEmbeddedCredentials: true });
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.length > 0 ? parsed.hostname : null;
  const isLoopback = isLoopbackHostname(hostname);
  const hasTrailingPath =
    parsed.pathname !== "/" ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    trimmed.endsWith("/");

  if (protocol === "http:") {
    return hostedUrlResult("insecure-http", { hostname, isLoopback, hasTrailingPath });
  }

  if (protocol !== "https:") {
    return hostedUrlResult("invalid-scheme", { hostname, isLoopback });
  }

  if (!hostname || parsed.origin === "null") {
    return hostedUrlResult("invalid-url");
  }

  return hostedUrlResult("valid-https", {
    normalizedOrigin: parsed.origin,
    hostname,
    isLoopback,
    hasTrailingPath,
  });
}
