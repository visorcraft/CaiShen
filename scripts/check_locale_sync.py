#!/usr/bin/env python3
"""Verify every CaiShen Fluent locale parses cleanly, matches English parity, and syncs with keys.ts.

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
     spellings of the brand in any catalog or `ui/src/i18n/keys.ts`.
  5. Exact key & `$variable` parity between `locales/en/caishen.ftl` and
     TypeScript `MessageVariableMap` in `ui/src/i18n/keys.ts` (including zero
     duplicate keys in `keys.ts`).

Run from the repository root:

    python3 scripts/check_locale_sync.py
    python3 scripts/check_locale_sync.py --report-unused

Exit codes:
  0 - all locales and `keys.ts` parse cleanly and match `en` with 100% parity.
  1 - syntax error, missing catalog, style violation, or key/attribute/variable mismatch found.
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCALES_ROOT = REPO_ROOT / "locales"
DEFAULT_KEYS_TS_PATH = REPO_ROOT / "ui" / "src" / "i18n" / "keys.ts"
DEFAULT_IPC_TYPES_PATH = REPO_ROOT / "ui" / "src" / "ipc" / "types.ts"
DEFAULT_IPC_CLIENT_PATH = REPO_ROOT / "ui" / "src" / "ipc" / "client.ts"
DEFAULT_DESKTOP_LIB_RS_PATH = REPO_ROOT / "apps" / "desktop" / "src" / "lib.rs"
DEFAULT_MOBILE_LIB_RS_PATH = REPO_ROOT / "apps" / "mobile" / "src" / "lib.rs"
DEFAULT_SEARCH_RS_PATH = REPO_ROOT / "crates" / "caishen-core" / "src" / "search.rs"
DEFAULT_APP_DEFAULTS_TS_PATH = REPO_ROOT / "ui" / "src" / "hooks" / "appDefaults.ts"
DEFAULT_FIELD_LABELS_TS_PATH = REPO_ROOT / "ui" / "src" / "i18n" / "fieldLabels.ts"
DEFAULT_RUST_IPC_ERROR_DIRS: tuple[Path, ...] = (
    REPO_ROOT / "apps" / "desktop" / "src",
    REPO_ROOT / "apps" / "mobile" / "src",
    REPO_ROOT / "crates" / "caishen-remote" / "src",
)
DEFAULT_UI_SRC_ROOT = REPO_ROOT / "ui" / "src"
DEFAULT_HYGIENE_DOC_PATHS: tuple[Path, ...] = tuple(REPO_ROOT / name for name in (
    "README.md",
    "container/README.md",
    "packaging/org.visorcraft.caishen.desktop",
    "packaging/org.visorcraft.caishen.metainfo.xml",
    "packaging/arch/PKGBUILD",
))
CANONICAL_LOCALE = "en"
CATALOG_FILENAME = "caishen.ftl"
CLDR_PLURAL_CATEGORIES = frozenset({"zero", "one", "two", "few", "many", "other"})
_HEX_DIGITS = frozenset("0123456789abcdefABCDEF")
_UNICODE_ESCAPE_BMP_WIDTH = 4
_UNICODE_ESCAPE_FULL_WIDTH = 6
_UNICODE_MAX_CODE_POINT = 0x10FFFF


def _is_hex_digits(text: str, width: int) -> bool:
    """Return True when `text` is exactly `width` ASCII hex digits."""
    return len(text) == width and all(ch in _HEX_DIGITS for ch in text)

# Prefixes resolved dynamically at runtime via template literals in `ui/src/`.
DYNAMIC_KEY_PREFIXES: tuple[str, ...] = (
    "error-",
    "settings-language-",
    "settings-density-",
    "theme-",
    "staleness-",
    "kind-",
    "bucket-",
    "snapshot-bucket-",
    "person-kind-",
    "cadence-",
    "prop-kind-",
    "lp-loan-subtype-",
    "cc-bonus-status-",
    "cc-autopay-",
    "bgt-cadence-",
    "bgt-amount-kind-",
    "bgt-due-rule-",
    "bgt-tag-",
    "bgt-link-kind-",
    "bgt-pay-basis-",
    "bgt-split-kind-",
    "ctr-source-",
    "loy-kind-",
    "loy-act-",
    "id-doc-type-",
    "ag-kind-",
    "ccol-reg-",
    "ccol-type-",
    "bk-reg-",
)


@dataclasses.dataclass
class ParsedEntry:
    """Parsed representation of a Fluent message or term."""

    is_term: bool
    has_value: bool
    value_vars: set[str]
    attr_vars: dict[str, set[str]]
    refs: set[str] = dataclasses.field(default_factory=set)
    non_plural_select_keys: set[frozenset[str]] = dataclasses.field(default_factory=set)
    plural_vars: set[str] = dataclasses.field(default_factory=set)


class FluentSyntaxError(Exception):
    """A Fluent grammar error recorded at a 1-based line and column."""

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
        self._current_refs: set[str] = set()
        self._current_selects: set[frozenset[str]] = set()
        self._current_plural_vars: set[str] = set()
        self._last_selector_var: str | None = None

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
                    hex_digits = self.advance(_UNICODE_ESCAPE_BMP_WIDTH)
                    if not _is_hex_digits(hex_digits, _UNICODE_ESCAPE_BMP_WIDTH):
                        raise self.error(
                            "invalid \\u escape: expected "
                            f"{_UNICODE_ESCAPE_BMP_WIDTH} hex digits, found {hex_digits!r}"
                        )
                    chars.append(chr(int(hex_digits, 16)))
                elif esc == "U":
                    self.advance()
                    hex_digits = self.advance(_UNICODE_ESCAPE_FULL_WIDTH)
                    if not _is_hex_digits(hex_digits, _UNICODE_ESCAPE_FULL_WIDTH):
                        raise self.error(
                            "invalid \\U escape: expected "
                            f"{_UNICODE_ESCAPE_FULL_WIDTH} hex digits, found {hex_digits!r}"
                        )
                    cp = int(hex_digits, 16)
                    if cp > _UNICODE_MAX_CODE_POINT:
                        raise self.error(
                            "unicode escape out of range: "
                            f"U+{cp:X} is above U+{_UNICODE_MAX_CODE_POINT:X}"
                        )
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
        self._last_selector_var = None
        ch = self.peek()
        if ch == '"':
            self.parse_string_literal()
            return "string"
        if ch == "$":
            self.advance()
            var_name = self.parse_identifier()
            vars_out.add(var_name)
            self._last_selector_var = var_name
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
                term_name = "-" + self.parse_identifier()
                has_attr = False
                attr_name = ""
                if self.peek() == ".":
                    self.advance()
                    attr_name = self.parse_identifier()
                    has_attr = True
                self._current_refs.add(f"{term_name}.{attr_name}" if has_attr else term_name)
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
                call_vars: set[str] = set()
                self.parse_call_arguments(call_vars)
                vars_out.update(call_vars)
                if ident == "NUMBER" and len(call_vars) == 1:
                    self._last_selector_var = next(iter(call_vars))
                return "function"
            if self.peek() == ".":
                self.advance()
                attr_name = self.parse_identifier()
                self._current_refs.add(f"{ident}.{attr_name}")
                return "message_attr"
            self._current_refs.add(ident)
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

    def parse_select_variants(
        self, vars_out: set[str], selector_var: str | None = None
    ) -> None:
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

        # Record non-plural enum select key sets so translations must match exact enum keys,
        # and record plural selector variables so keys.ts enforces `number` typing.
        non_plural = frozenset(
            k
            for k in seen_keys
            if k not in CLDR_PLURAL_CATEGORIES and not re.fullmatch(r"-?\d+(?:\.\d+)?", k)
        )
        if non_plural:
            self._current_selects.add(frozenset(seen_keys))
        elif selector_var is not None:
            self._current_plural_vars.add(selector_var)

    def parse_placeable(self, vars_out: set[str]) -> None:
        start_line, start_col = self.line, self.col
        if self.peek() != "{":
            raise self.error("expected '{' to start placeable")
        self.advance()
        self.skip_blank()
        if self.peek() == "}":
            raise self.error("empty placeable '{}'", start_line, start_col)

        expr_kind = self.parse_inline_expression(vars_out)
        selector_var = self._last_selector_var if expr_kind in ("var", "function") else None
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
            self.parse_select_variants(vars_out, selector_var=selector_var)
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
                self._current_refs = set()
                self._current_selects = set()
                self._current_plural_vars = set()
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
                    refs=set(self._current_refs),
                    non_plural_select_keys=set(self._current_selects),
                    plural_vars=set(self._current_plural_vars),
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


def _format_prefixed_delta(missing: list[str], extra: list[str], prefix: str) -> str:
    """Format a Fluent name delta as `missing $a, $b; extra $c`."""
    parts: list[str] = []
    if missing:
        parts.append("missing " + ", ".join(f"{prefix}{name}" for name in missing))
    if extra:
        parts.append("extra " + ", ".join(f"{prefix}{name}" for name in extra))
    return "; ".join(parts)


def compare_catalogs(
    canonical: dict[str, ParsedEntry], target: dict[str, ParsedEntry]
) -> tuple[list[str], list[str], list[str]]:
    """Compare a target locale catalog against canonical `en`.

    Returns `(missing_ids, extra_ids, detail_mismatches)` where `detail_mismatches`
    checks value presence, value `$variables`, attribute names, per-attribute
    `$variables`, and non-plural select variant keys independently.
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
            mismatches.append(
                f"{entry_id} [value] ({_format_prefixed_delta(missing_v, extra_v, '$')})"
            )

        c_attrs = set(c_entry.attr_vars.keys())
        t_attrs = set(t_entry.attr_vars.keys())
        if c_attrs != t_attrs:
            missing_a = sorted(c_attrs - t_attrs)
            extra_a = sorted(t_attrs - c_attrs)
            mismatches.append(
                f"{entry_id} [attributes] ({_format_prefixed_delta(missing_a, extra_a, '.')})"
            )

        for attr_name in sorted(c_attrs & t_attrs):
            c_av = c_entry.attr_vars[attr_name]
            t_av = t_entry.attr_vars[attr_name]
            if c_av != t_av:
                missing_v = sorted(c_av - t_av)
                extra_v = sorted(t_av - c_av)
                mismatches.append(
                    f"{entry_id}.{attr_name} ({_format_prefixed_delta(missing_v, extra_v, '$')})"
                )

        if c_entry.non_plural_select_keys != t_entry.non_plural_select_keys:
            c_sets = sorted(sorted(s) for s in c_entry.non_plural_select_keys)
            t_sets = sorted(sorted(s) for s in t_entry.non_plural_select_keys)
            mismatches.append(
                f"{entry_id} [select variants] (expected {c_sets}, got {t_sets})"
            )

    return missing, extra, mismatches


