# Cai Shen — Product Specification

Status: draft. Section 1 decisions confirmed, including the optional container and the credit-card debt rule.
Date: 2026-11-26
Product name: Cai Shen (English speakers say "cash in")
Technical id: `caishen`

This document is the functional spec. It records the behavior the app must have so a later implementation plan can slice the work. It does not choose a UI toolkit, a milestone order, or a schema DDL.

The household spreadsheet (Excel, now Collabora) is the source this spec replaces. The spec describes fields and rules only. It contains none of the household's balances, account numbers, passwords, or document numbers.

## 1. Decisions

1. One household book, one encryption passphrase. Embedded mode has one writer: the process that has the directory open. Any device can use that same book by connecting to an optional container the household runs. Podman is the documented runtime. The same image and compose file run under Docker. The container is never required. There is no sync protocol and no shared cursor. Section 5 states the hosted rules.
2. The same registers run on Linux, macOS, Windows, iOS, and Android. Linux, macOS, and Windows can open a book directory in-process, or connect to a server. The iOS and Android builds do not include the engine. They require a remote `caishen host` endpoint and cannot create or open a local book. Copying the encrypted directory is how a book moves onto a desktop that will open it embedded.
3. Spreadsheet interaction: keyboard editing, sort, filter, frozen columns, and a totals footer. Dates, totals, limits, and net worth are built-in calculations. There is no custom formula language and no general spreadsheet engine.
4. A credit-card balance is debt and always reduces net worth. Cash of 10000, a house of 100000, and a card balance of 1000 is a net worth of 109000. The old sheet did not subtract card balances. Imported snapshot rows keep the totals that were recorded. Every snapshot the app computes includes the card debt.
5. The card column labeled `Da` is the payment due day of the month. The app also stores a separate statement-close day, which the current sheet does not have.

## 2. Purpose

Cai Shen is a local, open-source household ledger. It tracks what the household owns, owes, pays, and must renew, and it keeps a net-worth history.

The spreadsheet already does this job. It is slow to use for the job, because a general spreadsheet spends its complexity on formulas, formatting, and features this household does not use. Cai Shen keeps the part they do use: many rows, visible columns, inline edits, filters, and a total that updates when a balance changes.

A person opens the book, sees which balances are stale, opens the institution, types the new balance, and sees net worth move. That loop is the product.

The name is the Chinese god of wealth. In Thai, via Teochew, he is ไฉ่ซิงเอี๊ย (Chai Sing Ia), and people call him เทพเจ้าแห่งโชคลาภ, the god of fortune. The about screen states the name, the pronunciation "cash in", and that one-line origin. The interface is a ledger, not a shrine.

## 3. Principles

- A desktop book works with the network off. iOS and Android have no local book, so they need a route to the household's server. The app sends book contents only to a server the user configured, and only over TLS. It never sends them to the authors. The only other network action is the operating system opening a URL the user clicked.
- Encryption is on for every book. There is no plaintext mode and no recovery if the passphrase is lost. The app says so when the book is created.
- A blank balance and a zero balance are different. Blank means unknown. Unknown amounts stay visible and stay out of totals.
- A joint account counts once in the household total.
- The user can always get the data out. Each register exports to CSV. An encrypted copy of the whole book is the normal backup.
- Secrets are masked until the user reveals that field. Low-entropy secrets are not placed in searchable indexes.
- The app stores sensitive values the household already keeps in the sheet (full card numbers, CVV, PINs, passwords, SSN, document numbers). Storing them on the household's machines, and sending them to the household's own container, is the product. Sending them anywhere else is not.
- Owner color is a label, never the only signal. Staleness, incomplete totals, and deadlines also have text.

## 4. People

A book has people. A person is one of: adult, minor, entity. The household this spec is written from has two adults, minor children, and a business entity. The app does not hard-code that shape. A book may have any number of people.

Person fields:

| Field | Notes |
|---|---|
| Legal name, preferred name | Preferred name is what registers show |
| Kind | adult, minor, entity |
| Color | Used as the row accent for accounts they solely own |
| Relationship | Optional label: spouse, child, business, other |
| Date of birth | Secret, masked. Optional |
| Phone, email | Optional |
| Postal address | Optional. Used when a form asks for the applicant |
| Tax id | Optional. Kind is SSN or ITIN. Secret, masked. One per person |

Deleting a person is refused while any record still names them. That refusal is a foreign key with `restrict`. The user archives a person instead. Archived people disappear from pickers and stay on old records.

Ownership of an account is an ordered list of people. The first person is the primary. Further people mean the account is joint. A minor can own an account (an education account, for example) and an adult on that account can be marked custodian.

An entity person can own accounts. Those accounts are the business slice of the book. The household net-worth view can include or exclude accounts owned by entities. Default is include, because the current sheet includes the business cash account in the same book.

## 5. The book

### Storage

The book is one MongrelDB directory. Desktop embedded mode opens it through MongrelDB Kit, in-process. A phone, and a desktop that is not holding the directory, talk to `caishen host`. That binary lives in this repo, links Kit, and is the only process that opens the directory. Kit is the persistence API: the schema, migrations, sequence ids, the query builder, and the relational constraints. The app does not call the engine's raw row API.

Stock `mongreldb-server` is not the opener. Its `/kit/txn` route applies a list of puts, upserts, and deletes, and that batch cannot check a row version and recompute today's snapshot. Its missing-passphrase path creates a plaintext database.

Desktop embedded builds and `caishen host` link the Rust crate `mongreldb-kit`, engine included. `caishen-remote` is the HTTPS client used by a remote desktop and by a phone. It links neither `mongreldb-core` nor `mongreldb-query`. The published crate's `remote` feature still depends on those two crates, so the phone does not enable it. A phone binary that still links `mongreldb-core` or `mongreldb-query` is not a finished build. The TypeScript package (`@visorcraft/mongreldb-kit` on Node.js 22, with the `@visorcraft/mongreldb` peer) and the Python package speak the same schema. They are for tests and tools. The `mongreldb-kit` CLI can inspect a book with `--passphrase`. `mongreldb-kit init` creates a plaintext database, and the app never calls it.

