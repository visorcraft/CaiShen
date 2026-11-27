use std::path::Path;
use std::time::Instant;

use caishen_core::{
    book_schema, BalanceEdit, Book, Date, NewAccount, NewAttachment, NewBudgetLine, NewPerson,
    RegisterFilter, SaveBalance, SaveOutcome, Uuid,
};
use serde_json::{Map, Value};

const PASS: &str = "qa-verify-perf-passphrase-1234";

fn ref_today() -> Date {
    Date::from_ymd(2026, 4, 25)
}

/// Deterministic civil date sequence spanning ~500 days starting 2024-01-01 (using valid 1..=28 days).
fn ref_date_seq(offset: usize) -> Date {
    let total_months = offset / 28;
    let day = (offset % 28) as u8 + 1;
    let year = 2024 + (total_months / 12) as i32;
    let month = (total_months % 12) as u8 + 1;
    Date::from_ymd(year, month, day)
}

const REF_PEOPLE: usize = 15;
const REF_ACCOUNTS: usize = 200;
const REF_OBS_PER_ACCOUNT: usize = 500; // 200 * 500 = 100,000 balance observations
const REF_SNAPSHOTS: usize = 500;
const REF_BUDGET_LINES: usize = 80;
const REF_ATTACHMENT_COUNT: usize = 50;
const REF_ATTACHMENT_BYTES: usize = 4 * 1024 * 1024; // 50 * 4 MiB = 200 MiB (>= 200 MB)