def check_dangling_references(entries: dict[str, ParsedEntry]) -> list[str]:
    """Verify every `{ msg }`, `{ msg.attr }`, `{ -term }`, or `{ -term.attr }` reference exists."""
    issues: list[str] = []
    for entry_id, entry in sorted(entries.items()):
        for ref in sorted(entry.refs):
            if "." in ref:
                target_id, attr_name = ref.split(".", 1)
                target = entries.get(target_id)
                if target is None:
                    issues.append(f"{entry_id}: references missing entry '{target_id}'")
                elif attr_name not in target.attr_vars:
                    issues.append(
                        f"{entry_id}: references missing attribute '.{attr_name}' on '{target_id}'"
                    )
            else:
                target = entries.get(ref)
                if target is None:
                    issues.append(f"{entry_id}: references missing entry '{ref}'")
                elif not target.has_value:
                    issues.append(
                        f"{entry_id}: references value-less entry '{ref}'"
                    )
    return issues


_DISALLOWED_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b]")


def check_catalog_hygiene(path: Path) -> list[str]:
    """Ensure a file has zero BOM, U+2014 em-dashes, spaced brand, trailing spaces, or control chars."""
    issues: list[str] = []
    raw = path.read_text(encoding="utf-8")
    if raw.startswith("\ufeff"):
        issues.append(f"{path}:1: contains UTF-8 BOM (U+FEFF)")
    for line_no, line in enumerate(raw.splitlines(), start=1):
        if "\u2014" in line:
            issues.append(f"{path}:{line_no}: contains forbidden em-dash (U+2014); use '-' instead")
        if "Cai Shen" in line:
            issues.append(f"{path}:{line_no}: contains spaced 'Cai Shen'; use 'CaiShen' instead")
        if line.endswith(" ") or line.endswith("\t"):
            issues.append(f"{path}:{line_no}: contains trailing whitespace")
        ctrl = _DISALLOWED_CONTROL_RE.search(line)
        if ctrl:
            issues.append(
                f"{path}:{line_no}: contains disallowed control/zero-width character U+{ord(ctrl.group(0)):04X}"
            )
    return issues