A book is created with Kit's encrypted constructor and opened with the matching open (`create_encrypted` / `open_encrypted` in Rust and Python, `createEncryptedSync` / `openEncryptedSync` in TypeScript). That is the engine passphrase path: Argon2id derives the key. Sorted-run page data and the write-ahead log are AES-256-GCM. An encrypted create also seals the table manifest and the database catalog with the meta key. A schema copy that lives outside those sealed blobs still shows column names, so a column name is not by itself a secrecy boundary. Opening fails closed when the passphrase is wrong, empty, or missing. The passphrase is not written to the book. After unlock, the app keeps the Kit handle open and does not keep a copy of the passphrase in the interface.

The book does not enable engine credential enforcement (`require_auth`, catalog users, roles). In embedded mode the passphrase is the only gate. Hosted mode adds a connection token, which is not a second passphrase for the data file. A catalog password would be a third secret, and the book does not have one.

Record ids are Kit sequence values, not the engine's internal row id. They stay stable for the life of the row.

Schema changes ship as Kit migrations with content checksums. Column ids are stable: new columns are appended, and existing columns are not reordered. The user does not author migrations.

Foreign keys use `restrict` where this spec refuses a delete. Unique constraints cover rules such as one tax id per person. Check constraints reject a negative credit limit and a negative premium. Money columns are Kit `int64` minor units. `float64` is not a money column. Civil dates are Kit `date` values (`YYYY-MM-DD`), not timestamps.

Low-entropy secrets (CVV, PIN, SSN, ITIN, password, document number, full card number) are columns flagged `encrypted` and not `encrypted_indexable`. The app stores a separate non-secret `last4`, indexed as ordinary text, where a human needs to find a card, account, or policy.

Balance history, net-worth snapshots, and contribution entries are ordinary tables the app appends. They are not engine epoch time-travel. An embedded database keeps only the latest epoch unless retention is raised, and raising it later does not bring back epochs already dropped. The household's history has to survive that, so it lives in rows.

Attachments (a policy declaration, a property photo) are rows in a child table, with the bytes in a blob column. Page encryption covers them. Register queries do not select that column, so the grid never reads attachment bytes to paint a row.

Kit's internal `__kit_*` tables are not registers and are not exported.

### Lock

Creating a book requires the passphrase to be typed twice. The two entries must match. Fewer than 12 characters is rejected, and an empty passphrase is rejected. The user must acknowledge that a lost passphrase is a lost book.

The book locks after idle time. Default is 5 minutes, configurable, and a phone also locks when the app leaves the foreground. Locking drops revealed secrets from process memory, masks the window including the app-switcher image, and closes the embedded handle so no query can run until unlock. A remote lock also drops the in-memory connection token. Reading that token back from the keychain requires the operating system's unlock prompt. A silent resume is not an unlock.

Remembering the passphrase in the operating-system keychain is a desktop option, off unless the user turns it on. The keychain holds a wrapped key for that machine. The book itself still has no recovery path. A phone stores the connection token in the keychain because that is the only way it can reconnect. The token stays unreadable until the operating system prompts.

A second process that tries to open a book directory the first process already has open gets a clear error from the engine file lock. Hosted clients do not open the directory. The container is the single opener of that volume. Two embedded openers are not merged.

### Hosted book

Embedded mode is the default on a desktop. iOS and Android require a running `caishen host`. The container is the packaged way to run it, and the same binary on a machine the household controls is the same endpoint. A desktop book that never leaves that computer does not need the server. A phone cannot be that computer. The phone asks for the endpoint URL and the token before it shows a register, and it has no other mode. A desktop can connect to that same endpoint instead of opening a directory.

The image runs `caishen host` on a volume that holds the book. Podman is the runtime the docs and the examples use. The same image and the same compose file run under Docker. Removing the container does not remove the volume. The image contains no book, no passphrase, and no token.

Clients call `caishen host`. Several devices may be connected at once. The server runs their transactions. A balance observation and the snapshot it updates are one transaction. A loyalty transfer is one transaction across both programs. If the transaction fails, none of it is stored. When two of those transactions commit for different accounts, each one recomputes the snapshot from the balances committed so far, so the later snapshot includes both. If two saves conflict on the same row, the app shows the conflict and the user retries against the current row. Each save carries a client idempotency key. Retrying that same key returns the original result and does not append a second observation. The client sends the command. It does not send the snapshot rows.

The container requires a bearer token and refuses to start without one. The book passphrase stays on the server. Clients never receive it. Setup generates the token once. Each device stores it in the OS keychain. The token is the right to connect. It is not the passphrase. `caishen host` reads the passphrase and the token from a file or an environment variable, once, and clears them. Neither secret is a process argument. A missing or empty value is a startup error. The image does not start.

A missing, empty, or unset passphrase is a startup error. The process exits before it opens or creates a directory. The daemon's no-passphrase branch creates a plaintext database, and the image must not reach that branch. A fresh volume without a passphrase is not a new book.

The HTTP listener binds `127.0.0.1` only. A published container port does not reach loopback inside the container, so the image listens on all interfaces with TLS and forwards to that loopback port in the same container. Clients accept only `https` URLs, do not follow redirects, and fail closed when the certificate is not one the user has accepted. There is no HTTP fallback. Plaintext HTTP is only the hop inside the container. The proxy does not log request bodies, response bodies, or `Authorization` headers. A bind-address flag on the engine would not replace TLS.

A remote client with no route to the server shows disconnected and does not edit. It does not keep a second writable copy. A phone in that state has nothing to show but the disconnected screen.

The container applies Kit migrations before it serves. A client whose schema version does not match the book refuses to edit and names which side to upgrade.

### Platforms

The app runs on Linux, macOS, Windows, iOS, and Android. One book format is behind all of them. Desktop builds open that format in-process. Phone builds reach it through the server. MongrelDB's documented engine targets are Linux, macOS, and Windows, which is every place the engine has to run. The phone never opens the directory, so an iOS or Android engine port is not a requirement.

The app is open source. The recommended license is MIT OR Apache-2.0, the same as MongrelDB and MongrelDB Kit. The plan confirms the license.

There is no service run by the authors, no account with the authors, no telemetry, and no crash report that contains field values. The server in this section is the household's own process.

### Performance bar

The reference book used to judge speed:

- 15 people
- 200 accounts
- 100,000 balance observations
- 500 net-worth snapshots
- 80 budget lines
- attachments totaling 200 MB, unread during launch

On a ten-year-old laptop, embedded:

- Unlock to an interactive register in under 1 second, without reading attachment bytes.
- A balance edit updates the row, the footer, and today's snapshot in under 100 ms.
- A 2,000-row register scrolls without a visible hitch. Registers virtualize rows.

