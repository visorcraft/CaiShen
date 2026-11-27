#!/usr/bin/env python3
"""Unit tests for scripts/check_locale_sync.py."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import check_locale_sync as cls


class CheckLocaleSyncTests(unittest.TestCase):
    def test_parses_fluent_messages_terms_attributes_and_selects(self) -> None:
        ftl = """
# Comment
-brand = CaiShen
greeting = Hello { $name }!
    .aria = Greeting for { $role }
items = { $count ->
    [one] { $count } item
   *[other] { $count } items
}
"""
        entries, errs = cls.parse_ftl_text(ftl)
        self.assertEqual(errs, [])
        self.assertIn("-brand", entries)
        self.assertTrue(entries["-brand"].is_term)
        self.assertEqual(entries["greeting"].value_vars, {"name"})
        self.assertEqual(entries["greeting"].attr_vars, {"aria": {"role"}})
        self.assertEqual(entries["items"].value_vars, {"count"})

    def test_rejects_duplicate_ids_and_malformed_fluent(self) -> None:
        bad_ftl = """
dup = One
dup = Two
broken = Hello { ??? }
no-default = { $count ->
    [one] One
}
"""
        _, errs = cls.parse_ftl_text(bad_ftl)
        joined = "\n".join(errs)
        self.assertIn("duplicate entry ID 'dup'", joined)
        self.assertIn("invalid expression token", joined)
        self.assertIn("missing a default '*'", joined)

    def test_parses_ts_keys_single_line_and_multiline_and_detects_duplicates(self) -> None:
        ts_src = """
// Leading comment with "ignored-key": undefined;
export interface MessageVariableMap {
  "simple-key": undefined;
  "single-line": { a: string; b: number };
  "multi-line": {
    first: string;
    second: number;
  };
  "simple-key": undefined;
}
"""
        keys, errs = cls.parse_ts_message_keys_text(ts_src)
        self.assertEqual(len(errs), 1)
        self.assertIn("duplicate message key 'simple-key'", errs[0])
        self.assertEqual(keys["simple-key"], set())
        self.assertEqual(keys["single-line"], {"a", "b"})
        self.assertEqual(keys["multi-line"], {"first", "second"})

    def test_compare_with_ts_keys_detects_missing_extra_and_var_drift(self) -> None:
        en_entries, errs = cls.parse_ftl_text(
            """
-term-only = CaiShen
k-match = Value { $x } and { $y }
k-missing-in-ts = Only in FTL
k-var-drift = Expects { $expected }
"""
        )
        self.assertEqual(errs, [])
        ts_keys, ts_errs = cls.parse_ts_message_keys_text(
            """
export interface MessageVariableMap {
  "k-match": { x: string; y: number };
  "k-extra-in-ts": undefined;
  "k-var-drift": { wrong: string };
}
"""
        )
        self.assertEqual(ts_errs, [])

        missing, extra, mismatches = cls.compare_with_ts_keys(en_entries, ts_keys)
        self.assertEqual(missing, ["k-missing-in-ts"])
        self.assertEqual(extra, ["k-extra-in-ts"])
        self.assertEqual(len(mismatches), 1)
        self.assertIn("k-var-drift", mismatches[0])
        self.assertIn("missing in keys.ts: expected", mismatches[0])
        self.assertIn("extra in keys.ts: wrong", mismatches[0])

    def test_hygiene_detects_em_dash_spaced_brand_bom_trailing_and_control_chars(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "caishen.ftl"
            spaced = " ".join(["Cai", "Shen"])
            p.write_text(
                f"\ufeffa = Hello \u2014 world\nb = {spaced}\nc = Trailing \nd = Bad\u200bchar\n",
                encoding="utf-8",
            )
            issues = cls.check_catalog_hygiene(p)
            joined = "\n".join(issues)
            self.assertIn("U+FEFF", joined)
            self.assertIn("U+2014", joined)
            self.assertIn("CaiShen", joined)
            self.assertIn("trailing whitespace", joined)
            self.assertIn("U+200B", joined)

    def test_detects_dangling_message_and_term_references(self) -> None:
        entries, errs = cls.parse_ftl_text(
            """
-brand = CaiShen
valid = Welcome to { -brand }
bad-msg = See { nonexistent-msg }
bad-term = Using { -missing-term }
bad-attr = Label { valid.missing-attr }
"""
        )
        self.assertEqual(errs, [])
        issues = cls.check_dangling_references(entries)
        joined = "\n".join(issues)
        self.assertIn("bad-msg: references missing entry 'nonexistent-msg'", joined)
        self.assertIn("bad-term: references missing entry '-missing-term'", joined)
        self.assertIn("bad-attr: references missing attribute '.missing-attr' on 'valid'", joined)

    def test_compares_non_plural_select_variants_while_allowing_locale_plurals(self) -> None:
        en_entries, _ = cls.parse_ftl_text(
            """
