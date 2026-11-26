#!/usr/bin/env python3
"""Verify every Cai Shen Fluent locale parses cleanly and matches English parity.

Checks performed for every locale directory under `locales/`:
  1. `caishen.ftl` exists and parses cleanly (no duplicate IDs, balanced braces,
     valid Fluent message syntax, non-empty message values).
  2. Exact message ID parity with `locales/en/caishen.ftl` (no missing or extra IDs).
  3. Exact `$variable` parity per message ID (no missing or extra variables).

Run from the repository root:

    python3 scripts/check_locale_sync.py

Exit codes:
  0 — all locales parse cleanly and match `en` in message IDs and `$variables`.
  1 — syntax error, missing catalog, or message/variable mismatch found.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCALES_ROOT = REPO_ROOT / "locales"
CANONICAL_LOCALE = "en"
CATALOG_FILENAME = "caishen.ftl"

MESSAGE_DEF = re.compile(r"^([A-Za-z][A-Za-z0-9_-]*)\s*=(.*)$")
ATTRIBUTE_DEF = re.compile(r"^\s+\.([A-Za-z][A-Za-z0-9_-]*)\s*=(.*)$")
VAR_REF = re.compile(r"\$([A-Za-z][A-Za-z0-9_-]*)")


def parse_ftl(path: Path) -> tuple[dict[str, set[str]], list[str]]:
    """Parse a Fluent `.ftl` catalog into `{message_id: set_of_variable_names}`.

    Returns `(messages, errors)`.
    """
    messages: dict[str, set[str]] = {}
    errors: list[str] = []

    current_id: str | None = None
    current_lines: list[str] = []
    current_start_line = 0

    def finalize_current() -> None:
        nonlocal current_id, current_lines
        if current_id is None:
            return
        body = "\n".join(current_lines).strip()
        if not body:
            errors.append(
                f"{path.name}:{current_start_line}: message '{current_id}' has an empty value"
            )
        # Validate balanced braces outside escaped sequences.
        depth = 0
        for ch in body:
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth < 0:
                    errors.append(
                        f"{path.name}:{current_start_line}: unmatched '}}' in '{current_id}'"
                    )
                    break
        if depth > 0:
            errors.append(
                f"{path.name}:{current_start_line}: unclosed '{{' in '{current_id}'"
            )

        messages[current_id] = set(VAR_REF.findall(body))
        current_id = None
        current_lines = []

    raw_lines = path.read_text(encoding="utf-8").splitlines()
    for line_no, line in enumerate(raw_lines, start=1):
        stripped = line.strip()
        if not stripped:
            if current_id is not None:
                current_lines.append("")
            continue
        if line.startswith("#"):
            finalize_current()
            continue

        if line[0] in (" ", "\t"):
            if current_id is None:
                errors.append(
                    f"{path.name}:{line_no}: unexpected indented line outside any message"
                )
                continue
            # Support indented continuation lines, variant lines, and attributes.
            if ATTRIBUTE_DEF.match(line):
                current_lines.append(line)
            else:
                current_lines.append(line)
            continue

        match = MESSAGE_DEF.match(line)
        if not match:
            errors.append(
                f"{path.name}:{line_no}: invalid Fluent entry: {line!r}"
            )
            finalize_current()
            continue

        finalize_current()
        msg_id = match.group(1)
        if msg_id in messages:
            errors.append(
                f"{path.name}:{line_no}: duplicate message ID '{msg_id}'"
            )
        current_id = msg_id
        current_start_line = line_no
        current_lines = [match.group(2)]

    finalize_current()
    return messages, errors


def main() -> int:
    if not LOCALES_ROOT.exists():
        print(f"ERROR: locales directory not found: {LOCALES_ROOT}", file=sys.stderr)
        return 1

    canonical_path = LOCALES_ROOT / CANONICAL_LOCALE / CATALOG_FILENAME
    if not canonical_path.exists():
        print(
            f"ERROR: canonical catalog not found: {canonical_path}", file=sys.stderr
        )
        return 1

    canonical_msgs, canonical_errors = parse_ftl(canonical_path)
    if canonical_errors:
        print(f"ERROR: failed to parse {canonical_path}:", file=sys.stderr)
        for err in canonical_errors:
            print(f"  {err}", file=sys.stderr)
        return 1

    canonical_keys = set(canonical_msgs.keys())
    print(f"Canonical locale '{CANONICAL_LOCALE}': {len(canonical_keys)} messages parsed cleanly.")

    locale_dirs = sorted(
        d for d in LOCALES_ROOT.iterdir() if d.is_dir() and not d.name.startswith(".")
    )
    other_locales = [d for d in locale_dirs if d.name != CANONICAL_LOCALE]
    if not other_locales:
        print("WARNING: no non-canonical locales found under locales/.", file=sys.stderr)

    ok = True
    for locale_dir in other_locales:
        tag = locale_dir.name
        catalog_path = locale_dir / CATALOG_FILENAME
        if not catalog_path.exists():
            print(f"ERROR: locale '{tag}' is missing {CATALOG_FILENAME}", file=sys.stderr)
            ok = False
            continue

        msgs, errs = parse_ftl(catalog_path)
        if errs:
            ok = False
            print(f"ERROR: locale '{tag}' syntax errors:", file=sys.stderr)
            for err in errs:
                print(f"  {err}", file=sys.stderr)
            continue

        keys = set(msgs.keys())
        missing = sorted(canonical_keys - keys)
        extra = sorted(keys - canonical_keys)

        var_mismatches: list[str] = []
        for msg_id in sorted(canonical_keys & keys):
            expected_vars = canonical_msgs[msg_id]
            actual_vars = msgs[msg_id]
            if expected_vars != actual_vars:
                missing_v = sorted(expected_vars - actual_vars)
                extra_v = sorted(actual_vars - expected_vars)
                parts = []
                if missing_v:
                    parts.append(f"missing ${', $'.join(missing_v)}")
                if extra_v:
                    parts.append(f"extra ${', $'.join(extra_v)}")
                var_mismatches.append(f"{msg_id} ({'; '.join(parts)})")

        if missing or extra or var_mismatches:
            ok = False
            print(f"ERROR: locale '{tag}' is out of sync with '{CANONICAL_LOCALE}':", file=sys.stderr)
            if missing:
                print(f"  missing keys ({len(missing)}): {', '.join(missing)}", file=sys.stderr)
            if extra:
                print(f"  extra keys ({len(extra)}): {', '.join(extra)}", file=sys.stderr)
            if var_mismatches:
                print(f"  variable mismatches ({len(var_mismatches)}):", file=sys.stderr)
                for mm in var_mismatches:
                    print(f"    {mm}", file=sys.stderr)
        else:
            print(
                f"Locale '{tag}': OK ({len(keys)} messages, 100% key and $variable parity)."
            )

    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