On a current mid-range phone, on the same LAN as the server:

- The first register is interactive within 1 second of a healthy response.
- A balance edit round trip completes within 300 ms.
- The same 2,000-row register scrolls without a visible hitch. The phone does not download attachment bytes to paint it.

### Money and units

ISO amounts are integer minor units, using the ISO 4217 scale for that currency, stored as Kit `int64`. The app does not store money as a binary float. Kit's `decimal128` type is unused. Minor units stay one integer, and the currency's scale lives on the currency. Conversion rounds each native amount to reporting-currency minor units with half away from zero, then sums those integers. Footers, ownership shares, and snapshots use that order. A joint share splits the already-rounded total. Any leftover minor unit goes to the primary owner, so the shares add up to the full amount.

A book has a reporting currency. Default is USD.

A non-ISO holding (a crypto unit the user tracks as one balance) has a code and a scale chosen by the user.

Conversion uses a quote: base unit, quote currency, rate, and the date the user entered it. Quotes are manual. The app never fetches prices. A snapshot copies the quote rates it used, so a later price change does not rewrite history.

A missing quote leaves the native amount visible, omits it from the converted total, and increments an "excluded" count on that total. The app never treats a missing quote as zero.

## 6. Interaction

### Registers

Each area in section 7 through 16 is a register: a grid of records, a detail surface for fields that do not fit the grid, and a footer.

Desktop shows the grid. The first identity column stays frozen. The user reorders, resizes, shows, and hides columns. That layout is remembered per register per device.

A phone shows the same records. The name column stays frozen, the grid scrolls sideways, and a row opens a detail surface for long fields (notes, credentials, numbers). A phone balance check does not require the wide grid: a "needs review" list, a balance field, and save.

Edits commit when the user leaves the cell. An invalid money or date value stays in the cell and is not written. Undo covers at least the last 50 edits of the session. Undo applies only when the record's current version is still the version this session wrote. Otherwise the undo is refused and the row refreshes. Paste accepts a currency symbol and thousands separators.

Sort is one column at a time, with the name as the tie-break. Each non-secret column filters. Secret columns do not filter and do not sort. A person chip filters the register to accounts that person owns, including joint accounts, which are marked joint.

The footer totals the visible rows. When a filter is active, the footer also shows the unfiltered total, so a person filter cannot be mistaken for a change in the household total. In a person filter, the footer shows the full balance of visible rows and, separately, that person's attributed share of joint accounts. Shares default to equal across owners and can be edited per account. The household total always uses the full balance once.

Keyboard, on desktop: arrow keys move, Enter edits, Tab moves, typing starts an edit, and a shortcut opens the selected row's login URL in the system browser. The app does not embed bank sites.

Row accent uses the primary owner's color. Joint rows use a neutral joint accent plus the names.

Staleness is computed from the last checked date:

| State | Default | Shown as |
|---|---|---|
| Fresh | checked within 14 days | text "Fresh" and the fresh color |
| Aging | 15 to 30 days | text "Aging" |
| Stale | older than 30 days, or never checked | text "Stale" |
| Unknown balance | balance is blank | text "Unknown", regardless of the date |

Thresholds are book settings. The current sheet's fill colors are manual and do not follow one cutoff. Import does not copy fill colors.

"Confirm unchanged" stamps the checked date to today without editing the balance. That is the common case when the user looked and the number is the same.

Closed records stay in the book and hide from the default view. A "show closed" filter brings them back. Closing does not zero a balance. A credit card or loan with a known non-zero balance still reduces net worth after it is closed. A closed account with an unknown balance stays out of the total and counts as incomplete. Other closed accounts leave the totals. A historical snapshot includes an account when `opened_on` is on or before that date and `closed_on` is empty or after that date, plus any closed card or loan that still had a known non-zero balance on that date.

Custom columns are values, not physical columns. A definition row names the field, the register, and the type (text, money, date, URL, or boolean). A value row stores one cell. The grid shows them as columns. They are edited, sorted, filtered, and exported, and calculations ignore them. Adding one does not migrate the account table and does not change column ids.

### Search

Search covers names, institutions, ordinary notes, and non-secret last-4 values across the book. Secret fields and secret notes are not in the search index. The user finds the person or the account, then reveals the secret.

### Links

A URL field opens in the system browser. The budget screen gathers the URLs from the records it shows (bill logins, employer payroll, retirement plan, tax payment sites) and the user's pinned links.

## 7. Institutions and logins

An institution is a bank, an issuer, a broker, an insurer, a utility, a payroll provider, or any other counterparty. Accounts at the same institution share it.

A login belongs to an institution and is labeled with the person who uses it (two adults at one bank are two logins). Fields: username, password (secret), URL, and a list of extra secrets (label plus secret) for PINs and security answers that have no better field.

The grid shows the login's username and URL on each account row. Editing the password on one row updates that login, and every account that uses the login shows the change. Import merges rows that share an institution, a username, and an owner into one login, and keeps a row's own URL when it differs. If the passwords or extra secrets disagree, import does not pick one. It lists the conflict, and the user chooses one secret or keeps two logins.

## 8. Accounts

Accounts are the cash, card, investment, retirement, education, receivable, and loan rows. Property, policies, vehicles, and documents are their own records and join net worth or the budget through links, not by pretending to be bank rows.

Common account fields:

| Field | Notes |
|---|---|
| Name | The label in the grid |
| Kind and subtype | See the registers below. The user can add a subtype |
| Owners | Ordered. First is primary |
| Custodian | Optional person |
| Institution and login | Optional |
| Currency or unit | ISO currency, or a user-defined unit |
| Opened on, closed on | Closed hides the row. Debt with a known balance still counts. See section 6 |
| Last checked | Date. Set only by an edit of the current balance or by "confirm unchanged". A backdated observation does not set it |
| Balance | Latest observation, or unknown |
| Notes | Free text, preserved verbatim on import |
| Counts toward net worth | Debt kinds have no switch to leave them out. A known balance counts, including after close (section 6). Other kinds have a switch. Vehicle value defaults off. Receivables and expected inflows default on |
| Bucket | `cash`, `invested`, `retirement`, `real_estate`, `other_asset`, `liability` |
| Business | The include-entities view uses this flag and nothing else. It defaults on when any owner is an entity. The user can override it |
| Custom columns | Per register |