items = { $count ->
    [one] 1 item
   *[other] { $count } items
}
mode = { $side ->
    [client] Client
   *[server] Server
}
"""
        )
        th_ok, _ = cls.parse_ftl_text(
            """
items = { $count ->
   *[other] { $count } รายการ
}
mode = { $side ->
    [client] ไคลเอนต์
   *[server] เซิร์ฟเวอร์
}
"""
        )
        _, _, mm_ok = cls.compare_catalogs(en_entries, th_ok)
        self.assertEqual(mm_ok, [])

        th_bad, _ = cls.parse_ftl_text(
            """
items = { $count ->
   *[other] { $count } รายการ
}
mode = { $side ->
    [wrong] ไคลเอนต์
   *[server] เซิร์ฟเวอร์
}
"""
        )
        _, _, mm_bad = cls.compare_catalogs(en_entries, th_bad)
        self.assertEqual(len(mm_bad), 1)
        self.assertIn("mode [select variants]", mm_bad[0])

    def test_ipc_error_code_parity_parser_and_comparison(self) -> None:
        en_entries, _ = cls.parse_ftl_text(
            """
error-locked = Locked
error-book-busy = Busy
error-unknown = Unknown { $code }
"""
        )
        codes, errs = cls.parse_ipc_known_error_codes_text(
            'export const KNOWN_IPC_ERROR_CODE_LIST = ["locked", "extra_code"] as const;'
        )
        self.assertEqual(errs, [])
        missing, extra = cls.compare_ipc_error_codes(en_entries, codes)
        self.assertEqual(missing, ["book_busy"])
        self.assertEqual(extra, ["extra_code"])

        # Legacy Set syntax remains supported too.
        legacy_codes, legacy_errs = cls.parse_ipc_known_error_codes_text(
            'export const KNOWN_IPC_ERROR_CODES = new Set<KnownIpcErrorCode>(["locked"]);'
        )
        self.assertEqual(legacy_errs, [])
        self.assertEqual(legacy_codes, {"locked"})

    def test_plural_selector_variable_must_be_typed_number_in_keys_ts(self) -> None:
        en_entries, errs = cls.parse_ftl_text(
            """
items = { $count ->
    [one] { $count } item
   *[other] { $count } items
}
mode = { $side ->
    [client] Client
   *[server] Server
}
"""
        )
        self.assertEqual(errs, [])
        self.assertEqual(en_entries["items"].plural_vars, {"count"})
        self.assertEqual(en_entries["mode"].plural_vars, set())

        ok_types, ok_errs = cls.parse_ts_message_keys_with_types_text(
            """
export interface MessageVariableMap {
  "items": { count: number };
  "mode": { side: string };
}
"""
        )
        self.assertEqual(ok_errs, [])
        self.assertEqual(cls.check_ts_plural_var_types(en_entries, ok_types), [])

        bad_types, bad_errs = cls.parse_ts_message_keys_with_types_text(
            """
export interface MessageVariableMap {
  "items": { count: string };
  "mode": { side: string };
}
"""
        )
        self.assertEqual(bad_errs, [])
        mismatches = cls.check_ts_plural_var_types(en_entries, bad_types)
        self.assertEqual(len(mismatches), 1)
        self.assertIn("items ($count", mismatches[0])
        self.assertIn("got 'string'", mismatches[0])

    def test_find_unused_keys_respects_dynamic_prefixes_and_ignores_tests(self) -> None:
        en_entries, _ = cls.parse_ftl_text(
            """