def _strip_ts_comments(source: str) -> str:
    """Strip `//` line comments and `/* ... */` block comments while preserving string literals."""
    out: list[str] = []
    i = 0
    n = len(source)
    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""
        if ch in ('"', "'", "`"):
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = source[i]
                out.append(c)
                i += 1
                if c == "\\" and i < n:
                    out.append(source[i])
                    i += 1
                elif c == quote:
                    break
            continue
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and source[i] != "\n":
                i += 1
            continue
        if ch == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (source[i] == "*" and source[i + 1] == "/"):
                if source[i] == "\n":
                    out.append("\n")
                i += 1
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def parse_ts_message_keys_with_types_text(
    source: str, filename: str = "keys.ts"
) -> tuple[dict[str, dict[str, str]], list[str]]:
    """Parse `export interface MessageVariableMap { ... }` into `{msg_id: {var: ts_type}}`.

    Handles `undefined`, single-line `{ a: string; b: number }`, and multi-line
    object payload types, while detecting duplicate keys and malformed entries.
    """
    cleaned = _strip_ts_comments(source)
    header = re.search(r"export\s+interface\s+MessageVariableMap\s*\{", cleaned)
    if not header:
        return {}, [f"{filename}: could not locate `export interface MessageVariableMap`"]

    # Extract balanced body of MessageVariableMap.
    pos = header.end()
    depth = 1
    body_start = pos
    n = len(cleaned)
    while pos < n and depth > 0:
        ch = cleaned[pos]
        if ch in ('"', "'"):
            quote = ch
            pos += 1
            while pos < n:
                if cleaned[pos] == "\\":
                    pos += 2
                    continue
                if cleaned[pos] == quote:
                    pos += 1
                    break
                pos += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                break
        pos += 1

    if depth != 0:
        return {}, [f"{filename}: unterminated `MessageVariableMap` interface body"]

    body = cleaned[body_start:pos]
    entries: dict[str, dict[str, str]] = {}
    errors: list[str] = []

    idx = 0
    blen = len(body)
    while idx < blen:
        while idx < blen and body[idx] in " \t\r\n;":
            idx += 1
        if idx >= blen:
            break

        # Parse quoted key `"foo-bar"` or `'foo-bar'`.
        quote = body[idx]
        if quote not in ('"', "'"):
            errors.append(
                f"{filename}: expected quoted message key in MessageVariableMap, found {body[idx:idx+20]!r}"
            )
            break
        idx += 1
        key_start = idx
        while idx < blen and body[idx] != quote:
            idx += 1
        if idx >= blen:
            errors.append(f"{filename}: unterminated key literal in MessageVariableMap")
            break
        key = body[key_start:idx]
        idx += 1  # closing quote

        while idx < blen and body[idx] in " \t\r\n":
            idx += 1
        if idx >= blen or body[idx] != ":":
            errors.append(f"{filename}: expected ':' after key '{key}'")
            break
        idx += 1  # ':'

        while idx < blen and body[idx] in " \t\r\n":
            idx += 1

        # Parse value type up to top-level ';'.
        val_start = idx
        vdepth = 0
        while idx < blen:
            c = body[idx]
            if c == "{":
                vdepth += 1
            elif c == "}":
                vdepth -= 1
            elif c == ";" and vdepth == 0:
                break
            idx += 1
        type_str = body[val_start:idx].strip()
        if idx < blen and body[idx] == ";":
            idx += 1

        if key in entries:
            errors.append(f"{filename}: duplicate message key '{key}' in MessageVariableMap")
            continue

        if type_str == "undefined":
            entries[key] = {}
        elif type_str.startswith("{") and type_str.endswith("}"):
            inner = type_str[1:-1].strip()
            var_types: dict[str, str] = {}
            if inner:
                for field in re.split(r"[;,]", inner):
                    field = field.strip()
                    if not field:
                        continue
                    fm = re.match(r"^(?:readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)\??\s*:\s*(.+)$", field)
                    if not fm:
                        errors.append(
                            f"{filename}: malformed variable declaration {field!r} on key '{key}'"
                        )
                        continue
                    vname = fm.group(1)
                    vtype = " ".join(fm.group(2).split())
                    if vname in var_types:
                        errors.append(
                            f"{filename}: duplicate variable '{vname}' on key '{key}'"
                        )
                    var_types[vname] = vtype
            entries[key] = var_types
        else:
            errors.append(
                f"{filename}: unsupported variable payload type {type_str!r} on key '{key}'"
            )

    return entries, errors


def parse_ts_message_keys_text(
    source: str, filename: str = "keys.ts"
) -> tuple[dict[str, set[str]], list[str]]:
    """Parse `export interface MessageVariableMap { ... }` into `{msg_id: set(var_names)}`."""
    typed, errors = parse_ts_message_keys_with_types_text(source, filename)
    return {k: set(v.keys()) for k, v in typed.items()}, errors


def parse_ts_message_keys(path: Path) -> tuple[dict[str, set[str]], list[str]]:
    """Parse `ui/src/i18n/keys.ts`."""
    return parse_ts_message_keys_text(path.read_text(encoding="utf-8"), str(path))


def parse_ts_message_keys_with_types(path: Path) -> tuple[dict[str, dict[str, str]], list[str]]:
    """Parse `ui/src/i18n/keys.ts` preserving variable TypeScript types."""
    return parse_ts_message_keys_with_types_text(path.read_text(encoding="utf-8"), str(path))


def check_ts_plural_var_types(
    canonical: dict[str, ParsedEntry], ts_key_types: dict[str, dict[str, str]]
) -> list[str]:
    """Verify every Fluent CLDR plural selector variable is typed as `number` in `keys.ts`."""
    mismatches: list[str] = []
    for msg_id, entry in sorted(canonical.items()):
        if entry.is_term or not entry.plural_vars:
            continue
        var_types = ts_key_types.get(msg_id)
        if var_types is None:
            continue
        for pvar in sorted(entry.plural_vars):
            ts_type = var_types.get(pvar)
            if ts_type is not None and ts_type != "number":
                mismatches.append(
                    f"{msg_id} (${pvar}: Fluent plural selector must be typed 'number' in keys.ts, got '{ts_type}')"
                )
    return mismatches


def compare_with_ts_keys(
    canonical: dict[str, ParsedEntry], ts_keys: dict[str, set[str]]
) -> tuple[list[str], list[str], list[str]]:
    """Compare canonical English Fluent messages (non-terms) against `keys.ts`."""
    en_message_ids = {k for k, entry in canonical.items() if not entry.is_term}
    ts_ids = set(ts_keys.keys())

    missing_in_ts = sorted(en_message_ids - ts_ids)
    extra_in_ts = sorted(ts_ids - en_message_ids)

    var_mismatches: list[str] = []
    for msg_id in sorted(en_message_ids & ts_ids):
        en_vars = canonical[msg_id].value_vars
        ts_vars = ts_keys[msg_id]
        if en_vars != ts_vars:
            missing_v = sorted(en_vars - ts_vars)
            extra_v = sorted(ts_vars - en_vars)
            parts: list[str] = []
            if missing_v:
                parts.append(f"missing in keys.ts: {', '.join(missing_v)}")
            if extra_v:
                parts.append(f"extra in keys.ts: {', '.join(extra_v)}")
            var_mismatches.append(f"{msg_id} ({'; '.join(parts)})")

    return missing_in_ts, extra_in_ts, var_mismatches