A balance observation is an amount in native units, an as-of date, the time it was recorded, and the source `manual`. Observations are append-only. The current balance is the observation with the latest as-of date. If two share that date, the later recorded time wins. Clearing a balance appends an unknown observation. It does not delete history, and the previous amount does not become current again. Correcting a typo in the latest observation is recorded as a correction of that observation. Entering a balance as of an earlier date inserts history and does not change the current balance unless that date is the newest. "Today" is the book's time zone, chosen when the book is created and editable afterward. Every client uses that zone.

### Credit cards

Kind `credit_card`. Bucket `liability`. The balance always reduces net worth. There is no switch to leave a card out. Import includes it. Pending authorizations are shown on the card and are not added on top of the balance.

| Field | Replaces the sheet column |
|---|---|
| Name, owners | Provider/Name, Primary |
| Due day of month | `Da` |
| Statement close day | Not on the sheet. Optional |
| Credit limit | Limit. Empty means no preset limit |
| Balance | Balance. A positive number is an amount owed |
| Pending amount | Auth. Positive money, or empty |
| Last checked, opened on | Checked, Opened |
| Annual fee | AF. Money per year. Empty means none |
| Annual fee due on | Optional explicit date. Otherwise the anniversary of the open date |
| Promo APR ends on | Optional date. The agenda uses this date. Prose about a promo stays in notes, and import does not invent the date from that prose |
| Payoff plan | Payment amount, cadence, and target date. The same three fields a loan stores. The budget line links here and can copy the amount. It does not store a second plan |
| Autopay kind and day | AutoPay. Kind is `minimum`, `statement`, `fixed`, or `none`, plus the day |
| Pay-from account | Optional link to a cash account |
| Full number, expiration, CVV | Full Number, Exp, CSV. All secret. `last4` is shown |
| PIN | Secret, when the row is a debit card that has one |
| Network, product | Optional text |
| Prior product names | Date and name, for a converted card |
| Business flag | The "Bus" cards |
| Authorized users | People, separate from the pending-amount column |
| Reward rules | Optional list: category, rate, cap, end date. Import leaves prose reward rates in notes |
| Signup bonus | Status (`unknown`, `in_progress`, `met`, `posted`, `expired`, `not_applicable`), spend required, spend so far, deadline, reward text |

The register footer sums credit limit, balance, pending, and annual fee for visible open cards. Utilization is balance divided by limit, and only when the limit is greater than zero. A limit of zero is stored and shown, and utilization is blank. A negative limit is rejected.

A signup bonus `in_progress` with a deadline inside 45 days highlights the row, with text, not color alone.

The points column on the old sheet is not stored on the card. The card links to a loyalty program (section 16) and displays that program's balance. The points cell on the card row edits that program, and the cell is labeled with the program's name. The Balance cell edits the amount owed. Editing one does not change the other, and editing points does not change net worth. Several cards can link to one program. A card with its own isolated point pile is a loyalty program with one card. Import creates one program per card that has a points value, named after the card, so nothing is dropped. The user can merge programs later.

The old Score column is a mixed scratch column (minimum-payment notes, a FICO value, a PIN). Import stores that cell as a secret note (section 17), not as an ordinary note. A parsed FICO-like token (`score`, a date, and the word FICO or a bureau name) also creates a credit-score record. A PIN-like token is not guessed.

Kind `debit_card` exists for a debit card that is not a depository account. It has number, expiration, CVV, PIN, and a link to the cash account it draws, and it has no credit limit.

### Cash accounts

Kinds: `checking`, `savings`, `cash`, `gift_card`. Default bucket `cash`.

| Field | Sheet column or note |
|---|---|
| Name, owners, APY | Bank Name, Primary, Rate |
| Balance, last checked | Balance, Checked |
| Account number, routing number, member number | Acc#, Rt#, Mbr#. Account and member numbers are secret, with `last4`. Routing number is shown |
| Login | Username, Password, Login website |
| Minimum balance to waive a fee | Parsed from requirement text when the cell is a plain money amount. Otherwise the cell stays in notes |
| Monthly fee, fee waived when | Optional |
| Direct-deposit requirement | Optional text, plus a structured payroll split on the employment (section 13) |
| Overdraft limit | Optional money. The sheet's Limit column is this when it is money, and is a requirement note otherwise |
| Opened on, promo text, promo ends on | From notes the user chooses to structure. Import keeps the note text |
| ATM rebate | Optional text |

A balance of unknown stays an em dash and is excluded from the cash total, with the excluded count shown.

Gift cards and physical cash are cash accounts with no login.

### Investments

Kinds: `brokerage`, `crypto_exchange`, `crypto_wallet`, `receivable`, `expected_inflow`, `other_asset`. Default bucket `invested`.

The register tracks one balance per account. It does not track lots, cost basis, or positions inside a brokerage. Those are out of scope.

| Kind | Behavior |
|---|---|
| Brokerage, crypto exchange, crypto wallet | Balance in the account's currency or unit, quote for conversion, login, last checked |
| Receivable | Counterparty name (free text, not necessarily a person), amount owed to the household, last checked |
| Expected inflow | Reason (for example a tax refund), tax year if relevant, amount, status `open` or `received`, received date. An open inflow counts. A received one does not |
| Other asset | Name, value, last checked |

A crypto or foreign-currency row with no quote is shown and excluded from the converted invested total.

The current investment sheet mixes brokerages, a foreign-currency bank account, crypto venues, a DeFi position, money someone owes the household, and an expected tax refund. Import classifies by the mapping the user confirms. A row it cannot classify is listed and skipped until the user assigns a kind. A suggested kind may be shown beside the row. It is not written until the user confirms it. A foreign-currency bank account is a cash account with a non-reporting currency, not an investment.

### Retirement and education

Kind `retirement` or `education`. Default bucket for both is `retirement`, so a new snapshot stays comparable to the old sheet, which folds education accounts into the retirement column. The user can move an account to another bucket.

Retirement subtypes, seeded and user-extensible: `traditional_ira`, `roth_ira`, `401k`, `403b`, `pension`, `rollover`, `hsa`, `other`.

Education subtypes: `529`, `prepaid_tuition`, `other`. A prepaid-tuition balance that is denominated in units rather than dollars uses a user-defined unit on the account, with an optional manual quote into the reporting currency.

Extra fields: account number (secret, with `last4`), login, beneficiary people with optional percents, and whether employer contributions are accepted.

