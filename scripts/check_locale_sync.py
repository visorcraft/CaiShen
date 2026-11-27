#!/usr/bin/env python3
"""Verify every CaiShen Fluent locale parses cleanly and matches English parity.

Checks performed for every locale directory under `locales/`:
  1. `caishen.ftl` exists and parses cleanly under strict Fluent 1.0 grammar
     (no duplicate IDs, no malformed placeables such as `{ ??? }`, valid
     select expressions with a single default `*` variant, valid string
     escapes, non-empty message values/attributes).
  2. Exact message & term ID parity with `locales/en/caishen.ftl` (no missing
     or extra IDs).
  3. Separate `$variable` parity for message values AND each message attribute
     (attribute variables are validated per-attribute and never merged into
     value variables).
  4. Style & branding hygiene: zero em-dashes (U+2014) and zero spaced
     `"Cai Shen"` brand strings in any catalog.

Run from the repository root:

    python3 scripts/check_locale_sync.py

Exit codes:
  0 - all locales parse cleanly and match `en` in message IDs, attributes, and `$variables`.
  1 - syntax error, missing catalog, style violation, or message/attribute/variable mismatch found.
"""

from __future__ import annotations

import argparse
import dataclasses
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCALES_ROOT = REPO_ROOT / "locales"
CANONICAL_LOCALE = "en"
CATALOG_FILENAME = "caishen.ftl"


@dataclasses.dataclass
class ParsedEntry:
    """Parsed representation of a Fluent message or term."""

    is_term: bool
    has_value: bool
    value_vars: set[str]
    attr_vars: dict[str, set[str]]


class FluentSyntaxError(Exception):
    def __init__(self, line: int, col: int, message: str) -> None:
        super().__init__(message)
        self.line = line
        self.col = col
        self.message = message


