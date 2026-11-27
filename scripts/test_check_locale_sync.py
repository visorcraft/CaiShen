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

    def test_hygiene_detects_em_dash_and_spaced_brand(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "caishen.ftl"
            spaced = " ".join(["Cai", "Shen"])
            p.write_text(f"a = Hello \u2014 world\nb = {spaced}\n", encoding="utf-8")
            issues = cls.check_catalog_hygiene(p)
            self.assertEqual(len(issues), 2)
            self.assertIn("U+2014", issues[0])
            self.assertIn("CaiShen", issues[1])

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

    def test_repo_locales_and_keys_ts_pass_in_sync(self) -> None:
        rc = cls.check_locales_dir(
            cls.LOCALES_ROOT,
            keys_ts_path=cls.DEFAULT_KEYS_TS_PATH,
        )
        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()