Social Security and similar benefit records are not balances. They are a `benefits_record`: person, program name, login, and notes. No balance, no bucket, unless the user also creates an expected-inflow account for a stated benefit.

Contribution tracking lives in section 14. The retirement register shows, on each account, that account's year-to-date employee contributions and the remaining room shared by the primary owner's accounts of that subtype.

### Loans

Kind `loan`. Subtypes: `mortgage`, `auto`, `student`, `personal`, `other`. Default bucket `liability`. A positive balance is the amount owed. Net worth adds it as a negative.

Extra fields: interest rate, payment amount, payment cadence, next due date, original amount, linked property or vehicle, and a payoff plan (payment amount, cadence, target date). The budget can link a line to the loan so the mortgage payment is entered once (section 13).

The old net-worth sheet has a single Loans number and no loan register. Import creates the historical component from that column and does not invent individual loans. The user adds the loans.

## 9. Property

A property is a record, not a row on the cash sheet.

| Field | Notes |
|---|---|
| Nickname, kind | `primary_residence`, `rental`, `land`, `other` |
| Address | Street, locality, region, postal code, country |
| Owners | Same rules as accounts |
| Acquired on | Optional |
| Value | Observation, same rules as balances, including unknown |
| Value basis | Short text: appraisal, assessment, user estimate |
| HOA dues | Amount and cadence. Source for the budget |
| Property tax | Amount and cadence. Source for the budget. The budget figure may be a monthly accrual of an annual bill |
| Linked loan | Optional |
| Linked home policy | Optional |
| Bucket | Default `real_estate` |
| Counts toward net worth | Default on |

The value is an asset. The linked loan is a separate liability. Equity is value minus the linked loan balance, shown on the property screen, and is not itself a stored bucket. Net worth already includes both pieces.

## 10. Net worth

A snapshot is the household's converted totals on a date.

Buckets: `cash`, `invested`, `retirement`, `real_estate`, `other_asset`, `liability`, plus `unallocated` for imported history only.

Rules:

- An account contributes its latest observation on or before the snapshot date, converted with the newest quote on or before that date, into its bucket.
- Liabilities contribute a negative number. Card balances and loan balances are stored as positive amounts owed and reduce net worth. Closing one does not drop a known non-zero balance (section 6). Cash of 10000, a house of 100000, and a card balance of 1000 produce a net worth of 109000. Pending card authorizations are not added again.
- Joint accounts count once.
- Entity-owned accounts are included or excluded together, following the view. The stored snapshot records the include-entities choice. Default is include.
- Unknown balances and missing quotes are listed on the snapshot. The snapshot can be saved while incomplete. Its total excludes those accounts and records their count.
- "Today" is the book's time zone (section 8). Editing the current balance appends an observation as of today and replaces today's snapshot, in the same transaction as the observation (section 5).
- A backdated observation inserts history. It does not replace today's snapshot, and it does not replace a frozen past snapshot.
- A past snapshot the app computed is frozen. Changing it requires an explicit revise, and the revision is marked.
- An imported snapshot is never replaced by a balance edit, even when the observation's date is the snapshot's date. The observation is stored. The imported snapshot stays until the user explicitly recomputes that date. That revision is marked and becomes an app-computed snapshot, with the import rules below. "Snapshot now" on an imported date is that explicit revise. A balance edit is not.
- Days with no activity have no snapshot. The chart connects existing points.
- The user can snapshot now, and can delete a snapshot.

The chart stacks the buckets and draws the total. Filters for person and for include-entities change the live view. Person view uses ownership shares. Stored snapshots are household snapshots.

### Import of history

The old sheet stores a date and the components Cash, Invested, Retirement, Loans, and a Net Worth total. Loans are already signed. Some totals do not equal the sum of the four visible components.

Import writes each row as a frozen snapshot:

- The four components are stored as recorded.
- `unallocated` is recorded total minus the sum of the recorded components, so the historical total stays exact.
- Imported snapshots are not recomputed from accounts unless the user explicitly recomputes that date. That revision is marked, and the row is then an app-computed snapshot: unallocated becomes zero, and the buckets, including card debt, come from accounts. Until then the totals stay as recorded, including rows that did not subtract credit-card debt. The next snapshot the app computes on its own does subtract that debt, so the chart can step down on that day.
- `real_estate` on an imported snapshot is empty, not zero.

The chart shows `unallocated` as its own series. New snapshots have `unallocated` of zero because every contributing account has a bucket.

The old bank sheet shows two headline figures. The figure it labels cash matches snapshot Cash plus snapshot Invested. The figure it labels net worth matches Cash plus Invested plus Retirement, before loans. Cai Shen does not reproduce those two labels as the definition of net worth. The net-worth screen shows the buckets and the total. A cash register footer is the cash bucket only.

## 11. Insurance

A policy is a record.

| Field | Notes |
|---|---|
| Type | Seeded: `home`, `auto`, `umbrella`, `life`, `renters`, `other`. User-extensible |
| Carrier | Institution |
| Policy number | Secret, with `last4` |
| Owners or named insured | People |
| Term start, term end, renewal date | Renewal drives the agenda |
| Premium | Amount and cadence |
| Next premium on | Optional date. The manual-pay agenda item uses this date. An empty date does not fire that item. Renewal still uses the renewal date |
| Autopay | Yes or no, plus the cash or card account it draws |
| Agent | Name, email, phone. The agent's company when it differs from the carrier |
| Login | Optional |
| Linked property or vehicles | A policy may cover several vehicles |
| Cash value | Optional observation. Default bucket `retirement` when it counts. Default is off until a value is entered |
| Death benefit | Optional. Never counts toward net worth |
| Beneficiaries | People and optional percents |
| NO AUTOPAY warning | A flag the user sets when a premium must be paid by hand. The agenda includes it when `next premium on` is inside 21 days. An empty date does not fire it |

Coverages are child rows: name (dwelling, personal property, liability, collision, comprehensive, medical, or a user-typed name), limit, deductible, and an optional premium allocation. A coverage can name one vehicle.

Life policies that today sit on the retirement sheet import as policies. Their premium stays the budget source. A balance cell on those rows imports as cash value only when the user confirms it. Otherwise it stays in notes.

The budget line for "insurance" can be one line linked to several policies, or one line per policy. The line amount is what the bills total uses. When the sum of linked premiums differs from the line amount, the screen shows both and offers "use the policy premiums." It does not overwrite the line by itself.

## 12. Vehicles