/// Generates the SPEC.md section 5 reference household book on disk and checkpoints it so
/// all tables (including 200 MB of encrypted attachments) rest in steady-state SSTables.
fn build_reference_book(dir: &Path) -> (i64, i64) {
    let mut book = Book::create(dir, &book_schema(), PASS, PASS, true, "UTC").unwrap();
    book.migrate().unwrap();
    book.set_today_override(Some(ref_today()));

    // 1. 15 people
    let mut person_ids = Vec::with_capacity(REF_PEOPLE);
    for i in 1..=REF_PEOPLE {
        let p = book
            .create_person(NewPerson {
                legal_name: format!("QA Verify Person {i:02}"),
                preferred_name: format!("qa-verify-p{i:02}"),
                kind: if i <= 10 {
                    "adult".to_string()
                } else if i <= 13 {
                    "minor".to_string()
                } else {
                    "entity".to_string()
                },
                color: Some("#2D7FF9".to_string()),
                relationship: None,
            })
            .unwrap();
        person_ids.push(p.id);
    }

    // 2. 200 accounts
    let kinds = [
        "checking",
        "savings",
        "credit_card",
        "brokerage",
        "retirement",
        "loan",
    ];
    let mut account_ids = Vec::with_capacity(REF_ACCOUNTS);
    for i in 1..=REF_ACCOUNTS {
        let kind = kinds[(i - 1) % kinds.len()];
        let owner_id = person_ids[(i - 1) % person_ids.len()];
        let extra = if i % 5 == 0 {
            vec![person_ids[i % person_ids.len()]]
        } else {
            vec![]
        };
        let acc = book
            .create_account(NewAccount {
                name: format!("qa-verify-acct-{i:03}"),
                kind: kind.to_string(),
                subtype: None,
                primary_owner_id: owner_id,
                additional_owner_ids: extra,
                currency: "USD".to_string(),
                bucket: None,
                credit_limit: if kind == "credit_card" {
                    Some(1_000_000)
                } else {
                    None
                },
                annual_fee: if kind == "credit_card" { Some(10_000) } else { None },
                due_day: if kind == "credit_card" { Some(15) } else { None },
                statement_close_day: None,
                login_url: Some("https://bank.example.invalid".to_string()),
                login_username: Some(format!("qa-verify-u{i:03}")),
                notes: Some("qa-verify-perf-account".to_string()),
                secret_note: None,
                last4: Some(format!("{:04}", 1000 + i)),
                business: Some(i > 180),
            })
            .unwrap();
        account_ids.push(acc.id);
    }

    // 3. 100,000 balance observations (500 per account across 200 accounts) in ONE insert_many txn.
    // Explicit IDs >= 1_000_001 avoid 100k per-row sequence fsyncs during fixture generation while
    // leaving low sequence IDs free for live `save_balance` inserts.
    let t3 = Instant::now();
    let mut batch: Vec<Map<String, Value>> = Vec::with_capacity(REF_ACCOUNTS * REF_OBS_PER_ACCOUNT);
    let mut rec_ts: i64 = 1_700_000_000_000_000;
    let mut next_obs_id: i64 = 1_000_000;
    for (acc_idx, &acc_id) in account_ids.iter().enumerate() {
        for obs_idx in 0..REF_OBS_PER_ACCOUNT {
            rec_ts += 1;
            next_obs_id += 1;
            let as_of = ref_date_seq(obs_idx);
            let amount = ((acc_idx as i64 + 1) * 100_000) + ((obs_idx as i64) * 1_000);
            let mut row = Map::new();
            row.insert("id".to_string(), Value::from(next_obs_id));
            row.insert("account_id".to_string(), Value::from(acc_id));
            row.insert("amount".to_string(), Value::from(amount));
            row.insert("as_of".to_string(), Value::from(as_of.to_string()));
            row.insert("recorded_at".to_string(), Value::from(rec_ts));
            row.insert("source".to_string(), Value::from("manual"));
            row.insert("correction_of".to_string(), Value::Null);
            batch.push(row);
        }
    }
    book.run_txn(|tx| {
        tx.insert_many("balance_observation", batch)?;
        Ok(())
    })
    .unwrap();
    eprintln!("[perf:gen] 100,000 observations inserted in {} ms", t3.elapsed().as_millis());

    // 4. 500 net-worth snapshots (historical frozen snapshots + bucket rows).
    let t4 = Instant::now();
    book.run_txn(|tx| {
        let mut snap_rows = Vec::with_capacity(REF_SNAPSHOTS);
        for i in 0..REF_SNAPSHOTS {
            let as_of = ref_date_seq(i);
            let mut s = Map::new();
            s.insert("id".to_string(), Value::from(1_000_001i64 + i as i64));
            s.insert("as_of".to_string(), Value::from(as_of.to_string()));
            s.insert("origin".to_string(), Value::from("imported"));
            s.insert("revised".to_string(), Value::from(false));
            s.insert("include_entities".to_string(), Value::from(true));
            s.insert("unallocated".to_string(), Value::from(0i64));
            snap_rows.push(s);
        }
        let inserted = tx.insert_many("snapshot", snap_rows)?;
        let mut bucket_rows = Vec::with_capacity(inserted.len() * 2);
        let mut b_id: i64 = 1_000_000;
        for (i, srow) in inserted.iter().enumerate() {
            let sid = srow.values.get("id").and_then(Value::as_i64).unwrap();
            b_id += 1;
            let mut b1 = Map::new();
            b1.insert("id".to_string(), Value::from(b_id));
            b1.insert("snapshot_id".to_string(), Value::from(sid));
            b1.insert("bucket".to_string(), Value::from("cash"));
            b1.insert(
                "amount".to_string(),
                Value::from(10_000_000i64 + (i as i64) * 10_000),
            );
            bucket_rows.push(b1);

            b_id += 1;
            let mut b2 = Map::new();
            b2.insert("id".to_string(), Value::from(b_id));
            b2.insert("snapshot_id".to_string(), Value::from(sid));
            b2.insert("bucket".to_string(), Value::from("invested"));
            b2.insert(
                "amount".to_string(),
                Value::from(50_000_000i64 + (i as i64) * 20_000),
            );
            bucket_rows.push(b2);
        }
        tx.insert_many("snapshot_bucket", bucket_rows)?;
        Ok(())
    })
    .unwrap();
    eprintln!("[perf:gen] 500 snapshots inserted in {} ms", t4.elapsed().as_millis());

    // 5. 80 budget lines.
    for i in 1..=REF_BUDGET_LINES {
        book.create_budget_line(NewBudgetLine {
            name: format!("qa-verify-bill-{i:02}"),
            amount: 10_000 * (i as i64),
            amount_kind: "fixed".to_string(),
            cadence: "monthly".to_string(),
            times_per_year: None,
            due_rule_kind: Some("day_of_month".to_string()),
            due_day: Some(((i - 1) % 28 + 1) as i64),
            due_date: None,
            pay_from_account_id: Some(account_ids[0]),
            autopay: true,
            url: None,
            category: if i <= 40 {
                "bills".to_string()
            } else {
                "spending".to_string()
            },
            tag: None,
            included: true,
            prepaid_through: None,
            link_kind: None,
            linked_account_id: None,
            linked_property_id: None,
            linked_service_id: None,
            linked_policy_ids: vec![],
            linked_tax_year: None,
            notes: None,
        })
        .unwrap();
    }

    // 6. 200 MB of synthetic deterministic attachments (50 x 4 MiB), checkpointing periodically
    //    so attachments live in encrypted SSTables (not sitting in a 200 MB WAL).
    let t6 = Instant::now();
    let mut payload = vec![0u8; REF_ATTACHMENT_BYTES];
    for (idx, b) in payload.iter_mut().enumerate() {
        *b = ((idx * 31 + 7) & 0xFF) as u8;
    }
    for i in 1..=REF_ATTACHMENT_COUNT {
        let target_acc = account_ids[(i - 1) % account_ids.len()];
        payload[0] = i as u8;
        let t_one = Instant::now();
        book.add_attachment(NewAttachment {
            record_table: "account".to_string(),
            record_id: target_acc,
            filename: format!("qa-verify-attach-{i:02}.bin"),
            mime_type: "application/octet-stream".to_string(),
            bytes: payload.clone(),
            notes: Some("qa-verify-200mb-fixture".to_string()),
        })
        .unwrap();
        let add_ms = t_one.elapsed().as_millis();
        if i <= 3 || i % 10 == 0 || add_ms > 500 {
            eprintln!("[perf:gen] attach {i:02}/{REF_ATTACHMENT_COUNT} add={add_ms} ms (cum={} ms)", t6.elapsed().as_millis());
        }
    }

    let t_ckpt = Instant::now();
    book.checkpoint_for_backup().unwrap();
    eprintln!("[perf:gen] final checkpoint: {} ms", t_ckpt.elapsed().as_millis());
    let target_acc_id = account_ids[0];
    let target_version = book
        .list_accounts(RegisterFilter::default())
        .unwrap()
        .into_iter()
        .find(|a| a.id == target_acc_id)
        .unwrap()
        .version;
    book.close().unwrap();
    (target_acc_id, target_version)
}