class FluentParser:
    """Strict recursive-descent parser for Fluent 1.0 `.ftl` resources."""

    def __init__(self, source: str, filename: str = "<memory>") -> None:
        # Normalize CRLF / CR to LF per Fluent spec.
        self.src = source.replace("\r\n", "\n").replace("\r", "\n")
        self.length = len(self.src)
        self.pos = 0
        self.line = 1
        self.col = 1
        self.filename = filename
        self.errors: list[str] = []
        self.entries: dict[str, ParsedEntry] = {}

    def peek(self, offset: int = 0) -> str:
        idx = self.pos + offset
        if 0 <= idx < self.length:
            return self.src[idx]
        return ""

    def eof(self) -> bool:
        return self.pos >= self.length

    def advance(self, count: int = 1) -> str:
        out: list[str] = []
        for _ in range(count):
            if self.pos >= self.length:
                break
            ch = self.src[self.pos]
            self.pos += 1
            if ch == "\n":
                self.line += 1
                self.col = 1
            else:
                self.col += 1
            out.append(ch)
        return "".join(out)

    def error(self, message: str, line: int | None = None, col: int | None = None) -> FluentSyntaxError:
        return FluentSyntaxError(
            self.line if line is None else line,
            self.col if col is None else col,
            message,
        )

    def skip_blank_inline(self) -> int:
        start = self.pos
        while self.peek() == " ":
            self.advance()
        return self.pos - start

    def skip_blank(self) -> None:
        while self.peek() in (" ", "\n"):
            self.advance()

    def skip_to_next_entry(self) -> None:
        while not self.eof():
            if self.peek() == "\n":
                self.advance()
                ch = self.peek()
                if ch not in (" ", "\t", "\n", ""):
                    return
            else:
                self.advance()

    @staticmethod
    def is_id_start(ch: str) -> bool:
        return ("a" <= ch <= "z") or ("A" <= ch <= "Z")

    @staticmethod
    def is_id_char(ch: str) -> bool:
        return (
            ("a" <= ch <= "z")
            or ("A" <= ch <= "Z")
            or ("0" <= ch <= "9")
            or ch in ("_", "-")
        )

    @staticmethod
    def is_func_char(ch: str) -> bool:
        return ("A" <= ch <= "Z") or ("0" <= ch <= "9") or ch in ("_", "-")

    def parse_identifier(self) -> str:
        if not self.is_id_start(self.peek()):
            raise self.error(f"expected identifier, found {self.peek()!r}")
        chars = [self.advance()]
        while self.is_id_char(self.peek()):
            chars.append(self.advance())
        return "".join(chars)

    def parse_number_literal(self) -> str:
        chars: list[str] = []
        if self.peek() == "-":
            chars.append(self.advance())
        if not self.peek().isdigit():
            raise self.error("expected digit in number literal")
        while self.peek().isdigit():
            chars.append(self.advance())
        if self.peek() == ".":
            chars.append(self.advance())
            if not self.peek().isdigit():
                raise self.error("expected fractional digits after '.' in number literal")
            while self.peek().isdigit():
                chars.append(self.advance())
        return "".join(chars)

    def parse_string_literal(self) -> str:
        if self.peek() != '"':
            raise self.error('expected \'"\' to start string literal')
        start_line, start_col = self.line, self.col
        self.advance()
        chars: list[str] = []
        while not self.eof():
            ch = self.peek()
            if ch == '"':
                self.advance()
                return "".join(chars)
            if ch == "\n":
                raise self.error("unterminated string literal", start_line, start_col)
            if ch == "\\":
                self.advance()
                esc = self.peek()
                if esc in ('"', "\\"):
                    chars.append(self.advance())
                elif esc == "u":
                    self.advance()
                    hex_digits = self.advance(4)
                    if len(hex_digits) != 4 or any(
                        c not in "0123456789abcdefABCDEF" for c in hex_digits
                    ):
                        raise self.error(f"invalid \\u escape '\\u{hex_digits}'")
                    chars.append(chr(int(hex_digits, 16)))
                elif esc == "U":
                    self.advance()
                    hex_digits = self.advance(6)
                    if len(hex_digits) != 6 or any(
                        c not in "0123456789abcdefABCDEF" for c in hex_digits
                    ):
                        raise self.error(f"invalid \\U escape '\\U{hex_digits}'")
                    cp = int(hex_digits, 16)
                    if cp > 0x10FFFF:
                        raise self.error(f"unicode escape out of range: '\\U{hex_digits}'")
                    chars.append(chr(cp))
                else:
                    raise self.error(f"invalid string escape '\\{esc}'")
            else:
                chars.append(self.advance())
        raise self.error("unterminated string literal", start_line, start_col)

    def parse_call_arguments(self, vars_out: set[str]) -> None:
        if self.peek() != "(":
            raise self.error("expected '(' to start call arguments")
        self.advance()
        seen_named: set[str] = set()
        expect_arg = False
        while True:
            self.skip_blank()
            if self.peek() == ")":
                if expect_arg:
                    # Fluent allows trailing comma before ')'
                    pass
                self.advance()
                return
            if self.eof():
                raise self.error("unterminated call arguments; expected ')'")

            # Check for named argument: Identifier blank? ":" blank? (StringLiteral | NumberLiteral)
            saved_pos, saved_line, saved_col = self.pos, self.line, self.col
            is_named = False
            if self.is_id_start(self.peek()):
                arg_name = self.parse_identifier()
                self.skip_blank()
                if self.peek() == ":":
                    is_named = True
                    self.advance()
                    self.skip_blank()
                    if arg_name in seen_named:
                        raise self.error(f"duplicate named argument '{arg_name}'")
                    seen_named.add(arg_name)
                    ch = self.peek()
                    if ch == '"':
                        self.parse_string_literal()
                    elif ch == "-" or ch.isdigit():
                        self.parse_number_literal()
                    else:
                        raise self.error(
                            f"named argument '{arg_name}' value must be a string or number literal"
                        )
                else:
                    self.pos, self.line, self.col = saved_pos, saved_line, saved_col

            if not is_named:
                if seen_named:
                    raise self.error("positional arguments cannot follow named arguments")
                self.parse_inline_expression(vars_out)

            self.skip_blank()
            if self.peek() == ",":
                self.advance()
                expect_arg = True
                continue
            if self.peek() == ")":
                self.advance()
                return
            raise self.error(f"expected ',' or ')' in call arguments, found {self.peek()!r}")

    def parse_inline_expression(self, vars_out: set[str]) -> str:
        """Parse a Fluent InlineExpression and return its kind tag."""
        ch = self.peek()
        if ch == '"':
            self.parse_string_literal()
            return "string"
        if ch == "$":
            self.advance()
            var_name = self.parse_identifier()
            vars_out.add(var_name)
            return "var"
        if ch == "{":
            self.parse_placeable(vars_out)
            return "placeable"
        if ch == "-":
            nxt = self.peek(1)
            if nxt.isdigit():
                self.parse_number_literal()
                return "number"
            if self.is_id_start(nxt):
                self.advance()  # '-'
                self.parse_identifier()
                has_attr = False
                if self.peek() == ".":
                    self.advance()
                    self.parse_identifier()
                    has_attr = True
                if self.peek() == "(":
                    self.parse_call_arguments(vars_out)
                return "term_attr" if has_attr else "term"
            raise self.error(f"unexpected '-' in expression followed by {nxt!r}")
        if ch.isdigit():
            self.parse_number_literal()
            return "number"
        if self.is_id_start(ch):
            ident = self.parse_identifier()
            if self.peek() == "(":
                if not all(self.is_func_char(c) for c in ident):
                    raise self.error(
                        f"function reference '{ident}' must be uppercase ASCII [A-Z0-9_-]"
                    )
                self.parse_call_arguments(vars_out)
                return "function"
            if self.peek() == ".":
                self.advance()
                self.parse_identifier()
                return "message_attr"
            return "message"
        raise self.error(f"invalid expression token starting with {ch!r}")

    def parse_variant_key(self) -> str:
        self.skip_blank()
        ch = self.peek()
        if ch == "-" or ch.isdigit():
            key = self.parse_number_literal()
        elif self.is_id_start(ch):
            key = self.parse_identifier()
        else:
            raise self.error(f"invalid variant key starting with {ch!r}")
        self.skip_blank()
        if self.peek() != "]":
            raise self.error(f"expected ']' after variant key '{key}', found {self.peek()!r}")
        self.advance()
        return key

    def parse_select_variants(self, vars_out: set[str]) -> None:
        default_count = 0
        variant_count = 0
        seen_keys: set[str] = set()

        while True:
            self.skip_blank()
            if self.peek() == "}":
                break
            if self.eof():
                raise self.error("unterminated select expression; expected '}'")

            is_default = False
            if self.peek() == "*":
                is_default = True
                default_count += 1
                self.advance()

            if self.peek() != "[":
                raise self.error(
                    f"expected variant '[key]' or '*[key]' in select expression, found {self.peek()!r}"
                )
            self.advance()
            key = self.parse_variant_key()
            if key in seen_keys:
                raise self.error(f"duplicate variant key '[{key}]' in select expression")
            seen_keys.add(key)

            self.skip_blank_inline()
            has_pattern = self.parse_pattern(vars_out, in_select_variant=True)
            if not has_pattern:
                raise self.error(f"variant '[{key}]' must have a non-empty pattern")
            variant_count += 1

        if variant_count == 0:
            raise self.error("select expression must have at least one variant")
        if default_count == 0:
            raise self.error("select expression is missing a default '*' variant")
        if default_count > 1:
            raise self.error("select expression must have only one default '*' variant")

    def parse_placeable(self, vars_out: set[str]) -> None:
        start_line, start_col = self.line, self.col
        if self.peek() != "{":
            raise self.error("expected '{' to start placeable")
        self.advance()
        self.skip_blank()
        if self.peek() == "}":
            raise self.error("empty placeable '{}'", start_line, start_col)

        expr_kind = self.parse_inline_expression(vars_out)
        self.skip_blank()

        if self.peek() == "-" and self.peek(1) == ">":
            if expr_kind not in ("string", "number", "var", "function", "term_attr"):
                raise self.error(
                    f"invalid selector expression kind '{expr_kind}' before '->'"
                )
            self.advance(2)
            self.skip_blank_inline()
            if self.peek() != "\n":
                raise self.error("expected newline after '->' in select expression")
            self.advance()
            self.parse_select_variants(vars_out)
            self.skip_blank()

        if self.peek() != "}":
            raise self.error(
                f"expected '}}' to close placeable opened at line {start_line}:{start_col}, found {self.peek()!r}"
            )
        self.advance()

    def is_pattern_continuation_line(self, in_select_variant: bool) -> bool:
        """Check if an indented line after newline continues the current pattern."""
        # Peek ahead past blank lines and spaces without mutating state.
        idx = self.pos
        while idx < self.length and self.src[idx] == "\n":
            idx += 1
        if idx >= self.length:
            return False
        if self.src[idx] != " ":
            return False
        while idx < self.length and self.src[idx] == " ":
            idx += 1
        if idx >= self.length or self.src[idx] == "\n":
            return False
        ch = self.src[idx]
        if ch in (".", "*", "["):
            return False
        if in_select_variant and ch == "}":
            return False
        return True

    def parse_pattern(self, vars_out: set[str], in_select_variant: bool = False) -> bool:
        """Parse a Fluent Pattern into `vars_out`. Returns True if non-empty."""
        saw_element = False

        # Parse content on the first line (same line as '=' or ']').
        while not self.eof():
            ch = self.peek()
            if ch == "\n":
                break
            if ch == "}":
                if in_select_variant:
                    # Closing brace of enclosing select expression on same line is invalid
                    # without newline, or signals end; treat stray '}' in text as error.
                    raise self.error("unmatched '}' in pattern text")
                raise self.error("unmatched '}' in pattern text")
            if ch == "{":
                self.parse_placeable(vars_out)
                saw_element = True
            else:
                self.advance()
                saw_element = True

        # Parse indented continuation lines.
        while self.peek() == "\n":
            if not self.is_pattern_continuation_line(in_select_variant):
                break
            # Consume blank lines and leading indentation of the continuation line.
            while self.peek() == "\n":
                self.advance()
            self.skip_blank_inline()
            while not self.eof():
                ch = self.peek()
                if ch == "\n":
                    break
                if ch == "}":
                    raise self.error("unmatched '}' in pattern text")
                if ch == "{":
                    self.parse_placeable(vars_out)
                    saw_element = True
                else:
                    self.advance()
                    saw_element = True

        return saw_element

    def parse_attributes(self, entry_id: str) -> dict[str, set[str]]:
        attrs: dict[str, set[str]] = {}
        while True:
            saved_pos, saved_line, saved_col = self.pos, self.line, self.col
            self.skip_blank()
            if self.pos == saved_pos and self.col == 1:
                # Could only happen if already at col 1 without preceding newline.
                pass
            # Attributes must be indented (col > 1) and start with '.'.
            if self.col <= 1 or self.peek() != ".":
                self.pos, self.line, self.col = saved_pos, saved_line, saved_col
                break
            self.advance()  # '.'
            attr_name = self.parse_identifier()
            if attr_name in attrs:
                raise self.error(f"duplicate attribute '.{attr_name}' on '{entry_id}'")
            self.skip_blank_inline()
            if self.peek() != "=":
                raise self.error(
                    f"expected '=' after attribute '.{attr_name}' on '{entry_id}'"
                )
            self.advance()
            self.skip_blank_inline()
            attr_vars: set[str] = set()
            has_pattern = self.parse_pattern(attr_vars)
            if not has_pattern:
                raise self.error(
                    f"attribute '.{attr_name}' on '{entry_id}' must have a non-empty value"
                )
            attrs[attr_name] = attr_vars
        return attrs

    def parse_comment(self) -> None:
        hashes = 0
        while self.peek() == "#" and hashes < 3:
            self.advance()
            hashes += 1
        ch = self.peek()
        if ch not in (" ", "\n", ""):
            raise self.error("comment '#' must be followed by a space or newline")
        while not self.eof() and self.peek() != "\n":
            self.advance()

    def parse(self) -> tuple[dict[str, ParsedEntry], list[str]]:
        while not self.eof():
            # Skip blank lines at top level.
            if self.peek() == "\n":
                self.advance()
                continue

            ch = self.peek()
            if ch in (" ", "\t"):
                # Blank-only indented line is permitted; non-blank indented line outside entry is an error.
                line_start = self.line
                col_start = self.col
                while self.peek() in (" ", "\t"):
                    self.advance()
                if self.peek() in ("\n", ""):
                    if self.peek() == "\n":
                        self.advance()
                    continue
                self.errors.append(
                    f"{self.filename}:{line_start}:{col_start}: unexpected indented line outside any message"
                )
                self.skip_to_next_entry()
                continue

            if ch == "#":
                try:
                    self.parse_comment()
                except FluentSyntaxError as exc:
                    self.errors.append(
                        f"{self.filename}:{exc.line}:{exc.col}: {exc.message}"
                    )
                    self.skip_to_next_entry()
                continue

            entry_line = self.line
            entry_col = self.col
            try:
                is_term = False
                if ch == "-":
                    is_term = True
                    self.advance()
                    entry_id = "-" + self.parse_identifier()
                elif self.is_id_start(ch):
                    entry_id = self.parse_identifier()
                else:
                    raise self.error(f"invalid Fluent entry starting with {ch!r}")

                if entry_id in self.entries:
                    raise self.error(
                        f"duplicate entry ID '{entry_id}'", entry_line, entry_col
                    )

                self.skip_blank_inline()
                if self.peek() != "=":
                    raise self.error(f"expected '=' after '{entry_id}'")
                self.advance()
                self.skip_blank_inline()

                value_vars: set[str] = set()
                has_value = self.parse_pattern(value_vars)
                attrs = self.parse_attributes(entry_id)

                if is_term and not has_value:
                    raise self.error(
                        f"term '{entry_id}' must have a non-empty value",
                        entry_line,
                        entry_col,
                    )
                if not has_value and not attrs:
                    raise self.error(
                        f"message '{entry_id}' has an empty value and no attributes",
                        entry_line,
                        entry_col,
                    )

                self.entries[entry_id] = ParsedEntry(
                    is_term=is_term,
                    has_value=has_value,
                    value_vars=value_vars,
                    attr_vars=attrs,
                )

                # Consume trailing blank inline spaces before EOL.
                self.skip_blank_inline()
                if self.peek() == "\n":
                    self.advance()
                elif not self.eof():
                    raise self.error(f"unexpected trailing character {self.peek()!r}")
            except FluentSyntaxError as exc:
                self.errors.append(
                    f"{self.filename}:{exc.line}:{exc.col}: {exc.message}"
                )
                self.skip_to_next_entry()

        return self.entries, self.errors