| Field | Notes |
|---|---|
| Nickname, year, make, model | |
| VIN | Secret, with last characters shown |
| Plate, plate region | |
| Owner | Person |
| Odometer readings | Date and miles. Latest is current |
| Value | Optional observation. Default does not count toward net worth. The user can turn it on, bucket `other_asset` |
| Linked policies | |

Warranties are child rows: name (basic, powertrain, extended, or user-typed), end date, mileage cap, and notes. Remaining miles are current odometer subtracted from the cap, when both exist. The agenda includes a warranty when the end date is inside 60 days or the remaining miles are under 1,000. Those thresholds are book settings.

## 13. Budget

The budget is a monthly plan of committed cash leaving the household, plus the income and reference facts needed to keep that plan honest. It is not a transaction ledger of groceries and card swipes. Categorizing every purchase is out of scope.

### The screen

The budget screen has:

- An income total, a bills total, and income minus bills, for the selected month.
- A bill grid.
- Fact panels fed by other records: employment, housing (HOA, property tax, home policy), utilities, tax-advantaged contributions, and links.
- An annualized view of the same monthly plan, so a monthly surplus can be read as a year.

The three headline numbers use the same names the sheet uses: Income, Bills, and After Bills. Bills means the sum of budget lines marked included. Default is included.

A line the user marks as debt paydown or transfer still counts in Bills when it is included, because the current sheet counts card payoff amounts in the bills total. A second figure, Spending, excludes lines tagged `debt_paydown` or `transfer`. Both figures are visible. Bills is the headline.

### Budget lines

| Field | Notes |
|---|---|
| Name | |
| Amount | What Bills uses |
| Amount kind | `fixed`, `average`, `estimate` |
| Cadence | Weekly, monthly, quarterly, yearly, or N times a year. The month uses the share below |
| Due rule | Day of month, or a date, or prepaid-through |
| Pay-from account | Cash or card |
| Autopay | Yes or no |
| URL | Pay portal |
| Category | User text. Seeded suggestions: housing, utility, insurance, tax, food, transport, telecom, debt, other |
| Tag | Optional `debt_paydown` or `transfer` |
| Included | Default yes |
| Link | A loan, policy, property field, service, tax year, card payoff plan, or retirement or education account |
| Prepaid through | The line drops out of that month's Bills only when this date is on or after the last day of the selected month. A date in the middle of the month still counts. The line stays visible |
| Payoff target | The target date on the linked card or loan payoff plan. The line does not store its own |

The selected month uses a monthly share of each included line. A monthly cadence uses the amount. Weekly uses the amount times 52, divided by 12. Quarterly uses the amount divided by 3. Yearly uses the amount divided by 12. N times a year uses the amount times N, divided by 12. Each result is rounded once, half away from zero, to minor units. The whole annual amount is not placed in the due month.

Prepaid-through follows the field above. The line stays on screen either way.

When a linked source has a different amount, the row shows the source amount beside the line amount. A card or loan payoff plan is such a source. The user copies it across. The app does not change the line amount on its own, and it does not keep a second copy of the plan.

Housing facts (HOA, property tax) are edited on the property. Utility facts are edited on the service. The budget panel is a view onto those records.

### Employment

An employment is a person at an employer for a span of time.

| Field | Why it is here |
|---|---|
| Person, employer name | |
| Job title | Credit applications and the household's own memory |
| Hired on, ended on | |
| Work phone, work address | |
| Pay amount, cadence, gross or net | Monthly income uses the same share as a budget line. An employment counts in the selected month when hired-on is on or before the last day of that month and ended-on is empty or on or after the first day. A partial month counts the full monthly share. The app does not prorate. Income lines that are not employments use the same share |
| Payroll URL, retirement-plan URL | Open in the browser |
| Employee deferral percent | Into a linked retirement account |
| Match description | Free text, for "6% matched, cap $9,000 a year" and anything the formula cannot say |
| Match percent and annual match cap | Optional structured fields, when the match is that simple |

Payroll deposit splits: an ordered list of cash accounts with a percent or a fixed amount. This replaces the direct-deposit setup notes. "Deposit the rest" is allowed on one row.

Income that is not a paycheck (a transfer from a business entity, a gift) is an income line: name, person, amount, cadence, included.

The screen also stores an optional stated annual after-tax income, a number the user types. The computed annualized plan stays visible beside it. Neither overwrites the other. A monthly contribution the household plans to make into an IRA, 401(k), or education account is a budget line linked to that account. The contribution ledger in section 14 is what actually posted. The budget line is the plan.

### Services

A service is a utility or a subscription the household wants facts about, beyond a single dollar line.

| Field | Notes |
|---|---|
| Name, provider | Provider is an institution |
| Account number | Secret, with `last4` |
| Login | |
| Service address or property | Optional link |
| Started on | The day the household switched to this provider |
| Rate, rate detail | Text, plus an optional numeric rate |
| Rate lock ends on | Agenda item |
| Autopay account and day | |
| Prepaid through | Also drives the linked budget line |

The electricity rate-lock date, the day the household changed provider, and the water prepay are service fields. They show on the budget screen because the budget line links to the service.

## 14. Contributions and limits

A contribution is a ledger entry, separate from the budget: date, account, tax year, amount, and source `employee`, `employer`, or `rollover`.

Rollovers do not consume annual room. Employer amounts do not consume employee room. Employee amounts do.

A limit is per person, per tax year, per account subtype: amount, and a note. The user can edit every limit. The app ships with a starter table for the current US tax year and shows a "check these numbers" line on first use. The starter table is data, not advice, and it is wrong the moment the law changes. Subtypes with no seeded limit have no room calculation until the user enters one.

An employee contribution counts against the primary owner's limit for that account's subtype and that tax year. A custodian and a beneficiary do not consume the room. A joint account counts for the primary owner. Remaining room is one number per person, per subtype, per tax year. Every account of that subtype for that person shows the same remainder. The register also shows that account's own year-to-date, as the account's posting. It does not subtract one account's contributions from the full limit and present that as each account's room.

The retirement register and the budget fact panel show, for each person and subtype: contributed by the employee this tax year, the limit, and the shared remainder. At 90% and at 100% the agenda includes an entry. The app still lets the user record a contribution past the limit, and marks it over.

Education accounts use the same ledger and the same owner rule. Their limit is whatever the user enters (a state cap, or a family goal). No seeded education caps.

## 15. Tax payments

A tax year belongs to a person or to the household jointly.