#[test]
fn embedded_performance_bar_reference_book_and_2000_row_register() {
    let tmp = tempfile::tempdir().unwrap();
    let book_dir = tmp.path().join("qa-verify-perf-ref-book");
    std::fs::create_dir_all(&book_dir).unwrap();

    let t_gen = Instant::now();
    let (target_acc_id, mut target_version) = build_reference_book(&book_dir);
    let gen_ms = t_gen.elapsed().as_millis();
    println!("[perf:embedded] reference book generated + checkpointed in {gen_ms} ms");

    // 1. Cold unlock to interactive register (< 1,000 ms, 0 attachment blob reads).
    let t_unlock = Instant::now();
    let mut book = Book::open(&book_dir, PASS).unwrap();
    let open_ms = t_unlock.elapsed().as_millis();
    book.set_today_override(Some(ref_today()));
    book.reset_attachment_blob_read_count();
    let today = ref_today();
    let t_rev = Instant::now();
    let review = book.needs_review(today).unwrap();
    let review_ms = t_rev.elapsed().as_millis();
    let t_list = Instant::now();
    let rows = book.list_accounts(RegisterFilter::default()).unwrap();
    let list_ms = t_list.elapsed().as_millis();
    let t_foot = Instant::now();
    let footer = book.footer(RegisterFilter::default()).unwrap();
    let footer_ms = t_foot.elapsed().as_millis();
    let unlock_ms = t_unlock.elapsed().as_millis();
    let blob_reads_unlock = book.attachment_blob_read_count();

    assert_eq!(rows.len(), REF_ACCOUNTS);
    assert!(!review.is_empty());
    assert!(footer.household_total_minor != 0);
    assert_eq!(
        blob_reads_unlock, 0,
        "unlock + register paint must read 0 attachment blobs"
    );
    println!(
        "[perf:embedded] unlock -> interactive register: {unlock_ms} ms (open={open_ms} ms, review={review_ms} ms, list={list_ms} ms, footer={footer_ms} ms; target < 1000 ms), blob_reads={blob_reads_unlock}"
    );

    // Confirm dataset counts match SPEC.md section 5 exactly.
    assert_eq!(book.list_people().unwrap().len(), REF_PEOPLE);
    assert_eq!(book.list_snapshots().unwrap().len(), REF_SNAPSHOTS);
    assert_eq!(book.budget_view(2026, 4).unwrap().lines.len(), REF_BUDGET_LINES);
    let metas = book.list_attachments_meta(None, None).unwrap();
    assert_eq!(metas.len(), REF_ATTACHMENT_COUNT);
    let total_attach_bytes: i64 = metas.iter().map(|m| m.byte_len).sum();
    assert_eq!(
        total_attach_bytes as usize,
        REF_ATTACHMENT_COUNT * REF_ATTACHMENT_BYTES
    );
    assert_eq!(book.attachment_blob_read_count(), 0);

    // 2. Balance edit updating row + footer + today's snapshot (< 100 ms, 0 blob reads).
    let mut edit_timings_ms = Vec::with_capacity(5);
    for step in 0..5 {
        let t_edit = Instant::now();
        let outcome = book
            .save_balance(SaveBalance {
                account_id: target_acc_id,
                expected_version: target_version,
                idempotency_key: Uuid::new_v4(),
                edit: BalanceEdit::Set {
                    amount: Some(500_000 + step * 10_000),
                    as_of: today,
                },
            })
            .unwrap();
        let save_ms = t_edit.elapsed().as_millis();
        let obs = match outcome {
            SaveOutcome::Applied(o) => o,
            other => panic!("expected Applied, got {other:?}"),
        };
        target_version = obs.version;
        let t_f = Instant::now();
        let _footer = book.footer(RegisterFilter::default()).unwrap();
        let foot_ms = t_f.elapsed().as_millis();
        let t_s = Instant::now();
        let _snap = book.snapshot_on(today).unwrap().expect("today snapshot");
        let snap_ms = t_s.elapsed().as_millis();
        let elapsed_ms = t_edit.elapsed().as_millis();
        eprintln!(
            "[perf:embedded] edit step {step}: total={elapsed_ms} ms (save={save_ms} ms, footer={foot_ms} ms, snapshot_on={snap_ms} ms)"
        );
        edit_timings_ms.push(elapsed_ms);
    }
    let blob_reads_edit = book.attachment_blob_read_count();
    let max_edit_ms = *edit_timings_ms.iter().max().unwrap();
    let mut sorted_edits = edit_timings_ms.clone();
    sorted_edits.sort_unstable();
    let median_edit_ms = sorted_edits[sorted_edits.len() / 2];
    println!(
        "[perf:embedded] balance edit (row+footer+snapshot): all={edit_timings_ms:?} ms, median={median_edit_ms} ms, max={max_edit_ms} ms (target < 100 ms), blob_reads={blob_reads_edit}"
    );
    assert_eq!(blob_reads_edit, 0);

    // Spot-check explicit read of one 4 MiB chunked attachment from the 200 MiB store.
    let first_meta = metas.last().unwrap();
    let payload_fetched = book.read_attachment_bytes(first_meta.id).unwrap();
    assert_eq!(payload_fetched.bytes.len(), REF_ATTACHMENT_BYTES);
    assert_eq!(book.attachment_blob_read_count(), 1);

    book.close().unwrap();

    // 3. 2,000-row register load without reading attachment bytes.
    let reg2k_dir = tmp.path().join("qa-verify-perf-2k-book");
    std::fs::create_dir_all(&reg2k_dir).unwrap();
    let mut book2k = Book::create(&reg2k_dir, &book_schema(), PASS, PASS, true, "UTC").unwrap();
    book2k.migrate().unwrap();
    book2k.set_today_override(Some(today));
    let owner = book2k
        .create_person(NewPerson {
            legal_name: "QA Verify 2K Owner".into(),
            preferred_name: "qa-verify-2k".into(),
            kind: "adult".into(),
            color: None,
            relationship: None,
        })
        .unwrap();
    let acc_ids_2k: Vec<i64> = book2k
        .run_txn(|tx| {
            let mut acc_rows = Vec::with_capacity(2_000);
            for i in 1..=2_000 {
                let mut a = Map::new();
                a.insert("id".into(), Value::from(1_000_000i64 + i as i64));
                a.insert("name".into(), Value::from(format!("qa-verify-2k-{i:04}")));
                a.insert("kind".into(), Value::from("checking"));
                a.insert("currency".into(), Value::from("USD"));
                a.insert("bucket".into(), Value::from("cash"));
                a.insert("business".into(), Value::from(false));
                a.insert("counts_toward_net_worth".into(), Value::from(true));
                a.insert("version".into(), Value::from(1i64));
                acc_rows.push(a);
            }
            let inserted = tx.insert_many("account", acc_rows)?;
            Ok(inserted
                .iter()
                .map(|r| r.values.get("id").and_then(Value::as_i64).unwrap())
                .collect())
        })
        .unwrap();
    book2k
        .run_txn(|tx| {
            let mut owners = Vec::with_capacity(acc_ids_2k.len());
            let mut obs = Vec::with_capacity(acc_ids_2k.len());
            for (idx, &aid) in acc_ids_2k.iter().enumerate() {
                let mut ao = Map::new();
                ao.insert("id".into(), Value::from(1_000_001i64 + idx as i64));
                ao.insert("account_id".into(), Value::from(aid));
                ao.insert("person_id".into(), Value::from(owner.id));
                ao.insert("position".into(), Value::from(0i64));
                ao.insert("share_weight".into(), Value::from(1i64));
                owners.push(ao);

                let mut ob = Map::new();
                ob.insert("id".into(), Value::from(1_000_001i64 + idx as i64));
                ob.insert("account_id".into(), Value::from(aid));
                ob.insert("amount".into(), Value::from(100_000i64 + idx as i64 * 100));
                ob.insert("as_of".into(), Value::from(today.to_string()));
                ob.insert("recorded_at".into(), Value::from(1_700_000_000i64 + idx as i64));
                ob.insert("source".into(), Value::from("manual"));
                obs.push(ob);
            }
            tx.insert_many("account_owner", owners)?;
            tx.insert_many("balance_observation", obs)?;
            Ok(())
        })
        .unwrap();
    book2k
        .add_attachment(NewAttachment {
            record_table: "account".into(),
            record_id: 1_000_001,
            filename: "qa-verify-2k-attach.bin".into(),
            mime_type: "application/octet-stream".into(),
            bytes: vec![42u8; 4 * 1024 * 1024],
            notes: None,
        })
        .unwrap();
    book2k.reset_attachment_blob_read_count();

    let t_2k = Instant::now();
    let rows2k = book2k.list_accounts(RegisterFilter::default()).unwrap();
    let footer2k = book2k.footer(RegisterFilter::default()).unwrap();
    let ms_2k = t_2k.elapsed().as_millis();
    assert_eq!(rows2k.len(), 2_000);
    assert!(footer2k.visible_total_minor > 0);
    assert_eq!(book2k.attachment_blob_read_count(), 0);
    println!("[perf:embedded] 2,000-row register load+footer: {ms_2k} ms, blob_reads=0");
    book2k.close().unwrap();

    // Enforce hard SPEC.md section 5 performance targets (no waived numbers!).
    assert!(
        unlock_ms < 1_000,
        "SPEC FAIL: embedded unlock->interactive took {unlock_ms} ms (limit < 1000 ms)"
    );
    assert!(
        max_edit_ms < 100,
        "SPEC FAIL: embedded balance edit max took {max_edit_ms} ms (limit < 100 ms; all={edit_timings_ms:?})"
    );
    assert!(
        ms_2k < 500,
        "SPEC FAIL: 2,000-row register load took {ms_2k} ms (limit < 500 ms)"
    );
}