def find_unused_keys(
    canonical: dict[str, ParsedEntry],
    ui_src_root: Path,
    dynamic_prefixes: tuple[str, ...] = DYNAMIC_KEY_PREFIXES,
) -> list[str]:
    """Return canonical message IDs not referenced literally in non-test `ui/src/` files."""
    if not ui_src_root.exists():
        return []

    chunks: list[str] = []
    for path in sorted(ui_src_root.rglob("*")):
        if not path.is_file() or path.suffix not in (".ts", ".tsx"):
            continue
        rel_parts = path.relative_to(ui_src_root).parts
        if "test" in rel_parts or rel_parts == ("i18n", "keys.ts"):
            continue
        chunks.append(_strip_ts_comments(path.read_text(encoding="utf-8")))
    corpus = "\n".join(chunks)

    unused: list[str] = []
    for msg_id, entry in sorted(canonical.items()):
        if entry.is_term:
            continue
        if any(msg_id.startswith(prefix) for prefix in dynamic_prefixes):
            continue
        if f'"{msg_id}"' not in corpus and f"'{msg_id}'" not in corpus:
            unused.append(msg_id)
    return unused


def parse_ipc_known_error_codes_text(
    source: str, filename: str = "types.ts"
) -> tuple[set[str], list[str]]:
    """Parse `KNOWN_IPC_ERROR_CODE_LIST` (in `types.ts`) or `KNOWN_IPC_ERROR_CODES` set."""
    cleaned = _strip_ts_comments(source)
    m = re.search(
        r"KNOWN_IPC_ERROR_CODE_LIST\b[^=]*=\s*\[(.*?)\]\s*(?:as\s+const)?",
        cleaned,
        re.S,
    )
    if not m:
        m = re.search(
            r"KNOWN_IPC_ERROR_CODES\b[^=]*=\s*new\s+Set(?:<[^>]+>)?\(\s*\[(.*?)\]\s*\)",
            cleaned,
            re.S,
        )
    if not m:
        return set(), [
            f"{filename}: could not locate `KNOWN_IPC_ERROR_CODE_LIST` or `KNOWN_IPC_ERROR_CODES`"
        ]

    codes: set[str] = set()
    errors: list[str] = []
    for item in re.finditer(r'["\']([^"\']+)["\']', m.group(1)):
        code = item.group(1)
        if code in codes:
            errors.append(f"{filename}: duplicate IPC error code '{code}'")
        codes.add(code)
    return codes, errors


def compare_ipc_error_codes(
    canonical: dict[str, ParsedEntry], known_codes: set[str]
) -> tuple[list[str], list[str]]:
    """Compare Fluent `error-*` message IDs (excluding `error-unknown`) against `KNOWN_IPC_ERROR_CODES`."""
    expected_from_ftl = {
        k[len("error-"):].replace("-", "_")
        for k, entry in canonical.items()
        if not entry.is_term and k.startswith("error-") and k != "error-unknown"
    }
    missing_in_ts = sorted(expected_from_ftl - known_codes)
    extra_in_ts = sorted(known_codes - expected_from_ftl)
    return missing_in_ts, extra_in_ts


def parse_ts_ipc_command_names_text(
    source: str, filename: str = "client.ts"
) -> tuple[set[str], list[str]]:
    """Parse `export type IpcCommandName = ...;` union members from `ui/src/ipc/client.ts`."""
    cleaned = _strip_ts_comments(source)
    m = re.search(r"export\s+type\s+IpcCommandName\s*=(.*?);", cleaned, re.S)
    if not m:
        return set(), [f"{filename}: could not locate `export type IpcCommandName`"]

    commands: set[str] = set()
    errors: list[str] = []
    for item in re.finditer(r'["\']([a-z0-9_]+)["\']', m.group(1)):
        cmd = item.group(1)
        if cmd in commands:
            errors.append(f"{filename}: duplicate IPC command '{cmd}' in IpcCommandName")
        commands.add(cmd)
    return commands, errors


def parse_rust_tauri_handlers_text(
    source: str, filename: str = "lib.rs"
) -> tuple[set[str], list[str]]:
    """Parse Tauri command identifiers registered in `tauri::generate_handler![...]`."""
    cleaned = _strip_ts_comments(source)
    m = re.search(r"tauri::generate_handler!\s*\[(.*?)\]", cleaned, re.S)
    if not m:
        return set(), [f"{filename}: could not locate `tauri::generate_handler![...]`"]

    handlers: set[str] = set()
    errors: list[str] = []
    for raw_item in m.group(1).split(","):
        token = raw_item.strip()
        if not token:
            continue
        cmd = token.split("::")[-1].strip()
        if not re.fullmatch(r"[a-z0-9_]+", cmd):
            errors.append(f"{filename}: unexpected handler token {token!r}")
            continue
        if cmd in handlers:
            errors.append(f"{filename}: duplicate Tauri handler '{cmd}'")
        handlers.add(cmd)
    return handlers, errors


def compare_ipc_commands(
    ts_commands: set[str], rust_handlers: set[str]
) -> tuple[list[str], list[str]]:
    """Compare TypeScript `IpcCommandName` union against Rust Tauri handlers."""
    missing_in_rust = sorted(ts_commands - rust_handlers)
    missing_in_ts = sorted(rust_handlers - ts_commands)
    return missing_in_rust, missing_in_ts


def parse_rust_search_contract_text(
    source: str, filename: str = "search.rs"
) -> tuple[set[str], set[str], list[str]]:
    """Parse searchable table and field names emitted by `crates/caishen-core/src/search.rs`."""
    cleaned = _strip_ts_comments(source)
    prod = cleaned.split("#[cfg(test)]", 1)[0]
    tables: set[str] = set()
    fields: set[str] = set()

    for m in re.finditer(
        r'scan_table\(\s*[^,]+,\s*"([a-z0-9_]+)"\s*,\s*"([a-z0-9_]+)"\s*,\s*&\[([^\]]+)\]',
        prod,
        re.S,
    ):
        tables.add(m.group(1))
        fields.update(re.findall(r'"([a-z0-9_]+)"', m.group(3)))

    for m in re.finditer(
        r'\(\s*"([a-z0-9_]+)"\s*,\s*"([a-z0-9_]+)"\s*,\s*&\[([^\]]+)\]\s*,?\s*\)',
        prod,
        re.S,
    ):
        tables.add(m.group(1))
        fields.update(re.findall(r'"([a-z0-9_]+)"', m.group(3)))

    if not tables:
        return set(), set(), [f"{filename}: could not locate any searchable tables in search_in_txn"]
    return tables, fields, []