Installments: period label, amount due, due date. The US estimated-tax calendar is a starter the user can edit (the four dates the current sheet uses). Amounts start empty.

Payments: date, amount, processor fee, net (amount minus fee, computed), method (a cash account or a card), processor name, site URL, confirmation number, EFT number, and an optional link to one installment. Confirmation and EFT are secret.

A payment linked to an installment counts toward that installment. A payment with no link is applied to the earliest installment that still has a remainder, in due-date order, and any rest spills to the next. An installment with an unknown amount due is skipped by that spill. Net paid above the year's known amounts due is a year-level credit. It is not shown as a negative remainder on the last installment.

An empty amount due is unknown, not zero. That installment's remainder is unknown, and the installment is not shown as settled. The amount paid can still be known. The remainder stays unknown until the user enters the amount due.

The year screen shows, per installment and for the year: amount due, amount paid (net), and the remainder. Fees are visible and are not counted as tax paid. The year-level credit is shown on the year.

The budget's monthly tax line links to the tax year. The screen shows remaining due and months left. When an amount due is unknown, remaining due is unknown. The line amount stays under user control (section 13).

A payment's processor fee can also be a budget note. It does not automatically become a budget line.

The college-form URL the current tax sheet keeps (a 1098-T portal) is a pinned link or a document on the student. Import creates a pinned link and preserves the label.

## 16. Loyalty

A loyalty program is airline miles, hotel points, or a card program's pooled balance.

| Field | Notes |
|---|---|
| Name, kind | `card_program`, `airline`, `hotel`, `other` |
| Owner | Person, or joint |
| Balance | Observation, same checked-date rules as accounts |
| Unit | Points, miles, or a user-typed unit |
| Expiration policy | Free text, plus an optional next-expiration date and amount |
| Login | |
| Linked cards or accounts | The earners |

The program balance is what the linked cards display in the points cell. That cell is labeled with the program's name, and typing there edits the program. The card's Balance cell edits the amount owed. A points update does not change the debt or net worth. A debt update does not change points.

An optional activity (earn, redeem, transfer in, transfer out, expire, adjust) writes observations on the programs it touches. Typing the new program balance is enough. The activity list is for transfers between two programs, which write both sides.

Programs do not count toward net worth. A user who wants a cash value creates an `other_asset` and maintains it. The app does not value points.

## 17. Identity, credit scores, secrets

### Documents

Document types, seeded: driver license, passport, passport card, global entry (PASS ID / known traveler number), other.

| Field | Notes |
|---|---|
| Person | |
| Type, issuing country or region | |
| Number | Secret |
| Class, endorsements, restrictions | License. Optional text |
| Issued on, expires on | SSN has no document row. It lives on the person |
| Name on the document | Optional, when it differs from the person's legal name |

Expiration inside 180 days is an agenda item. Default threshold, configurable.

### Credit scores

A score is a person, a bureau or the label "FICO", the number, and the date. The register shows the latest per person and bureau. Scores do not affect any calculation. They exist because the card sheet had already become the place those numbers were written down.

### What is secret

Secret fields: tax id, date of birth, login password, extra login secrets, full card number, CVV, PIN, account number, member number, policy number, VIN, document number, tax confirmation number, tax EFT number.

`last4` (or the routing number, which is shown in full) is the searchable handle. Reveal is per field. Copy uses the clipboard and asks the OS to clear it after 30 seconds. When the OS cannot clear the clipboard, the app says that it cannot.

Ordinary notes are not secret. Search includes them, and the default CSV includes them.

A secret note is a separate field. Import stores the card sheet's Score cell there, because that column mixes minimum-payment notes, a FICO value, and sometimes a PIN. A secret note is excluded from search and from the default CSV, the same way a secret column is. The user can move the text into ordinary notes or delete it. Until one of those happens, it stays secret. An obvious FICO pattern may also create a credit-score record (section 8). The importer does not guess that a token is a PIN. A warning that notes may contain secrets does not replace this field.

## 18. Agenda

The agenda is a derived list, not a task manager. It gathers:

| Item | Default lead time |
|---|---|
| Document expiration | 180 days |
| Policy renewal | 45 days |
| Warranty date or mileage | 60 days, or 1,000 miles |
| Promo rate end, signup-bonus deadline, annual-fee date | 45 days |
| Estimated-tax installment | 21 days |
| Utility rate-lock end | 60 days |
| Premium marked manual (no autopay) | 21 days |
| Contribution room | at 90% and at 100% |

Promo-rate items use the card's promo APR end date, or the cash account's promo end date. Signup-bonus items use the card's bonus deadline. Annual-fee items use the card's annual-fee date. A premium marked manual uses the policy's next premium date, and it does not appear when that date is empty. Renewal uses the policy renewal date.

Stale balances do not enter the agenda. They have the needs-review view. Each lead time is a book setting.

The in-app agenda is required. Where the operating system has notifications, the app mirrors the agenda. Notifications default on. Staleness is never a notification.

## 19. Backup, export, import

- A backup is a copy of the book directory taken after `checkpoint` on the encrypted handle that already has the book open. Checkpoint flushes every table and replaces the write-ahead log with an empty segment, which is what makes the directory a stable image. The process that holds the book refuses new writes until the copy finishes. A copy taken while a write is in flight is not a backup. The copy stays encrypted. The passphrase is not written beside it.
- Desktop embedded backup writes that copy to a place the user picks.
- Hosted backup runs on the machine that holds the volume, using the server's open handle. The destination is a directory configured on that machine. A phone cannot copy the volume and does not download it. The phone can ask the server to write the copy to that configured directory.
- There is no HTTP checkpoint route. `mongreldb-server snapshot` opens with `Database::open` and, if that fails, `Database::create`, which is a plaintext database, and it rewrites the same directory. The app does not call it. `mongreldb-kit checkpoint` can open an encrypted book only when it is given the passphrase and the directory lock is free, so it is not the backup while the server holds the book.
- CSV export per register. Secret columns and secret notes are omitted unless the user turns on "include secrets" and types the book name. The file is plaintext, and the confirm step says so.
- There is no unencrypted full-book export.
- Attachments export only with the encrypted backup copy, or one at a time while the book is open.

Import reads `.xlsx` and `.ods`.

The importer recognizes the household's current sheets by their headers (cards, cash, investments, retirement-and-policies, net-worth history, budget, tax payments). For each sheet it shows a column mapping, already filled where the header matches this spec, and the user confirms before any write.