def parse_ftl_text(
    source: str, filename: str = "<memory>"
) -> tuple[dict[str, ParsedEntry], list[str]]:
    """Parse Fluent `.ftl` source text into `{entry_id: ParsedEntry}` and syntax errors."""
    return FluentParser(source, filename).parse()


def parse_ftl(path: Path) -> tuple[dict[str, ParsedEntry], list[str]]:
    """Parse a Fluent `.ftl` catalog file."""
    return parse_ftl_text(path.read_text(encoding="utf-8"), path.name)


def compare_catalogs(
    canonical: dict[str, ParsedEntry], target: dict[str, ParsedEntry]
) -> tuple[list[str], list[str], list[str]]:
    """Compare a target locale catalog against canonical `en`.

    Returns `(missing_ids, extra_ids, detail_mismatches)` where `detail_mismatches`
    checks value presence, value `$variables`, attribute names, and per-attribute
    `$variables` independently.
    """
    canonical_keys = set(canonical.keys())
    target_keys = set(target.keys())
    missing = sorted(canonical_keys - target_keys)
    extra = sorted(target_keys - canonical_keys)

    mismatches: list[str] = []
    for entry_id in sorted(canonical_keys & target_keys):
        c_entry = canonical[entry_id]
        t_entry = target[entry_id]
        if c_entry.has_value != t_entry.has_value:
            mismatches.append(
                f"{entry_id} (value presence mismatch: expected has_value={c_entry.has_value}, got {t_entry.has_value})"
            )
        if c_entry.value_vars != t_entry.value_vars:
            missing_v = sorted(c_entry.value_vars - t_entry.value_vars)
            extra_v = sorted(t_entry.value_vars - c_entry.value_vars)
            parts: list[str] = []
            if missing_v:
                parts.append(f"missing ${', $'.join(missing_v)}")
            if extra_v:
                parts.append(f"extra ${', $'.join(extra_v)}")
            mismatches.append(f"{entry_id} [value] ({'; '.join(parts)})")

        c_attrs = set(c_entry.attr_vars.keys())
        t_attrs = set(t_entry.attr_vars.keys())
        if c_attrs != t_attrs:
            missing_a = sorted(c_attrs - t_attrs)
            extra_a = sorted(t_attrs - c_attrs)
            parts = []
            if missing_a:
                parts.append(f"missing .{', .'.join(missing_a)}")
            if extra_a:
                parts.append(f"extra .{', .'.join(extra_a)}")
            mismatches.append(f"{entry_id} [attributes] ({'; '.join(parts)})")

        for attr_name in sorted(c_attrs & t_attrs):
            c_av = c_entry.attr_vars[attr_name]
            t_av = t_entry.attr_vars[attr_name]
            if c_av != t_av:
                missing_v = sorted(c_av - t_av)
                extra_v = sorted(t_av - c_av)
                parts = []
                if missing_v:
                    parts.append(f"missing ${', $'.join(missing_v)}")
                if extra_v:
                    parts.append(f"extra ${', $'.join(extra_v)}")
                mismatches.append(f"{entry_id}.{attr_name} ({'; '.join(parts)})")

    return missing, extra, mismatches