def parse_ts_object_keys_text(
    source: str, const_name: str, filename: str = "<memory>"
) -> tuple[set[str], list[str]]:
    """Parse top-level object property keys from `const <const_name> ... = { ... };`."""
    cleaned = _strip_ts_comments(source)
    m = re.search(rf"\b{re.escape(const_name)}\b[^=]*=\s*\{{", cleaned)
    if not m:
        return set(), [f"{filename}: could not locate `{const_name}` object literal"]

    pos = m.end()
    depth = 1
    body_start = pos
    n = len(cleaned)
    while pos < n and depth > 0:
        ch = cleaned[pos]
        if ch in ('"', "'"):
            quote = ch
            pos += 1
            while pos < n:
                if cleaned[pos] == "\\":
                    pos += 2
                    continue
                if cleaned[pos] == quote:
                    pos += 1
                    break
                pos += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                break
        pos += 1

    if depth != 0:
        return set(), [f"{filename}: unterminated `{const_name}` object literal"]

    body = cleaned[body_start:pos]
    keys: set[str] = set()
    errors: list[str] = []
    for item in re.finditer(r'(?:["\']([A-Za-z0-9_-]+)["\']|\b([A-Za-z_][A-Za-z0-9_]*))\s*:', body):
        key = item.group(1) or item.group(2)
        if key in keys:
            errors.append(f"{filename}: duplicate key '{key}' in {const_name}")
        keys.add(key)
    return keys, errors


def compare_search_contract(
    rust_tables: set[str],
    rust_fields: set[str],
    route_tables: set[str],
    label_tables: set[str],
    label_fields: set[str],
) -> list[str]:
    """Verify every Rust searchable table/field has a UI screen route and localized label."""
    issues: list[str] = []
    missing_routes = sorted(rust_tables - route_tables)
    if missing_routes:
        issues.append(
            f"missing in SEARCH_TABLE_TO_SCREEN ({len(missing_routes)}): {', '.join(missing_routes)}"
        )
    missing_table_labels = sorted(rust_tables - label_tables)
    if missing_table_labels:
        issues.append(
            f"missing in SEARCH_TABLE_LABEL_MAP ({len(missing_table_labels)}): {', '.join(missing_table_labels)}"
        )
    missing_field_labels = sorted(rust_fields - label_fields)
    if missing_field_labels:
        issues.append(
            f"missing in FIELD_LABEL_MAP ({len(missing_field_labels)}): {', '.join(missing_field_labels)}"
        )
    return issues


def collect_rust_ipc_error_codes_from_text(source: str) -> set[str]:
    """Collect static `IpcError`/`RemoteIpcError` code literals from production Rust code."""
    cleaned = _strip_ts_comments(source)
    prod = cleaned.split("#[cfg(test)]", 1)[0]
    return {
        m.group(1)
        for m in re.finditer(
            r'(?:IpcError|RemoteIpcError)::(?:new|with_details)\(\s*"([a-z0-9_]+)"',
            prod,
        )
    }


def collect_rust_ipc_error_codes(dirs: tuple[Path, ...] | list[Path]) -> set[str]:
    """Collect static IPC error code literals across Rust production source directories."""
    codes: set[str] = set()
    for root in dirs:
        if not root.exists():
            continue
        for rs_file in sorted(root.rglob("*.rs")):
            codes.update(collect_rust_ipc_error_codes_from_text(rs_file.read_text(encoding="utf-8")))
    return codes


def check_text_hygiene(path: Path) -> list[str]:
    """Report U+2014 em-dashes and the spaced CaiShen brand in a UTF-8 text file."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeError) as exc:
        return [f"{path}: {exc}"]
    issues = []
    spaced_brand = " ".join(["Cai", "Shen"])
    for line_no, line in enumerate(lines, start=1):
        if "\u2014" in line:
            issues.append(f"{path}:{line_no}: contains forbidden em-dash (U+2014)")
        if spaced_brand in line:
            issues.append(f"{path}:{line_no}: use the unspaced brand CaiShen")
    return issues


_CARGO_VERSION_FIELD = "Cargo.toml [workspace.package].version"


def extract_release_versions(repo_root: Path) -> tuple[dict[str, str], list[str]]:
    """Read release-version fields that must match `Cargo.toml`.

    Returns `(versions, issues)`. `versions` maps `file field` labels to the
    strings found. `issues` lists fields that could not be read.
    """
    versions: dict[str, str] = {}
    issues: list[str] = []

    def record(file: str, field: str, value: object, problem: str = "<missing>") -> None:
        label = f"{file} {field}"
        if isinstance(value, str) and value:
            versions[label] = value
        else:
            expected = versions.get(_CARGO_VERSION_FIELD, "X.Y.Z")
            if field == "AboutPages about-version":
                expected = f"v{expected}"
            found = problem if value is None else repr(value)
            issues.append(f"{label}: expected {expected}, found {found}")

    def text_fields(file: str, fields: dict[str, str]) -> None:
        try:
            source = (repo_root / file).read_text(encoding="utf-8")
            if file.endswith((".ts", ".tsx")):
                source = _strip_ts_comments(source)
        except (OSError, UnicodeError) as exc:
            for field in fields:
                record(file, field, None, str(exc))
            return
        for field, pattern in fields.items():
            match = re.search(pattern, source, re.MULTILINE)
            record(file, field, match.group(1) if match else None)

    text_fields("Cargo.toml", {
        "[workspace.package].version": r"""^[ \t]*\[workspace\.package\][^\n]*\n(?:(?![ \t]*\[).*\n)*?^[ \t]*version[ \t]*=[ \t]*["']([^"']+)["']""",
    })
    for file in ("apps/desktop/tauri.conf.json", "apps/mobile/tauri.conf.json",
                 "ui/package.json", "ui/package-lock.json"):
        problem = "<missing>"
        try:
            data = json.loads((repo_root / file).read_text(encoding="utf-8"))
        except (OSError, UnicodeError, ValueError) as exc:
            data = None
            problem = str(exc)
        record(file, "version", data.get("version") if isinstance(data, dict) else None, problem)
        if file == "ui/package-lock.json":
            packages = data.get("packages") if isinstance(data, dict) else None
            root = packages.get("") if isinstance(packages, dict) else None
            record(file, 'packages[""]["version"]',
                   root.get("version") if isinstance(root, dict) else None, problem)

    version_prop = r"""[^{}]*?\bversion\s*:\s*["']([^"']+)["']"""
    for component, name in (("AboutModal", "FALLBACK_ABOUT"), ("AboutPages", "FALLBACK_ABOUT_INFO")):
        text_fields(f"ui/src/components/{component}.tsx", {
            f"{name}.version": rf"\bconst\s+{name}\b[^=;]*=\s*\{{" + version_prop,
        })
    text_fields("ui/src/test/mockTransport.ts", {
        "get_about_info.version": r"""\bcase\s+["']get_about_info["']\s*:\s*\{?\s*return\s*\{""" + version_prop,
    })
    assertion = r"""\s*getByTestId\(\s*["']about-version["']\s*\)\s*\)\s*\.toHaveTextContent\(\s*"""
    def about_assertion(scope: str, prefix: str) -> str:
        # Scoped assertions identify the field even when its displayed prefix is wrong.
        scoped = rf"within\(\s*{scope}\s*\)\s*\."
        unscoped = r"(?:screen\.)?"
        literal = r"""["']([^"']+)["']"""
        return rf"(?:{scoped}{assertion}|(?<![.\w]){unscoped}{assertion}(?=[\"']{prefix}\d)){literal}"

    modal = about_assertion("modal", "")
    page = about_assertion("aboutPage", "v")
    text_fields("ui/src/test/qolAboutHighlightsAndShortcuts.test.tsx", {
        "AboutModal about-version": modal,
        "AboutPages about-version": page,
    })
    text_fields("ui/src/test/revampFeatures.test.tsx", {"AboutPages about-version": page})
    text_fields("README.md", {"CaiShen release": r"\bCaiShen v([\w.+-]+)"})
    text_fields("packaging/arch/PKGBUILD", {"pkgver": r"^pkgver=([^\s#]+)"})

    file = "packaging/org.visorcraft.caishen.metainfo.xml"
    field = "releases/release[1]@version"
    try:
        release = ET.parse(repo_root / file).find(".//releases/release")
        record(file, field, release.get("version") if release is not None else None)
    except (OSError, ET.ParseError, LookupError, ValueError) as exc:
        record(file, field, None, str(exc))
    return versions, issues