used-key = Used
unused-key = Unused
error-locked = Locked
settings-language-en = English
"""
        )
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp)
            (src / "App.tsx").write_text('const x = t("used-key");\n', encoding="utf-8")
            (src / "test").mkdir()
            (src / "test" / "a.test.tsx").write_text(
                'const y = "unused-key";\n', encoding="utf-8"
            )
            unused = cls.find_unused_keys(en_entries, src)
            self.assertEqual(unused, ["unused-key"])

    def test_ipc_command_contract_parser_and_drift_detection(self) -> None:
        ts_src = '''
export type IpcCommandName =
  | "book_status"
  | "lock_book"
  | "only_in_ts";
'''
        rust_src = '''
fn build() {
    .invoke_handler(tauri::generate_handler![
        commands::book_status,
        commands::lock_book,
        commands_extra::only_in_rust,
    ])
}
'''
        ts_cmds, ts_errs = cls.parse_ts_ipc_command_names_text(ts_src)
        rust_cmds, rust_errs = cls.parse_rust_tauri_handlers_text(rust_src)
        self.assertEqual(ts_errs, [])
        self.assertEqual(rust_errs, [])
        missing_rust, missing_ts = cls.compare_ipc_commands(ts_cmds, rust_cmds)
        self.assertEqual(missing_rust, ["only_in_ts"])
        self.assertEqual(missing_ts, ["only_in_rust"])

        # Duplicate detection in both TS and Rust
        _, dup_ts_errs = cls.parse_ts_ipc_command_names_text(
            'export type IpcCommandName = "a" | "a";'
        )
        _, dup_rs_errs = cls.parse_rust_tauri_handlers_text(
            "tauri::generate_handler![commands::a, commands::a]"
        )
        self.assertEqual(len(dup_ts_errs), 1)
        self.assertEqual(len(dup_rs_errs), 1)

    def test_check_locales_dir_catches_mobile_handler_drift(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for loc in ("en", "th"):
                d = root / "locales" / loc
                d.mkdir(parents=True)
                (d / "caishen.ftl").write_text("error-locked = Locked\n", encoding="utf-8")
            keys_ts = root / "keys.ts"
            keys_ts.write_text(
                'export interface MessageVariableMap {\n  "error-locked": undefined;\n}\n',
                encoding="utf-8",
            )
            types_ts = root / "types.ts"
            types_ts.write_text(
                'export const KNOWN_IPC_ERROR_CODE_LIST = ["locked"] as const;\n',
                encoding="utf-8",
            )
            client_ts = root / "client.ts"
            client_ts.write_text(
                'export type IpcCommandName = "book_status" | "lock_book";\n',
                encoding="utf-8",
            )
            desktop_rs = root / "desktop.rs"
            desktop_rs.write_text(
                "tauri::generate_handler![commands::book_status, commands::lock_book]\n",
                encoding="utf-8",
            )
            mobile_rs = root / "mobile.rs"
            mobile_rs.write_text(
                "tauri::generate_handler![book_status]\n",
                encoding="utf-8",
            )

            rc = cls.check_locales_dir(
                root / "locales",
                keys_ts_path=keys_ts,
                ipc_types_path=types_ts,
                ipc_client_path=client_ts,
                desktop_lib_rs_path=desktop_rs,
                mobile_lib_rs_path=mobile_rs,
            )
            self.assertEqual(rc, 1)

    def test_search_contract_parser_and_drift_detection(self) -> None:
        search_rs = '''
fn search() {
    scanner.scan_table(rows, "account", "name", &["name", "notes"]);
    let optional_tables = &[
        ("vehicle", "nickname", &["nickname", "plate"]),
    ];
}
'''
        r_tables, r_fields, r_errs = cls.parse_rust_search_contract_text(search_rs)
        self.assertEqual(r_errs, [])
        self.assertEqual(r_tables, {"account", "vehicle"})
        self.assertEqual(r_fields, {"name", "notes", "nickname", "plate"})

        routes, route_errs = cls.parse_ts_object_keys_text(
            'export const SEARCH_TABLE_TO_SCREEN = { account: "register" };',
            "SEARCH_TABLE_TO_SCREEN",
        )
        self.assertEqual(route_errs, [])
        issues = cls.compare_search_contract(
            r_tables,
            r_fields,
            routes,
            {"account"},
            {"name", "notes", "nickname"},
        )
        joined = "\n".join(issues)
        self.assertIn("SEARCH_TABLE_TO_SCREEN (1): vehicle", joined)
        self.assertIn("SEARCH_TABLE_LABEL_MAP (1): vehicle", joined)
        self.assertIn("FIELD_LABEL_MAP (1): plate", joined)

    def test_rust_ipc_error_code_coverage_ignores_cfg_test(self) -> None:
        rs_src = '''
fn prod() {
    let _ = IpcError::new("locked");
    let _ = RemoteIpcError::with_details("keychain_unavailable", json!({}));
}
#[cfg(test)]
mod tests {
    fn test_only() {
        let _ = IpcError::new("test_only_fake_code");
    }
}
'''
        codes = cls.collect_rust_ipc_error_codes_from_text(rs_src)
        self.assertEqual(codes, {"locked", "keychain_unavailable"})

    def test_repo_locales_keys_ts_and_ipc_codes_pass_in_sync(self) -> None:
        rc = cls.check_locales_dir(
            cls.LOCALES_ROOT,
            keys_ts_path=cls.DEFAULT_KEYS_TS_PATH,
            ipc_types_path=cls.DEFAULT_IPC_TYPES_PATH,
            ipc_client_path=cls.DEFAULT_IPC_CLIENT_PATH,
            desktop_lib_rs_path=cls.DEFAULT_DESKTOP_LIB_RS_PATH,
            mobile_lib_rs_path=cls.DEFAULT_MOBILE_LIB_RS_PATH,
            search_rs_path=cls.DEFAULT_SEARCH_RS_PATH,
            app_defaults_ts_path=cls.DEFAULT_APP_DEFAULTS_TS_PATH,
            field_labels_ts_path=cls.DEFAULT_FIELD_LABELS_TS_PATH,
            rust_ipc_error_dirs=cls.DEFAULT_RUST_IPC_ERROR_DIRS,
        )
        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()