def check_catalog_hygiene(path: Path) -> list[str]:
    """Ensure a catalog contains zero U+2014 em-dashes and zero spaced 'Cai Shen'."""
    issues: list[str] = []
    for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if "\u2014" in line:
            issues.append(f"{path}:{line_no}: contains forbidden em-dash (U+2014); use '-' instead")
        if "Cai Shen" in line:
            issues.append(f"{path}:{line_no}: contains spaced 'Cai Shen'; use 'CaiShen' instead")
    return issues


def check_locales_dir(locales_root: Path) -> int:
    if not locales_root.exists():
        print(f"ERROR: locales directory not found: {locales_root}", file=sys.stderr)
        return 1

    canonical_path = locales_root / CANONICAL_LOCALE / CATALOG_FILENAME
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

    ok = True
    canonical_hygiene = check_catalog_hygiene(canonical_path)
    if canonical_hygiene:
        ok = False
        print(f"ERROR: locale '{CANONICAL_LOCALE}' hygiene issues:", file=sys.stderr)
        for issue in canonical_hygiene:
            print(f"  {issue}", file=sys.stderr)

    print(
        f"Canonical locale '{CANONICAL_LOCALE}': {len(canonical_msgs)} messages parsed cleanly."
    )

    locale_dirs = sorted(
        d for d in locales_root.iterdir() if d.is_dir() and not d.name.startswith(".")
    )
    other_locales = [d for d in locale_dirs if d.name != CANONICAL_LOCALE]
    if not other_locales:
        print("WARNING: no non-canonical locales found under locales/.", file=sys.stderr)

    for locale_dir in other_locales:
        tag = locale_dir.name
        catalog_path = locale_dir / CATALOG_FILENAME
        if not catalog_path.exists():
            print(
                f"ERROR: locale '{tag}' is missing {CATALOG_FILENAME}",
                file=sys.stderr,
            )
            ok = False
            continue

        msgs, errs = parse_ftl(catalog_path)
        if errs:
            ok = False
            print(f"ERROR: locale '{tag}' syntax errors:", file=sys.stderr)
            for err in errs:
                print(f"  {err}", file=sys.stderr)
            continue

        hygiene_issues = check_catalog_hygiene(catalog_path)
        if hygiene_issues:
            ok = False
            print(f"ERROR: locale '{tag}' hygiene issues:", file=sys.stderr)
            for issue in hygiene_issues:
                print(f"  {issue}", file=sys.stderr)

        missing, extra, mismatches = compare_catalogs(canonical_msgs, msgs)
        if missing or extra or mismatches:
            ok = False
            print(
                f"ERROR: locale '{tag}' is out of sync with '{CANONICAL_LOCALE}':",
                file=sys.stderr,
            )
            if missing:
                print(
                    f"  missing keys ({len(missing)}): {', '.join(missing)}",
                    file=sys.stderr,
                )
            if extra:
                print(
                    f"  extra keys ({len(extra)}): {', '.join(extra)}",
                    file=sys.stderr,
                )
            if mismatches:
                print(
                    f"  value/attribute/variable mismatches ({len(mismatches)}):",
                    file=sys.stderr,
                )
                for mm in mismatches:
                    print(f"    {mm}", file=sys.stderr)
        else:
            print(
                f"Locale '{tag}': OK ({len(msgs)} messages, 100% key, attribute, and $variable parity)."
            )

    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--locales-dir",
        type=Path,
        default=LOCALES_ROOT,
        help="Path to locales directory (default: repo locales/)",
    )
    args = parser.parse_args(argv)
    return check_locales_dir(args.locales_dir)


if __name__ == "__main__":
    sys.exit(main())