def check_release_version_lockstep(repo_root: Path) -> tuple[str | None, list[str]]:
    """Return the workspace package version and every field that disagrees with it.

    About-page assertions are compared with a leading `v`. The expected version
    is `Cargo.toml` `[workspace.package].version` in `X.Y.Z` form.
    """
    versions, issues = extract_release_versions(repo_root)
    expected = versions.get(_CARGO_VERSION_FIELD)
    if expected is not None:
        if not re.fullmatch(r"\d+\.\d+\.\d+", expected):
            issues.append(f"{_CARGO_VERSION_FIELD}: expected X.Y.Z, found {expected}")
        for field, found in versions.items():
            field_expected = f"v{expected}" if field.endswith(" AboutPages about-version") else expected
            if found != field_expected:
                issues.append(f"{field}: expected {field_expected}, found {found}")
    return expected, issues


def check_locales_dir(
    locales_root: Path,
    *,
    keys_ts_path: Path | None = None,
    ipc_types_path: Path | None = None,
    ipc_client_path: Path | None = None,
    desktop_lib_rs_path: Path | None = None,
    mobile_lib_rs_path: Path | None = None,
    search_rs_path: Path | None = None,
    app_defaults_ts_path: Path | None = None,
    field_labels_ts_path: Path | None = None,
    rust_ipc_error_dirs: tuple[Path, ...] | list[Path] | None = None,
    version_check_root: Path | None = None,
    hygiene_doc_paths: tuple[Path, ...] | list[Path] | None = None,
    ui_src_root: Path | None = None,
    report_unused: bool = False,
    fail_on_unused: bool = False,
) -> int:
    """Run catalog, keys, IPC, search, version, and hygiene checks.

    Returns 0 when every requested check passes, and 1 when any check fails.
    A missing optional path argument skips that check.
    """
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
    canonical_refs = check_dangling_references(canonical_msgs)
    if canonical_refs:
        ok = False
        print(f"ERROR: locale '{CANONICAL_LOCALE}' dangling references:", file=sys.stderr)
        for issue in canonical_refs:
            print(f"  {issue}", file=sys.stderr)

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

        ref_issues = check_dangling_references(msgs)
        if ref_issues:
            ok = False
            print(f"ERROR: locale '{tag}' dangling references:", file=sys.stderr)
            for issue in ref_issues:
                print(f"  {issue}", file=sys.stderr)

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

    if keys_ts_path is not None:
        if not keys_ts_path.exists():
            ok = False
            print(f"ERROR: TypeScript keys file not found: {keys_ts_path}", file=sys.stderr)
        else:
            ts_hygiene = check_catalog_hygiene(keys_ts_path)
            if ts_hygiene:
                ok = False
                print(f"ERROR: {keys_ts_path} hygiene issues:", file=sys.stderr)
                for issue in ts_hygiene:
                    print(f"  {issue}", file=sys.stderr)
            ts_key_types, ts_errs = parse_ts_message_keys_with_types(keys_ts_path)
            if ts_errs:
                ok = False
                print(f"ERROR: failed to parse {keys_ts_path}:", file=sys.stderr)
                for err in ts_errs:
                    print(f"  {err}", file=sys.stderr)
            else:
                ts_keys = {k: set(v.keys()) for k, v in ts_key_types.items()}
                missing_ts, extra_ts, var_mm = compare_with_ts_keys(canonical_msgs, ts_keys)
                plural_type_mm = check_ts_plural_var_types(canonical_msgs, ts_key_types)
                if missing_ts or extra_ts or var_mm or plural_type_mm:
                    ok = False
                    print(
                        f"ERROR: {keys_ts_path} is out of sync with '{CANONICAL_LOCALE}':",
                        file=sys.stderr,
                    )
                    if missing_ts:
                        print(
                            f"  missing in keys.ts ({len(missing_ts)}): {', '.join(missing_ts)}",
                            file=sys.stderr,
                        )
                    if extra_ts:
                        print(
                            f"  extra in keys.ts ({len(extra_ts)}): {', '.join(extra_ts)}",
                            file=sys.stderr,
                        )
                    if var_mm:
                        print(
                            f"  variable mismatches ({len(var_mm)}):",
                            file=sys.stderr,
                        )
                        for mm in var_mm:
                            print(f"    {mm}", file=sys.stderr)
                    if plural_type_mm:
                        print(
                            f"  plural variable type mismatches ({len(plural_type_mm)}):",
                            file=sys.stderr,
                        )
                        for mm in plural_type_mm:
                            print(f"    {mm}", file=sys.stderr)
                else:
                    print(
                        f"TypeScript keys '{keys_ts_path.name}': OK ({len(ts_keys)} keys, 100% key, $variable, and plural-type parity with '{CANONICAL_LOCALE}')."
                    )

    error_code_source = ipc_types_path
    if error_code_source is None and ipc_client_path is not None:
        sibling_types = ipc_client_path.with_name("types.ts")
        if sibling_types.exists():
            error_code_source = sibling_types
        else:
            error_code_source = ipc_client_path

    if error_code_source is not None:
        if not error_code_source.exists():
            ok = False
            print(f"ERROR: IPC types/client file not found: {error_code_source}", file=sys.stderr)
        else:
            known_codes, ipc_errs = parse_ipc_known_error_codes_text(
                error_code_source.read_text(encoding="utf-8"), str(error_code_source)
            )
            if ipc_errs:
                ok = False
                print(f"ERROR: failed to parse {error_code_source}:", file=sys.stderr)
                for err in ipc_errs:
                    print(f"  {err}", file=sys.stderr)
            else:
                missing_ipc, extra_ipc = compare_ipc_error_codes(canonical_msgs, known_codes)
                if missing_ipc or extra_ipc:
                    ok = False
                    print(
                        f"ERROR: {error_code_source} IPC error codes out of sync with 'error-*' in '{CANONICAL_LOCALE}':",
                        file=sys.stderr,
                    )
                    if missing_ipc:
                        print(
                            f"  missing in TypeScript ({len(missing_ipc)}): {', '.join(missing_ipc)}",
                            file=sys.stderr,
                        )
                    if extra_ipc:
                        print(
                            f"  missing error-* Fluent key ({len(extra_ipc)}): {', '.join(extra_ipc)}",
                            file=sys.stderr,
                        )
                else:
                    print(
                        f"IPC error codes '{error_code_source.name}': OK ({len(known_codes)} codes, 100% parity with error-* in '{CANONICAL_LOCALE}')."
                    )

    if ipc_client_path is not None:
        if not ipc_client_path.exists():
            ok = False
            print(f"ERROR: IPC client file not found: {ipc_client_path}", file=sys.stderr)
        else:
            rust_targets: list[tuple[str, Path]] = []
            if desktop_lib_rs_path is not None:
                rust_targets.append(("desktop", desktop_lib_rs_path))
            if mobile_lib_rs_path is not None:
                rust_targets.append(("mobile", mobile_lib_rs_path))

            if rust_targets:
                ts_cmds, ts_cmd_errs = parse_ts_ipc_command_names_text(
                    ipc_client_path.read_text(encoding="utf-8"), str(ipc_client_path)
                )
                if ts_cmd_errs:
                    ok = False
                    for err in ts_cmd_errs:
                        print(f"ERROR: {err}", file=sys.stderr)
                else:
                    for target_name, rs_path in rust_targets:
                        if not rs_path.exists():
                            ok = False
                            print(
                                f"ERROR: {target_name} lib.rs not found: {rs_path}",
                                file=sys.stderr,
                            )
                            continue
                        rust_cmds, rust_cmd_errs = parse_rust_tauri_handlers_text(
                            rs_path.read_text(encoding="utf-8"), str(rs_path)
                        )
                        if rust_cmd_errs:
                            ok = False
                            for err in rust_cmd_errs:
                                print(f"ERROR: {err}", file=sys.stderr)
                            continue
                        missing_rust, missing_ts_cmd = compare_ipc_commands(ts_cmds, rust_cmds)
                        if missing_rust or missing_ts_cmd:
                            ok = False
                            print(
                                f"ERROR: IPC command mismatch between {ipc_client_path.name} and {target_name} ({rs_path}):",
                                file=sys.stderr,
                            )
                            if missing_rust:
                                print(
                                    f"  missing in {target_name} Rust handler ({len(missing_rust)}): {', '.join(missing_rust)}",
                                    file=sys.stderr,
                                )
                            if missing_ts_cmd:
                                print(
                                    f"  missing in IpcCommandName ({len(missing_ts_cmd)}): {', '.join(missing_ts_cmd)}",
                                    file=sys.stderr,
                                )
                        else:
                            print(
                                f"IPC commands '{ipc_client_path.name}' <-> {target_name} '{rs_path.name}': OK ({len(ts_cmds)} commands, 100% parity)."
                            )

    if rust_ipc_error_dirs and error_code_source is not None and error_code_source.exists():
        known_codes_for_rust, known_parse_errs = parse_ipc_known_error_codes_text(
            error_code_source.read_text(encoding="utf-8"), str(error_code_source)
        )
        if not known_parse_errs:
            rust_err_codes = collect_rust_ipc_error_codes(rust_ipc_error_dirs)
            unlocalized_rust_codes = sorted(rust_err_codes - known_codes_for_rust)
            if unlocalized_rust_codes:
                ok = False
                print(
                    f"ERROR: Rust production IPC error codes missing from {error_code_source.name} & Fluent catalogs ({len(unlocalized_rust_codes)}): {', '.join(unlocalized_rust_codes)}",
                    file=sys.stderr,
                )
            else:
                print(
                    f"Rust IPC error coverage: OK ({len(rust_err_codes)} production codes covered by '{error_code_source.name}' and Fluent error-*)."
                )

    if (
        search_rs_path is not None
        and app_defaults_ts_path is not None
        and field_labels_ts_path is not None
    ):
        missing_paths = [
            p
            for p in (search_rs_path, app_defaults_ts_path, field_labels_ts_path)
            if not p.exists()
        ]
        if missing_paths:
            ok = False
            for p in missing_paths:
                print(f"ERROR: search contract file not found: {p}", file=sys.stderr)
        else:
            r_tables, r_fields, r_errs = parse_rust_search_contract_text(
                search_rs_path.read_text(encoding="utf-8"), str(search_rs_path)
            )
            route_tables, route_errs = parse_ts_object_keys_text(
                app_defaults_ts_path.read_text(encoding="utf-8"),
                "SEARCH_TABLE_TO_SCREEN",
                str(app_defaults_ts_path),
            )
            label_tables, tbl_errs = parse_ts_object_keys_text(
                field_labels_ts_path.read_text(encoding="utf-8"),
                "SEARCH_TABLE_LABEL_MAP",
                str(field_labels_ts_path),
            )
            label_fields, fld_errs = parse_ts_object_keys_text(
                field_labels_ts_path.read_text(encoding="utf-8"),
                "FIELD_LABEL_MAP",
                str(field_labels_ts_path),
            )
            all_search_parse_errs = [*r_errs, *route_errs, *tbl_errs, *fld_errs]
            if all_search_parse_errs:
                ok = False
                for err in all_search_parse_errs:
                    print(f"ERROR: {err}", file=sys.stderr)
            else:
                search_issues = compare_search_contract(
                    r_tables, r_fields, route_tables, label_tables, label_fields
                )
                if search_issues:
                    ok = False
                    print("ERROR: Rust search.rs <-> UI routing/label mismatch:", file=sys.stderr)
                    for issue in search_issues:
                        print(f"  {issue}", file=sys.stderr)
                else:
                    print(
                        f"Search contract '{search_rs_path.name}' <-> UI routes & labels: OK ({len(r_tables)} tables, {len(r_fields)} fields, 100% covered)."
                    )

    if version_check_root is not None:
        version, issues = check_release_version_lockstep(version_check_root)
        if issues:
            ok = False
            for issue in issues:
                print(f"ERROR: {issue}", file=sys.stderr)
        else:
            print(f"Release version lockstep: OK ({version}).")

    if hygiene_doc_paths is not None:
        issues = [issue for path in hygiene_doc_paths for issue in check_text_hygiene(path)]
        if issues:
            ok = False
            for issue in issues:
                print(f"ERROR: {issue}", file=sys.stderr)
        else:
            print(f"Document and packaging hygiene: OK ({len(hygiene_doc_paths)} files).")

    if (report_unused or fail_on_unused) and ui_src_root is not None:
        unused = find_unused_keys(canonical_msgs, ui_src_root)
        if unused:
            stream = sys.stderr if fail_on_unused else sys.stdout
            label = "ERROR" if fail_on_unused else "INFO"
            print(
                f"{label}: {len(unused)} unreferenced static Fluent key(s) in {ui_src_root}: {', '.join(unused)}",
                file=stream,
            )
            if fail_on_unused:
                ok = False
        else:
            print(f"Unused key audit ({ui_src_root}): 0 unreferenced static keys.")

    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--locales-dir",
        type=Path,
        default=None,
        help="Path to locales directory (default: repo locales/)",
    )
    parser.add_argument(
        "--keys-ts",
        type=Path,
        default=None,
        help="Path to TypeScript keys.ts (default: ui/src/i18n/keys.ts when using default locales dir)",
    )
    parser.add_argument(
        "--ipc-types-ts",
        type=Path,
        default=None,
        help="Path to TypeScript types.ts for KNOWN_IPC_ERROR_CODE_LIST parity",
    )
    parser.add_argument(
        "--ipc-client-ts",
        type=Path,
        default=None,
        help="Path to TypeScript client.ts for IpcCommandName parity",
    )
    parser.add_argument(
        "--desktop-lib-rs",
        type=Path,
        default=None,
        help="Path to apps/desktop/src/lib.rs for desktop Tauri handler <-> IpcCommandName parity",
    )
    parser.add_argument(
        "--mobile-lib-rs",
        type=Path,
        default=None,
        help="Path to apps/mobile/src/lib.rs for mobile Tauri handler <-> IpcCommandName parity",
    )
    parser.add_argument(
        "--skip-ts-keys",
        action="store_true",
        help="Skip verifying ui/src/i18n/keys.ts, IPC error codes, and desktop/mobile IPC command parity",
    )
    parser.add_argument(
        "--ui-src-dir",
        type=Path,
        default=DEFAULT_UI_SRC_ROOT,
        help="Path to ui/src directory for --report-unused / --fail-on-unused",
    )
    parser.add_argument(
        "--report-unused",
        action="store_true",
        help="List static Fluent keys not literally referenced in non-test ui/src/",
    )
    parser.add_argument(
        "--fail-on-unused",
        action="store_true",
        help="Exit 1 if any static Fluent keys are unreferenced in non-test ui/src/",
    )
    parser.add_argument(
        "--skip-workspace-checks", action="store_true",
        help="Skip release version and document/packaging hygiene checks",
    )
    args = parser.parse_args(argv)
    check_workspace = args.locales_dir is None and not args.skip_workspace_checks

    locales_dir = args.locales_dir if args.locales_dir is not None else LOCALES_ROOT
    if args.skip_ts_keys:
        keys_ts_path = None
        ipc_types_path = None
        ipc_client_path = None
        desktop_lib_rs_path = None
        mobile_lib_rs_path = None
        search_rs_path = None
        app_defaults_ts_path = None
        field_labels_ts_path = None
        rust_ipc_error_dirs: tuple[Path, ...] | None = None
    else:
        if args.keys_ts is not None:
            keys_ts_path = args.keys_ts
        elif args.locales_dir is None:
            keys_ts_path = DEFAULT_KEYS_TS_PATH
        else:
            keys_ts_path = None

        if args.ipc_types_ts is not None:
            ipc_types_path = args.ipc_types_ts
        elif args.locales_dir is None:
            ipc_types_path = DEFAULT_IPC_TYPES_PATH
        else:
            ipc_types_path = None

        if args.ipc_client_ts is not None:
            ipc_client_path = args.ipc_client_ts
        elif args.locales_dir is None:
            ipc_client_path = DEFAULT_IPC_CLIENT_PATH
        else:
            ipc_client_path = None

        if args.desktop_lib_rs is not None:
            desktop_lib_rs_path = args.desktop_lib_rs
        elif args.locales_dir is None:
            desktop_lib_rs_path = DEFAULT_DESKTOP_LIB_RS_PATH
        else:
            desktop_lib_rs_path = None

        if args.mobile_lib_rs is not None:
            mobile_lib_rs_path = args.mobile_lib_rs
        elif args.locales_dir is None:
            mobile_lib_rs_path = DEFAULT_MOBILE_LIB_RS_PATH
        else:
            mobile_lib_rs_path = None

        if args.locales_dir is None:
            search_rs_path = DEFAULT_SEARCH_RS_PATH
            app_defaults_ts_path = DEFAULT_APP_DEFAULTS_TS_PATH
            field_labels_ts_path = DEFAULT_FIELD_LABELS_TS_PATH
            rust_ipc_error_dirs = DEFAULT_RUST_IPC_ERROR_DIRS
        else:
            search_rs_path = None
            app_defaults_ts_path = None
            field_labels_ts_path = None
            rust_ipc_error_dirs = None

    return check_locales_dir(
        locales_dir,
        keys_ts_path=keys_ts_path,
        ipc_types_path=ipc_types_path,
        ipc_client_path=ipc_client_path,
        desktop_lib_rs_path=desktop_lib_rs_path,
        mobile_lib_rs_path=mobile_lib_rs_path,
        search_rs_path=search_rs_path,
        app_defaults_ts_path=app_defaults_ts_path,
        field_labels_ts_path=field_labels_ts_path,
        rust_ipc_error_dirs=rust_ipc_error_dirs,
        version_check_root=REPO_ROOT if check_workspace else None,
        hygiene_doc_paths=DEFAULT_HYGIENE_DOC_PATHS if check_workspace else None,
        ui_src_root=args.ui_src_dir,
        report_unused=args.report_unused,
        fail_on_unused=args.fail_on_unused,
    )


if __name__ == "__main__":
    sys.exit(main())
