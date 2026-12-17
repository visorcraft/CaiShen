#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 VisorCraft LLC
# SPDX-License-Identifier: GPL-3.0-only
#
# Fail when the Rust or npm dependency trees contain a known security advisory.
# Unmaintained-crate warnings from `cargo audit` are reported but do not fail the run.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

if ! cargo audit --version >/dev/null 2>&1; then
  echo "error: cargo-audit is not installed (cargo install cargo-audit)" >&2
  exit 1
fi

echo "== cargo audit (Rust workspace) =="
cargo audit

echo "== npm audit (ui, production dependencies) =="
npm --prefix ui audit --omit=dev

echo "== npm audit (ui, including dev dependencies) =="
npm --prefix ui audit

echo "No known dependency advisories."