Import rules that protect the data:

- Notes are copied verbatim. The card Score cell is the exception: it is a secret note, not an ordinary note.
- Fill colors are not imported. Owner color comes from the person.
- A dash or blank balance imports as unknown, not zero.
- Dates import as civil dates.
- Net-worth rows import as frozen snapshots (section 10).
- Card points become one loyalty program per card.
- The Score scratch column is stored as a secret note, with credit-score parsing only for an obvious FICO pattern.
- Passwords, full numbers, and CVVs import into secret fields.
- Rows the importer cannot classify are listed until the user assigns a kind or explicitly drops the row. A suggested kind is not written on its own. Nothing is dropped silently.
- Import writes nothing until every such row is classified or explicitly dropped. It then commits in one transaction. A failure rolls back and leaves no import rows. That attempt is not data.
- Re-running import is refused when the book already contains rows from a committed import, or records the user has saved. A rolled-back attempt does not trigger that refusal, and the user can run import again.

A short mapping report is stored in the book: source file name, import time, rows imported, rows skipped, and the unallocated amount per historical snapshot.

## 20. Out of scope

- A service run by the authors, and an account with the authors. The household's own container is in section 5.
- Peer-to-peer sync, shared cursors, and presence. Several devices connected to one container are in section 5.
- Bank aggregation, screen scraping, and automatic price or rate feeds.
- A formula language, pivot tables, or arbitrary cell formatting.
- A register of every purchase, envelope budgeting, or statement reconciliation line by line.
- Investment lots, cost basis, performance, or a positions blotter.
- Valuing points or miles.
- Filing taxes, or telling the user what they owe.
- Bill pay. The app stores the link and the amount. The user pays on the institution's site.
- Theme, illustration, and marketing pages. The implementation plan can treat visual design separately. The interaction rules in section 6 still bind it.
- A translated interface. English only at first. Names, notes, and institution text are Unicode, so Thai script in a name is fine.

## 21. Coverage against the current book

| Current surface | Where this spec puts it |
|---|---|
| Card issuer, owner, due day, limit, balance, checked, opened, pending auth, annual fee, notes, full number, expiration, CVV, autopay | Section 8, credit cards |
| Points on each card, including a future airline-miles pile | Section 16. The points cell displays and edits the linked program. The Balance cell is the debt |
| Signup-bonus and promo-rate notes, annual-fee total, utilization totals | Section 8 |
| Person colors and the joint / business split | Sections 4 and 6 |
| Checking and savings: rate, balance, checked, account number, routing, member number, username, password, URL, fee requirements, promos | Sections 7 and 8 |
| Direct-deposit setup per adult | Section 13, payroll splits |
| Brokerage, crypto venue, DeFi, foreign currency | Section 8. Foreign-currency bank accounts are cash accounts |
| Someone owes the household, expected refund | Section 8, receivable and expected inflow |
| IRAs, 401(k), rollover, pension, match notes | Sections 8 and 13 and 14 |
| 529s, prepaid tuition, and other kid accounts, with custodian and beneficiary | Section 8 |
| Social Security login | Section 8, benefits record |
| Life-insurance rows mixed into that sheet | Section 11 |
| Contribution room for a tax year | Section 14 |
| Net-worth history by cash, invested, retirement, loans | Section 10, including the unallocated plug |
| Real estate value | Section 9 |
| Monthly bills, income, after-bills, pay-from account, autopay, pay URLs | Section 13 |
| Employer, title, hired date, pay, work phone, work address, payroll and retirement URLs, deferral, match | Section 13 |
| Electricity provider switch date, rate, rate-lock end, water prepay | Section 13, services |
| HOA, property tax, homeowners and auto premium | Sections 9 and 11, shown on the budget |
| Card payoff amount and payoff date | Sections 8 and 13 |
| Estimated-tax schedule, payments, processor, confirmation, EFT, fee, quarterly due dates | Section 15 |
| Home and auto coverages, limits, deductibles, premium, renewal, policy number, agent email and phone | Section 11 |
| Vehicles, warranties, end dates, mileage caps | Section 12 |
| Driver license, passport, Global Entry / PASS ID, SSN | Sections 4 and 17 |
| Local encrypted storage on desktop. iOS and Android require a remote `caishen host`, usually the Podman or Docker container. A desktop can connect to that same host | Section 5 |
| Spreadsheet speed without spreadsheet bloat | Sections 3 and 6 |

## 22. What the implementation plan still decides

The plan is [specs/PLAN.md](PLAN.md). It records the license, the milestone order, the desktop-keychain decision, and the shell gate. This spec does not repeat those choices. The plan has to do these things:

- Pick one UI shell that satisfies section 6 and ships to all five platforms. Electron is excluded. A general spreadsheet component is excluded. Desktop links `mongreldb-kit` with the engine. iOS and Android link the remote-only client and do not link `mongreldb-core` or `mongreldb-query`. That split is closed.
- Prove Kit `create_encrypted` and `open_encrypted` write and read on Linux, macOS, and Windows before the desktop registers depend on it. An iOS or Android engine build is not part of the proof.
- Ship the container image. Document Podman first. The process is `caishen host`, not stock `mongreldb-server`. Include TLS in front of the loopback HTTP bind, and a passphrase and a bearer token that are not process arguments. The image does not start until that channel exists. Prove a phone build with no local engine, holding only the URL and the token, reads and writes a book the container has open. Confirm that build does not link `mongreldb-core` or `mongreldb-query`. Hosted backup is the open server handle: checkpoint, hold writes and compaction until the copy finishes, and write to a directory configured on that machine.
- Order the registers into a build. The balance-check loop (unlock, needs-review, edit balance, footer, today's snapshot) is the first loop that must work.
- Confirm the license.
- Decide whether desktop keychain unlock is in the first build. The spec allows it only as an opt-in. The phone token in the keychain is required, not optional.

Candidate shells that can do both halves are a Rust core with Tauri 2, and a Rust core beside Flutter. Desktop links the engine. The phone links the remote client. The plan picks the shell after the desktop encryption proof, not before.

## 23. Document check

Required headings in this file:

```
grep -E '^## ' specs/SPEC.md
```

The check passes when the headings include "Decisions", "The book", "Interaction", "Accounts", "Net worth", "Budget", "Tax payments", "Insurance", "Loyalty", "Coverage against the current book", and "What the implementation plan still decides".
