# CaiShen - Canonical English Fluent Catalog
# All other locales under locales/<bcp47>/caishen.ftl must match these exact
# message IDs and $variable sets (verified by scripts/check_locale_sync.py).

## App & Navigation
app-name = CaiShen
app-tagline = Your Encrypted Book
app-about-origin = CaiShen ("cash in") is the Chinese god of wealth - in Thai, ไฉ่ซิงเอี๊ย (Chai Sing Ia), เทพเจ้าแห่งโชคลาภ, the god of fortune.
nav-needs-review = Needs review
nav-agenda = Reminders
nav-register = Register
nav-net-worth = Net worth
nav-credit-cards = Credit cards
nav-bank-accounts = Bank accounts
nav-investments = Investments
nav-retirement = Retirement
nav-education = Education
nav-benefits = Benefits
nav-assets-property = Assets & property
nav-insurance = Insurance
nav-loans-property = Assets & property
nav-insurance-vehicles = Insurance
nav-cards-cash = Credit cards
nav-budget = Budget
nav-contributions = Contributions
nav-tax = Tax payments
nav-loyalty = Loyalty programs
nav-identity = Identity & credit scores
nav-backup-export = Backup & export
nav-about = About
nav-people = People
nav-settings = Settings
nav-lock = Lock book
nav-add-person = Add person
nav-add-account = Add account
nav-undo = Undo
nav-refresh = Refresh
book-status-unlocked = Unlocked: { $path }
book-status-today = Today: { $date } ({ $timeZone })
book-status-idle = Auto-lock: { $minutes } min
book-status-idle-never = Auto-lock: Never
book-status-reporting = Currency: { $currency }

## Unlock & Create Book Screen
auth-tab-unlock = Unlock book
auth-tab-create = Create new book
auth-book-path = Book location
auth-book-path-placeholder = /path/to/household.caishen
auth-book-create-path-hint = Picking a folder automatically adds a CaiShen subfolder - you can rename it before creating.
auth-recent-books-title = Recent books
auth-recent-book-remove-aria = Remove { $name } from recent books
auth-recent-remove = Remove from recent books
auth-recent-local = Local
auth-recent-hosted = Hosted
auth-recent-saved = Saved
auth-unlock-saved-book = Unlock with saved password
auth-forget-saved-book = Forget saved password
auth-unlock-remember-passphrase = Remember password in OS keyring
auth-hosted-connect-saved = Connect with saved token
auth-forget-saved-hosted = Forget saved token
auth-hosted-remember-token = Remember bearer token in OS keyring
auth-keyring-unavailable = The OS keyring is unavailable.
auth-browse-folder = Browse...
auth-browse-folder-aria = Choose book folder
auth-passphrase = Password
auth-passphrase-confirm = Confirm password
auth-passphrase-hint = At least 8 characters. Never written to the book.
auth-caps-lock-on = Caps Lock is on
auth-time-zone = Book time zone
auth-loss-warning = Choose a password you will not forget - there is no recovery path.
auth-loss-acknowledge = I understand that a lost password is a lost book and cannot be recovered.
auth-create-submit = Create encrypted book
auth-unlock-submit = Unlock book
auth-unlock-notice = Enter your password to unlock this encrypted book.
auth-creating = Creating book...
auth-unlocking = Unlocking...

## Lock & Privacy Curtain
lock-curtain-title = Book locked
lock-curtain-subtitle = The book is now locked.
lock-curtain-idle-reason = Locked automatically after { $minutes } minutes of inactivity.
lock-curtain-unlock-action = Enter password to unlock

## Themes (all 13 Grexa themes in selector order)
theme-system = Follow system
theme-light = Light
theme-dark = Dark
theme-oled-black = OLED Black
theme-gentle-gecko = Gentle Gecko
theme-black-knight = Black Knight
theme-diamond = Diamond
theme-dreams = Dreams
theme-paranoid = Paranoid
theme-red-velvet = Red Velvet
theme-subspace = Subspace
theme-tiefling = Tiefling
theme-vibes = Vibes

## Device Settings
settings-title = Display & language settings
settings-subtitle = Saved per device outside the encrypted book.
settings-theme = Theme
settings-language = Language
settings-language-system = Follow system
settings-language-en = English
settings-language-th = ไทย (Thai)
settings-high-contrast = High contrast
settings-high-contrast-help = Raises text contrast and strengthens grid borders across all themes.
settings-reduced-motion = Reduced motion
settings-reduced-motion-help = Disables animations and transitions immediately.
settings-density = Row density
settings-density-compact = Compact
settings-density-normal = Normal
settings-density-spacious = Spacious
settings-close = Close
settings-saved = Saved on this device.

## Staleness & Status Badges
staleness-fresh = Fresh
staleness-aging = Aging
staleness-stale = Stale
staleness-unknown = Unknown
balance-unknown-dash = -
badge-joint = Joint
badge-closed = Closed
badge-closed-on = Closed ({ $date })
badge-inactive-ended = Inactive (ended { $date })
badge-business = Business
badge-debt = Debt
status-filter-aria = Filter by account status
status-filter-policies-aria = Filter by policy status
status-filter-open = Open
status-filter-closed = Closed
status-filter-all = All
status-filter-active = Active
status-filter-inactive = Inactive
status-filter-empty-closed = No closed accounts.
status-filter-empty-closed-properties = No closed properties.
status-filter-empty-inactive-policies = No inactive policies.

## Needs-Review Screen
review-title = Needs review
review-subtitle = Stale or unknown balances as of { $today }.
review-empty = All balances are up to date.
review-count = { $count ->
    [one] { $count } account needs review
   *[other] { $count } accounts need review
  }
review-balance-label = Balance ({ $currency })
review-balance-placeholder = Blank clears to unknown
review-save = Save
review-confirm-unchanged = Confirm unchanged
review-clear-balance = Clear to unknown
review-mark-closed = Mark closed
review-reopen-account = Reopen
review-sheet-close = Close
review-sheet-reopen = Reopen
review-last-checked = Last checked: { $date }
review-never-checked = Never checked
review-saved-applied = Updated balance for { $name }.
review-saved-confirmed = Confirmed unchanged for { $name }.
review-saved-cleared = Cleared balance to unknown for { $name }.
review-saved-replay = Duplicate submission ignored; preserved balance for { $name }.
review-closed-success = Marked { $name } as closed.
review-reopened-success = Reopened { $name }.
review-select-all = Select all visible accounts
review-select-row = Select { $name }
review-bulk-selected = { $count } selected
review-bulk-confirm = Confirm selected unchanged
review-bulk-close = Mark selected closed
review-bulk-clear = Clear selection
review-bulk-confirmed-result = { $count ->
    [one] Confirmed { $count } account unchanged.
   *[other] Confirmed { $count } accounts unchanged.
  }
review-bulk-closed-result = { $count ->
    [one] Marked { $count } account as closed.
   *[other] Marked { $count } accounts as closed.
  }
review-bulk-partial-error = Completed { $succeeded }; { $failed } failed.
review-progress-summary = { $reviewed } reviewed · { $remaining } remaining
review-progress-complete = { $reviewed } reviewed · All caught up!
review-progress-aria = Review session progress
review-kbd-triage-hint = Tip: Enter saves & moves down · Shift+Enter saves & moves up · Up/Down jumps rows
review-staleness-filter-aria = Filter by balance staleness
review-kind-filter-aria = Filter by account type
review-filter-all = All
review-filter-empty = No accounts match the active review filters.
review-clear-filters = Clear filters
review-sort-aria = Sort accounts to review
review-sort-default = Default
review-sort-oldest = Oldest checked
review-sort-highest-balance = Highest balance
review-filter-has-login = Has login URL

## Register Grid & Controls
register-table-tools = Table tools
register-title = Register
register-all-accounts = All accounts
register-cards = Credit cards
register-investments = Investments
register-loans = Loans
register-include-entities = Include business entities
register-person-all = Everyone
global-person-filter-manage = Manage
global-person-filter-aria = Global person filter
global-person-filter-clear = Clear global person filter
global-person-filter-active-tooltip = Filtering all screens by { $name }
global-person-filter-ignored = Ignored
register-filter-field = Filter column
register-filter-none = No column filter
register-filter-value = Filter value
register-filter-value-placeholder = Filter rows...
register-filter-clear = Clear filters
register-quick-search-placeholder = Quick search accounts...
register-active-filters-reset = Clear filters
register-filter-chip-search = Search: "{ $query }"
register-filter-chip-owner = Owner: { $name }
register-filter-chip-tab = Tab: { $tab }
register-filter-chip-status = Status: { $status }
register-filter-chip-column = { $field }: { $value }
register-filter-chip-entities-hidden = Business entities hidden
register-filter-remove-chip = Remove filter: { $label }
register-columns-button = Columns
register-columns-title = Column layout (saved per device)
register-columns-move-left = Move left
register-columns-move-right = Move right
register-columns-reset = Reset layout
register-columns-width = Width (px)
register-col-resize-hint = Drag to resize, double-click to reset
col-layout-visible-count = { $visible } of { $total } visible
col-layout-search-placeholder = Filter columns...
col-layout-presets-label = Presets
col-layout-preset-all = Show all
col-layout-preset-compact = Compact
col-layout-preset-reconciliation = Reconciliation
col-layout-reset-width = Reset
col-layout-no-matches = No columns match your filter.
register-empty = No accounts match the current view.
register-empty-no-accounts = No accounts in this book yet. Add your first account to get started.
register-row-count = { $count ->
    [one] { $count } row
   *[other] { $count } rows
  }
register-sort-asc = Sorted ascending
register-sort-desc = Sorted descending
register-keyboard-hint = Arrows move · Enter edits · Tab moves · Esc cancels · Ctrl+Shift+O opens login · Ctrl+Z undoes
register-open-login = Open login
register-inspect-row = Details
register-invalid-money = Invalid money value. Kept in cell without writing.
register-invalid-money-multicell = Multi-cell paste is not allowed in a single money cell. Kept in cell without writing.
register-undo-success = Undid last edit on { $name }.
register-undo-empty = Nothing to undo in this session.
register-undo-mismatch = Undo refused: { $name } changed since your edit. Row refreshed.
register-undo-btn = Undo
register-undo-tooltip = Undo: { $label } (Ctrl+Z)
register-undo-tooltip-generic = Undo last edit (Ctrl+Z)

## Register Column Headers
col-name = Account
col-owners = Owner
col-kind = Kind
col-bucket = Bucket
col-balance = Balance
col-staleness = Status
col-last-checked = Last checked
col-credit-limit = Limit
col-utilization = Utilization
col-pending = Pending
col-annual-fee = Annual fee
col-due-day = Due day
col-close-day = Close day
col-last4 = Last 4
col-login = Login
col-notes = Notes

## Footer & Net-Worth Snapshot
footer-collapse-summary = Collapse register summary
footer-expand-summary = Expand register summary
footer-visible-total = Visible total
footer-household-total = Household total (unfiltered)
footer-person-share = { $person } attributed share
footer-excluded = { $count ->
    [one] { $count } excluded (unknown or missing quote)
   *[other] { $count } excluded (unknown or missing quote)
  }
footer-card-limit = Card limit total
footer-card-pending = Pending total
footer-card-annual-fee = Annual fee total
footer-card-utilization = Card utilization
footer-staleness-aria = Account freshness distribution
footer-staleness-fresh-count = Fresh { $count }
footer-staleness-aging-count = Aging { $count }
footer-staleness-stale-count = Stale { $count }
footer-staleness-unknown-count = Unknown { $count }
footer-review-gaps-btn = Review { $count } stale/unknown ->
snapshot-title = Today's net worth
snapshot-as-of = As of { $date }
snapshot-total = Net worth
snapshot-gaps = { $count ->
    [one] { $count } incomplete account
   *[other] { $count } incomplete accounts
  }
snapshot-none = No snapshot recorded yet.
snapshot-bucket-cash = Cash
snapshot-bucket-invested = Invested
snapshot-bucket-retirement = Retirement
snapshot-bucket-real-estate = Real estate
snapshot-bucket-other-asset = Other assets
snapshot-bucket-liability = Liabilities
snapshot-bucket-unallocated = Unallocated

## Row Detail Drawer & Secrets
detail-title = Account details
detail-close = Close details
detail-mark-closed = Mark closed
detail-reopen-account = Reopen account
detail-closed-success = Marked { $name } as closed.
detail-reopened-success = Reopened { $name }.
drawer-quick-balance-heading = Quick balance update
drawer-nav-prev = Previous account
drawer-nav-next = Next account
drawer-nav-prev-tooltip = Previous account (Alt+Up)
drawer-nav-next-tooltip = Next account (Alt+Down)
drawer-nav-position = { $current } / { $total }
drawer-quick-balance-placeholder = Enter balance (blank = unknown)
drawer-quick-balance-closed = Reopen this account to update its balance.
drawer-balance-updated = Updated balance for { $name }.
drawer-balance-confirmed = Confirmed balance unchanged for { $name }.
drawer-balance-invalid = Enter a valid number for this currency.
drawer-history-heading = Balance history
drawer-history-empty = No balance observations recorded yet.
drawer-history-loading = Loading balance history...
drawer-history-error = Could not load balance history.
drawer-history-col-date = Date
drawer-history-col-balance = Balance
drawer-history-col-change = Change
drawer-history-sparkline-label = Balance trend across { $count } observations
drawer-history-masked = Amounts hidden
drawer-history-show-more = Show more ({ $count })
drawer-history-show-less = Show less
detail-owners = Owners
detail-currency = Currency
detail-version = Version
detail-login-section = Login & credentials
drawer-add-login-url = Add login URL
detail-login-url = Login URL
detail-login-username = Username
detail-login-password = Password
detail-notes-section = Ordinary notes (searchable)
detail-notes-empty = No ordinary notes.
drawer-notes-edit = Edit
drawer-notes-add = Add notes
drawer-notes-placeholder = Add searchable notes for this account...
drawer-notes-unsaved = Unsaved changes
drawer-notes-saved = Saved notes for { $name }.
editor-save-cancel-hint = { $save } to save, Esc to cancel
drawer-copy-last4 = Copy last 4 digits
detail-edit-account-number = Edit account number
drawer-copy-account-number = Copy account number
copy-full-card-number = Copy full card number
last4-copy-pill-title = Copy last 4 digits ({ $last4 })
account-number-copy-pill-title = Copy account number ({ $number })
drawer-copy-username = Copy login username
drawer-copy-url = Copy login URL
drawer-copied-inline = Copied
drawer-copied-last4 = Copied last 4 digits.
drawer-copied-account-number = Copied account number.
drawer-copied-username = Copied login username.
drawer-copied-url = Copied login URL.
drawer-copy-failed = Could not copy to clipboard.
drawer-status-open = Open
drawer-status-closed-on = Closed · { $date }
drawer-excluded-nw-badge = Excluded from net worth
drawer-files-chip = Files ({ $count })
detail-secret-note-section = Secret note (excluded from search)
detail-secret-note-present = Secret note stored on this account.
detail-secret-note-empty = No secret note.
secret-masked = ••••••••
secret-reveal = Reveal
secret-hide = Hide
secret-copy = Copy
secret-copied-auto-clear = Secret copied. Clipboard will clear automatically in { $seconds } seconds.
secret-copied-manual-clear = Secret copied. This system cannot clear the clipboard automatically after { $seconds } seconds - please clear it manually.
secret-clipboard-clears-in = Clears in { $seconds }s
secret-reveal-hides-in = Hides in { $seconds }s
secret-copy-failed = Could not copy secret to the clipboard.

## Search Bar
search-placeholder = Search names, institutions, notes, or last 4...
search-label = Search book (non-secret fields only)
search-clear = Clear search
search-clear-label = Clear search
search-no-results = No non-secret matches for "{ $query }".
search-result-count = { $count ->
    [one] { $count } match
   *[other] { $count } matches
  }
search-total-results = { $count ->
    [one] { $count } result
   *[other] { $count } results
  }
search-filter-tables-aria = Filter search results by section
search-filter-table-all = All
search-summary-matches = { $count ->
    [one] { $count } match
   *[other] { $count } matches
  }
search-summary-matches-groups = { $count ->
    [one] { $count } match across { $groups } sections
   *[other] { $count } matches across { $groups } sections
  }
search-table-person = Person
search-table-institution = Institution
search-table-account = Account
search-table-login = Login
search-recent-heading = Recent searches
search-recent-clear = Clear
search-hit-inspect = Details

## Dialogs: Add Person & Add Account
dialog-cancel = Cancel
dialog-save = Save
dialog-person-title = Add person
dialog-person-legal-name = Legal name
dialog-person-preferred-name = Preferred name
dialog-person-kind = Kind
dialog-person-relationship = Relationship (optional)
dialog-person-color = Owner accent color
person-kind-adult = Adult
person-kind-minor = Minor
person-kind-entity = Entity
dialog-account-title = Add account or card
dialog-account-name = Account name
dialog-account-kind = Kind
dialog-account-subtype = Subtype (optional)
dialog-account-primary-owner = Primary owner
dialog-account-additional-owners = Joint owners (optional)
dialog-account-currency = Currency
dialog-account-bucket = Bucket
dialog-account-credit-limit = Credit limit (optional)
dialog-account-annual-fee = Annual fee (optional)
dialog-account-due-day = Payment due day (1-31)
dialog-account-close-day = Statement close day (1-31)
dialog-account-last4 = Last 4 digits (non-secret)
dialog-account-login-url = Login URL (https://...)
dialog-account-login-username = Login username
dialog-account-notes = Ordinary notes (searchable)
dialog-account-secret-note = Secret note (excluded from search)
dialog-account-business = Business account
dialog-account-need-person = Add a person before creating an account.

## Canonical Account Kinds & Buckets
kind-checking = Checking
kind-savings = Savings
kind-cash = Cash
kind-gift-card = Gift card
kind-credit-card = Credit card
kind-debit-card = Debit card
kind-brokerage = Brokerage
kind-crypto-exchange = Crypto exchange
kind-crypto-wallet = Crypto wallet
kind-receivable = Receivable
kind-expected-inflow = Expected inflow
kind-other-asset = Other asset
kind-retirement = Retirement
kind-education = Education
kind-loan = Loan
bucket-cash = Cash
bucket-invested = Invested
bucket-retirement = Retirement
bucket-real-estate = Real estate
bucket-other-asset = Other asset
bucket-liability = Liability

## Structured IPC Errors
error-empty = Password cannot be empty.
error-too-short = Password must be at least 8 characters.
error-mismatch = Password entries do not match.
error-loss-not-acknowledged = You must acknowledge that a lost password is a lost book.
error-wrong-passphrase = Password rejected or the book could not be decrypted.
error-locked = The book is locked. Unlock it to continue.
error-book-busy = This book directory is already open in another process.
error-directory-not-empty = That folder is not empty. Choose an empty folder or a new subfolder name to create a book.
error-conflict = This record changed before your save. Review the refreshed row and retry.
error-person-in-use = This person cannot be deleted while records still reference them.
error-secret-field-not-filterable = Secret columns cannot be filtered or sorted.
error-invalid-constraint = One or more field values failed validation.
error-invalid-money = Enter a valid monetary amount.
error-money-overflow = Amount exceeds the supported integer range.
error-bad-ratio = Invalid ratio or ownership share weights.
error-invalid-url = Login URL must start with https:// or http://.
error-not-found = Requested record was not found.
error-migration = Book schema migration failed.
error-internal = An unexpected internal error occurred.
error-unknown = Operation failed ({ $code }).

## Investments & Quotes
inv-title = Investments
inv-subtitle = Track brokerages, crypto, receivables, expected inflows, and manual exchange quotes.
inv-empty = No investment accounts in this view.
inv-col-native-balance = Native balance
inv-col-converted-balance = Converted ({ $currency })
inv-col-detail = Details
inv-missing-quote = Missing quote (excluded)
inv-inflow-status-open = Open (counts)
inv-inflow-status-received = Received (excluded)
inv-counterparty-label = Counterparty
inv-counterparty-placeholder = Person or organization name
inv-counterparty-save = Save counterparty
inv-counterparty-saved = Saved counterparty for { $name }.
inv-inflow-reason = Reason
inv-inflow-tax-year = Tax year
inv-inflow-status = Inflow status
inv-inflow-received-on = Received date (YYYY-MM-DD)
inv-inflow-save = Save inflow
inv-inflow-saved = Updated expected inflow for { $name }.
inv-currencies-title = Currencies & user-defined units
inv-currency-code = Unit / currency code
inv-currency-scale = Decimal scale
inv-currency-save = Register unit
inv-currency-saved = Registered unit { $code } (scale { $scale }).
inv-quotes-title = Manual exchange quotes
inv-quotes-subtitle = Quotes are manual only; saved snapshots preserve the quote rate they used.
inv-quotes-empty = No manual quotes recorded yet.
inv-quote-base = Base unit
inv-quote-currency = Quote currency
inv-quote-rate = Rate (1 base in quote currency)
inv-quote-as-of = Quote date (YYYY-MM-DD)
inv-quote-add = Add quote
inv-quote-delete = Delete
inv-quote-added = Added quote { $base } → { $quote } ({ $rate }) as of { $date }.
inv-quote-deleted = Deleted quote.
quotes-age-today = Today
quotes-age-days = { $days }d ago
quotes-age-stale-days = { $days }d ago · Stale
quotes-stale-summary = { $count ->
    [one] { $count } stale FX quote (>30d)
   *[other] { $count } stale FX quotes (>30d)
  }
quotes-converter-title = Quick converter
quotes-converter-amount = Amount
quotes-converter-pair = Currency pair
quotes-converter-result = Converted amount
quotes-rate-preview = Preview: { $baseAmount } = { $quoteAmount }
inv-quote-rate-invalid = Enter a positive decimal rate (e.g. 0.03 or 60000).
inv-fx-checking-note = Foreign-currency bank accounts are kind Checking (Cash bucket), not Investments.

## Retirement, Education & Benefits
ret-title = Retirement
ret-subtitle = Manage retirement accounts, custodians, beneficiaries, custom subtypes, and sign-up bonuses.
ret-empty = No retirement accounts in this view.
ret-education-bucket-note = Education accounts default to the Retirement bucket so snapshots stay comparable to historical totals.
ret-room-rule-note = Employee contribution room applies strictly to the primary owner; custodians and beneficiaries do not consume room.
ret-subtype = Subtype
ret-custodian = Custodian
ret-custodian-none = None
ret-employer-contrib = Accepts employer contributions
ret-employer-yes = Employer contributions allowed
ret-employer-no = Employee only
ret-ytd-employee = YTD employee contributions
ret-shared-room = Primary owner remaining room
ret-room-not-set = No limit set
ret-account-number = Account number (secret)
ret-account-number-input = Set or update account number
ret-account-number-clear = Clear stored account number
ret-detail-save = Save details
ret-detail-saved = Updated retirement/education details for { $name }.
ret-beneficiaries-title = Beneficiaries
ret-beneficiaries-empty = No beneficiaries recorded.
ret-beneficiary-person = Beneficiary
ret-beneficiary-percent = Share (%)
ret-beneficiary-add = Add beneficiary
ret-beneficiary-remove = Remove
ret-beneficiaries-save = Save beneficiaries
ret-beneficiaries-saved = Updated beneficiaries for { $name }.
ret-beneficiaries-tier-primary = Primary
ret-beneficiaries-tier-contingent = Contingent
ret-beneficiaries-progress-complete = Complete (100%)
ret-beneficiaries-progress-under = { $allocated } allocated ({ $remaining } remaining)
ret-beneficiaries-progress-over = { $allocated } allocated (exceeds 100% by { $excess })
ret-beneficiary-fill-remaining = Fill remaining ({ $remaining })
ret-beneficiary-added-toast = Beneficiary row added. Save to apply changes.
ret-beneficiary-removed-toast = Beneficiary row removed. Save to apply changes.
ret-subtypes-title = Custom subtypes
ret-subtypes-manage = Manage subtypes
ret-subtype-kind = Account kind
ret-subtype-code = Subtype code
ret-subtype-label = Subtype label
ret-subtype-add = Add subtype
ret-subtype-added = Added subtype { $label } ({ $code }).
ret-benefits-title = Benefits records (no balance)
ret-benefits-subtitle = Social Security and similar benefit records carry no balance and never enter net worth.
ret-benefits-empty = No benefits records yet.
ret-benefits-person = Person
ret-benefits-program = Program name
ret-benefits-login-url = Portal URL (optional)
ret-benefits-login-user = Portal username (optional)
ret-benefits-notes = Notes (optional)
ret-benefits-add = Add benefits record
ret-benefits-edit = Edit
ret-benefits-save = Save changes
ret-benefits-delete = Delete
ret-benefits-saved = Saved benefits record { $name }.
ret-benefits-deleted = Deleted benefits record.

## Loans & Property
lp-title = Assets & property
lp-subtitle = Track properties, vehicles, loans, payoff plans, valuations, warranties, and computed property equity.
lp-tab-loans = Loans
lp-tab-property = Properties
lp-equity-note = Equity is computed as Value minus Linked Loan and is not a stored bucket; net worth includes property value in Real estate and the linked loan in Liabilities.
lp-loans-empty = No loan accounts in this view.
lp-loan-rate = Interest rate (%)
lp-loan-payment = Payment amount
lp-loan-cadence = Payment cadence
lp-loan-next-due = Next due date (YYYY-MM-DD)
lp-loan-original = Original amount
lp-loan-payoff-section = Payoff plan
lp-loan-payoff-amount = Payoff payment
lp-loan-payoff-cadence = Payoff cadence
lp-loan-payoff-target = Payoff target date (YYYY-MM-DD)
lp-loan-linked-property = Linked property
lp-loan-linked-none = None
lp-loan-save-detail = Save loan details
lp-loan-detail-saved = Updated loan details for { $name }.
lp-loan-subtype-mortgage = Mortgage
lp-loan-subtype-auto = Auto loan
lp-loan-subtype-student = Student loan
lp-loan-subtype-personal = Personal loan
lp-loan-subtype-other = Other loan
cadence-weekly = Weekly
cadence-biweekly = Biweekly
cadence-semimonthly = Semimonthly
cadence-monthly = Monthly
cadence-quarterly = Quarterly
cadence-annual = Annual
lp-prop-empty = No properties in this view.
lp-prop-add-title = Add property
lp-prop-edit-title = Edit property
lp-prop-nickname = Nickname
lp-prop-kind = Property kind
prop-kind-primary-residence = Primary residence
prop-kind-rental = Rental
prop-kind-land = Land
prop-kind-other = Other
lp-prop-street = Street
lp-prop-locality = City / locality
lp-prop-region = State / region
lp-prop-postal = Postal code
lp-prop-country = Country
lp-prop-acquired-on = Acquired on (YYYY-MM-DD)
lp-prop-closed-on = Closed / sold on (YYYY-MM-DD)
lp-prop-value-basis = Value basis
lp-prop-hoa-amount = HOA dues
lp-prop-hoa-cadence = HOA cadence
lp-prop-tax-amount = Property tax
lp-prop-tax-cadence = Tax cadence
lp-prop-linked-loan = Linked loan
lp-prop-counts-nw = Counts toward net worth
lp-prop-value-label = Property value
lp-prop-linked-loan-balance = Linked loan balance
lp-prop-equity-label = Equity (computed)
lp-prop-value-placeholder = Blank clears to unknown
lp-prop-save-value = Save value
lp-update-value = Update value
lp-prop-clear-value = Clear value
lp-prop-value-saved = Updated value for { $name }.
lp-prop-value-cleared = Cleared value to unknown for { $name }.
lp-prop-created = Added property { $name }.
lp-prop-updated = Updated property { $name }.
lp-prop-footer-value = Visible property value
lp-prop-footer-loans = Linked loan total
lp-prop-footer-equity = Computed equity total
lp-prop-footer-household-value = Household value (unfiltered)
lp-prop-edit-btn = Edit

## Net Worth
nw-title = Net worth
nw-subtitle = Live bucket totals, historical snapshots, and stacked-bucket net-worth chart.
nw-filter-household = Household (full)
nw-filter-note = Person view uses ownership shares; stored snapshots always stay household snapshots.
nw-include-entities = Include business entities
nw-save-entities-default = Save as book default
nw-entities-default-saved = Updated book default for business entities.
nw-snapshot-now = Snapshot now
nw-snapshot-created = Recorded household snapshot for { $date }.
nw-snapshot-revised = Revised snapshot for { $date } from current accounts.
nw-snapshot-deleted = Deleted snapshot for { $date }.
nw-live-heading = Live net worth ({ $date })
nw-live-scope-household = Household view
nw-live-scope-filtered = Filtered household view
nw-live-scope-person = { $person } attributed share
nw-chart-title = Net worth history (stacked buckets & total)
nw-chart-empty = Take a snapshot to plot net-worth history. Days without snapshots are not invented.
nw-chart-total-series = Net worth total
nw-history-title = Stored household snapshots
nw-history-empty = No stored snapshots yet.
nw-origin-computed = Computed
nw-origin-imported = Imported
nw-badge-revised = Revised
nw-badge-entities-on = Entities included
nw-badge-entities-off = Entities excluded
nw-action-revise = Revise
nw-action-delete = Delete
nw-gaps-title = Incomplete & excluded items
nw-gaps-empty = All contributing accounts and properties have known balances and quotes.
nw-gap-reason-unknown = Unknown balance
nw-gap-reason-missing-quote = Missing quote
nw-gap-item-account = Account #{ $id }
nw-gap-item-property = Property #{ $id }

## Insurance & Vehicles
lp-prop-linked-policy = Linked home policy
iv-title = Insurance
iv-subtitle = Track insurance policies, coverages, beneficiaries, renewals, and cash values.
iv-tab-policies = Insurance policies
iv-tab-vehicles = Vehicles
iv-policies-empty = No insurance policies recorded yet.
iv-policy-add-title = Add insurance policy
iv-policy-edit-title = Edit insurance policy
iv-policy-type = Policy type
iv-policy-carrier = Carrier
iv-policy-number = Policy number (secret)
iv-policy-number-input = Set or update policy number
iv-policy-number-clear = Clear stored policy number
iv-policy-term-start = Term start (YYYY-MM-DD)
iv-policy-term-end = Term end (YYYY-MM-DD)
iv-policy-renewal = Renewal date (YYYY-MM-DD)
iv-policy-premium = Premium amount
iv-policy-cadence = Premium cadence
iv-policy-next-premium = Next premium date (YYYY-MM-DD)
iv-policy-autopay = Autopay enabled
iv-policy-no-autopay-warning = No autopay warning (manual payment required)
iv-policy-no-autopay-badge = No autopay (manual pay)
iv-policy-pay-from = Pay-from account
iv-policy-agent-name = Agent name
iv-policy-agent-email = Agent email
iv-policy-agent-phone = Agent phone
iv-policy-agent-company = Agent company
iv-policy-linked-property = Linked property
iv-policy-linked-vehicles = Covered vehicles
iv-policy-death-benefit = Death benefit (excluded from net worth)
iv-policy-death-benefit-note = Excluded from net worth
iv-policy-cash-value = Cash value
iv-policy-cash-value-counts = Count cash value toward net worth (only after entered)
iv-policy-cash-value-save = Save cash value
iv-policy-cash-value-saved = Updated cash value for { $name }.
iv-policy-coverages-title = Coverages
iv-policy-coverages-empty = No coverages recorded.
iv-policy-coverage-name = Coverage name
iv-policy-coverage-limit = Limit
iv-policy-coverage-deductible = Deductible
iv-policy-coverage-alloc = Premium allocation
iv-policy-coverage-vehicle = Vehicle (optional)
iv-policy-coverage-add = Add coverage
iv-policy-coverage-save = Save coverages
iv-policy-coverage-saved = Updated coverages for { $name }.
iv-policy-created = Added policy { $name }.
iv-policy-updated = Updated policy { $name }.
iv-policy-deleted = Deleted policy.
iv-vehicles-empty = No vehicles recorded yet.
iv-vehicle-add-title = Add vehicle
iv-vehicle-edit-title = Edit vehicle
iv-vehicle-nickname = Nickname
iv-vehicle-year = Year
iv-vehicle-make = Make
iv-vehicle-model = Model
iv-vehicle-vin = VIN (secret)
iv-vehicle-vin-input = Set or update VIN
iv-vehicle-vin-last = VIN last chars (searchable)
iv-vehicle-vin-clear = Clear stored VIN
iv-vehicle-plate = License plate
iv-vehicle-plate-region = Plate region
iv-vehicle-counts-nw = Count vehicle value in net worth (default off)
iv-vehicle-value-excluded-note = Excluded from net worth by default
iv-vehicle-odometer-title = Current odometer
iv-vehicle-odometer-miles = Odometer miles
iv-vehicle-odometer-date = Reading date (YYYY-MM-DD)
iv-vehicle-odometer-add = Record odometer
iv-vehicle-odometer-saved = Recorded odometer reading for { $name }.
iv-vehicle-value-label = Vehicle value
iv-vehicle-value-saved = Updated value for { $name }.
iv-vehicle-warranties-title = Warranties
iv-vehicle-warranties-empty = No warranties recorded.
iv-vehicle-warranty-name = Warranty name
iv-vehicle-warranty-end = End date (YYYY-MM-DD)
iv-vehicle-warranty-cap = Mileage cap
iv-vehicle-warranty-remaining = Remaining: { $miles } mi
iv-vehicle-warranty-add = Add warranty
iv-vehicle-warranty-save = Save warranties
iv-vehicle-warranty-saved = Updated warranties for { $name }.
iv-vehicle-created = Added vehicle { $name }.
iv-vehicle-updated = Updated vehicle { $name }.
iv-vehicle-deleted = Deleted vehicle.

## Cards & Cash Accounts
cc-title = Cards & cash accounts
cc-subtitle = Manage card secrets, sign-up bonuses, payoff plans, reward rules, and cash account terms.
cc-tab-cards = Cards
cc-tab-cash = Cash accounts
cc-cards-empty = No credit or debit cards in this book yet. Add a card account to track extras.
cc-cash-empty = No cash accounts in this book yet. Add a checking, savings, cash, or gift card account to track extras.
cc-bonus-urgent-badge = Sign-up bonus due in { $days }d
cc-bonus-urgent-today = Sign-up bonus deadline today
cc-bonus-progress = Spend: { $soFar } / { $required }
cc-bonus-deadline-label = Deadline: { $date }
cc-bonus-reward-label = Reward: { $reward }
cc-bonus-status-unknown = Unknown
cc-bonus-status-in-progress = In progress
cc-bonus-status-met = Met
cc-bonus-status-posted = Posted
cc-bonus-status-expired = Expired
cc-bonus-status-not-applicable = Not applicable
cc-autopay-none = None
cc-autopay-minimum = Minimum due
cc-autopay-statement = Statement balance
cc-autopay-fixed = Fixed amount
cc-secrets-title = Card secrets
cc-secret-full-number = Full card number (secret)
cc-secret-expiration = Expiration (secret)
cc-secret-cvv = CVV (secret)
cc-secret-pin = PIN (secret)
cc-input-full-number = Set or update full card number
cc-clear-full-number = Clear stored card number
cc-input-expiration = Set or update expiration (MM/YY)
cc-clear-expiration = Clear stored expiration
cc-input-cvv = Set or update CVV
cc-clear-cvv = Clear stored CVV
cc-input-pin = Set or update PIN
cc-clear-pin = Clear stored PIN
cc-card-network = Network
cc-card-product = Product
cc-card-annual-fee-due = Annual fee due (YYYY-MM-DD)
cc-card-promo-apr-ends = Promo APR ends (YYYY-MM-DD)
cc-card-payoff-title = Payoff plan
cc-card-payoff-amount = Payoff payment amount
cc-card-payoff-cadence = Payoff cadence
cc-card-payoff-target = Payoff target date (YYYY-MM-DD)
cc-card-bonus-title = Sign-up bonus
cc-card-bonus-status = Sign-up bonus status
cc-card-bonus-spend-required = Required spend
cc-card-bonus-spend-so-far = Spend so far
cc-card-bonus-deadline = Bonus deadline (YYYY-MM-DD)
cc-card-bonus-reward = Bonus reward
cc-card-autopay-kind = Autopay mode
cc-card-autopay-day = Autopay day (1-31)
cc-card-pay-from = Pay-from account
cc-card-debit-draws-from = Debit draws from account
cc-card-edit-extras = Edit card extras
cc-card-save-extras = Save card extras
cc-card-extras-saved = Updated card extras for { $name }.
card-extras-saved-toast = Saved card extras for { $name }.
extras-edit-cancel = Cancel
cc-prior-products-title = Prior product history
cc-prior-products-empty = No product changes recorded.
cc-prior-changed-on = Changed on (YYYY-MM-DD)
cc-prior-name = Prior product name
cc-prior-add = Add prior product
cc-prior-save = Save prior products
cc-prior-saved = Updated prior product history for { $name }.
cc-auth-users-title = Authorized users
cc-auth-users-empty = No authorized users assigned.
cc-auth-users-save = Save authorized users
cc-auth-users-saved = Updated authorized users for { $name }.
cc-rewards-title = Reward rules
cc-rewards-empty = No reward rules recorded.
cc-reward-category = Reward category
cc-reward-rate = Rate (%)
cc-reward-cap = Spend cap
cc-reward-ends-on = Ends on (YYYY-MM-DD)
cc-reward-add = Add reward rule
cc-reward-save = Save reward rules
cc-reward-saved = Updated reward rules for { $name }.
cc-cash-apy = APY (%)
cc-cash-routing = Routing number
cc-cash-account-number = Account number (secret)
cc-cash-account-number-input = Set or update account number
cc-cash-account-number-clear = Clear stored account number
cc-cash-member-number = Member number (secret)
cc-cash-member-number-input = Set or update member number
cc-cash-member-number-clear = Clear stored member number
cc-cash-min-balance-waive = Minimum balance to waive fee
cc-cash-monthly-fee = Monthly fee
cc-cash-fee-waived-when = Fee waived when
cc-cash-direct-deposit = Direct deposit requirement
cc-cash-overdraft-limit = Overdraft limit
cc-cash-promo-text = Promo details
cc-cash-promo-ends = Promo ends (YYYY-MM-DD)
cc-cash-atm-rebate = ATM fee rebate
cc-cash-edit-extras = Edit bank extras
cc-cash-save-extras = Save cash extras
cc-cash-extras-saved = Updated cash account extras for { $name }.
bank-extras-saved-toast = Saved bank extras for { $name }.

## Budget
bgt-title = Budget
bgt-subtitle = Monthly bills, income, spending, payroll splits, housing facts, and services.
bgt-prev-month = Previous month
bgt-next-month = Next month
bgt-year-label = Year
bgt-month-label = Month
bgt-period-range = { $start } - { $end }
bgt-tab-bills = Bills
bgt-tab-income = Income & employment
bgt-tab-services = Utilities & providers
bgt-tab-facts = Facts & links
bgt-headline-income = Income
bgt-headline-bills = Bills
bgt-headline-after-bills = After bills
bgt-headline-spending = Spending
bgt-headline-spending-note = Excludes debt paydown and transfers
bgt-headline-after-spending = After spending
bgt-annualized-title = Annualized view (monthly × 12)
bgt-annualized-income = Annualized income
bgt-annualized-bills = Annualized bills
bgt-annualized-after-bills = Annualized after bills
bgt-annualized-spending = Annualized spending
bgt-stated-income-label = Stated annual after-tax income
bgt-stated-income-edit = Edit stated annual after-tax income
bgt-stated-income-not-set = Not set
bgt-stated-income-note = Kept separate from annualized income; neither overwrites the other.
bgt-stated-income-save = Save stated income
bgt-stated-income-saved = Updated stated annual after-tax income.
bgt-cadence-yearly = Yearly
bgt-cadence-times-per-year = Times per year
bgt-amount-kind-fixed = Fixed
bgt-amount-kind-average = Average
bgt-amount-kind-estimate = Estimate
bgt-due-rule-day-of-month = Day of month
bgt-due-rule-date = Specific date
bgt-due-rule-prepaid-through = Prepaid through
bgt-tag-debt-paydown = Debt paydown
bgt-tag-transfer = Transfer
bgt-link-kind-loan = Loan
bgt-link-kind-policy = Insurance policy
bgt-link-kind-property-hoa = Property HOA
bgt-link-kind-property-tax = Property tax
bgt-link-kind-service = Service / utility
bgt-link-kind-tax-year = Tax year
bgt-link-kind-card-payoff = Card payoff plan
bgt-link-kind-retirement-education = Retirement / education
bgt-pay-basis-gross = Gross
bgt-pay-basis-net = Net
bgt-split-kind-percent = Percent (%)
bgt-split-kind-fixed = Fixed amount
bgt-split-kind-remainder = Deposit the rest
bgt-lines-empty = No budget lines yet.
bgt-line-add-title = Add budget line
bgt-line-edit-title = Edit budget line
bgt-line-name = Line name
bgt-line-amount = Amount
bgt-line-amount-kind = Amount type
bgt-line-cadence = Cadence
bgt-line-times-per-year = Times per year (1-366)
bgt-line-category = Category
bgt-line-tag = Tag
bgt-line-included = Included in totals
bgt-line-badge-excluded = Excluded from totals
bgt-line-due-rule = Due rule
bgt-line-due-day = Due day (1-31)
bgt-line-due-date = Due date (YYYY-MM-DD)
bgt-line-prepaid-through = Prepaid through (YYYY-MM-DD)
bgt-line-prepaid-skip-badge = Prepaid through { $date } (0 this month)
bgt-line-autopay = Autopay enabled
bgt-line-pay-from = Pay-from account
bgt-line-url = Bill URL
bgt-line-link-kind = Linked source type
bgt-line-linked-account = Linked account
bgt-line-linked-property = Linked property
bgt-line-linked-service = Linked service
bgt-line-linked-policies = Linked policies
bgt-line-linked-tax-year = Linked tax year
bgt-line-monthly-share = Monthly share
bgt-line-effective-monthly = Effective this month
bgt-line-payoff-target-live = Payoff target (from linked account): { $date }
bgt-line-source-differs = Linked source differs ({ $sourceLabel }): source { $sourceMonthly }/mo vs line { $lineMonthly }/mo
bgt-line-copy-source = Copy from source
bgt-line-copied-source = Copied amount and cadence from linked source for { $name }.
bgt-line-created = Added budget line { $name }.
bgt-line-updated = Updated budget line { $name }.
bgt-line-deleted = Deleted budget line.
bgt-emp-title = Employment
bgt-emp-empty = No employment records yet.
bgt-employment-person-empty = No employment records for this person.
bgt-emp-add-title = Add employment
bgt-emp-edit-title = Edit employment
bgt-emp-person = Person
bgt-emp-employer = Employer
bgt-emp-job-title = Job title
bgt-emp-hired-on = Hired on (YYYY-MM-DD)
bgt-emp-ended-on = Ended on (YYYY-MM-DD)
bgt-emp-work-phone = Work phone
bgt-emp-work-address = Work address
bgt-emp-pay-amount = Pay amount
bgt-emp-pay-cadence = Pay cadence
bgt-emp-pay-basis = Pay basis
bgt-emp-payroll-url = Payroll portal URL
bgt-emp-ret-url = Retirement plan URL
bgt-emp-deferral = Employee deferral (%)
bgt-emp-ret-account = Retirement account
bgt-emp-match-desc = Employer match description
bgt-emp-match-pct = Employer match (%)
bgt-emp-match-cap = Annual match cap
bgt-emp-inactive-month = Not active this month
bgt-emp-created = Added employment at { $name }.
bgt-emp-updated = Updated employment at { $name }.
bgt-emp-deleted = Deleted employment record.
bgt-splits-title = Payroll deposit splits
bgt-splits-empty = No payroll deposit splits configured.
bgt-split-account = Deposit account
bgt-split-kind = Split type
bgt-split-value = Amount or %
bgt-split-add = Add deposit split
bgt-split-save = Save splits
bgt-split-saved = Updated payroll splits for { $name }.
bgt-split-up = Up
bgt-split-down = Down
bgt-inc-title = Non-paycheck income
bgt-inc-empty = No non-paycheck income lines yet.
bgt-income-person-empty = No income lines for this person.
bgt-household-scope = Bills and summary totals cover the whole household. Income and employment are filtered by person.
bgt-inc-add-title = Add income line
bgt-inc-edit-title = Edit income line
bgt-inc-name = Income name
bgt-inc-person = Person (optional)
bgt-inc-created = Added income line { $name }.
bgt-inc-updated = Updated income line { $name }.
bgt-inc-deleted = Deleted income line.
bgt-svc-title = Services & utilities
bgt-svc-empty = No services or utilities recorded yet.
bgt-svc-add-title = Add service / utility
bgt-svc-edit-title = Edit service / utility
bgt-svc-name = Service name
bgt-svc-provider = Provider
bgt-svc-account-number = Account number (secret)
bgt-svc-account-number-input = Set or update account number
bgt-svc-account-number-clear = Clear stored account number
bgt-svc-address = Service address
bgt-svc-property = Linked property
bgt-svc-started-on = Started on (YYYY-MM-DD)
bgt-svc-rate-text = Rate summary
bgt-svc-rate-detail = Rate detail
bgt-svc-rate-numeric = Numeric rate (%)
bgt-svc-rate-lock-ends = Rate lock ends (YYYY-MM-DD)
bgt-svc-autopay-day = Autopay day (1-31)
bgt-svc-url = Service URL
bgt-svc-created = Added service { $name }.
bgt-svc-updated = Updated service { $name }.
bgt-svc-deleted = Deleted service.
bgt-housing-title = Housing facts (read-only from properties & policies)
bgt-housing-empty = No properties recorded yet.
bgt-housing-hoa = HOA
bgt-housing-tax = Property tax
bgt-housing-policy = Home insurance
bgt-contrib-title = Tax-advantaged contributions (planned monthly)
bgt-contrib-empty = No retirement or education accounts recorded yet.
bgt-contrib-planned = Planned monthly
bgt-contrib-ytd = YTD employee
bgt-contrib-limit = Annual limit
bgt-contrib-room = Remaining room
bgt-contrib-over-limit = Over limit
bgt-links-title = Budget links
bgt-links-empty = No URLs attached to budget lines, employments, or services.
bgt-link-open = Open link
bgt-per-month = { $amount }/mo

## Contributions & Limits
ctr-title = Contributions
ctr-subtitle = Track employee, employer, and rollover postings against shared annual owner-subtype limits.
ctr-tax-year = Tax year
ctr-prev-year = Previous year
ctr-next-year = Next year
ctr-seed-starter = Load starter US limits
ctr-seed-done = Loaded { $count } starter US limits for { $year }.
ctr-seed-none = All starter US limits for { $year } were already present.
ctr-starter-notice-title = Check these numbers
ctr-starter-notice-body = Starter US contribution limits are editable reference data, not tax or financial advice. Review and adjust them for your age, filing status, and current IRS rules.
ctr-starter-notice-dismiss = Dismiss notice
ctr-tab-rooms = Dashboard
ctr-tab-limits = Limits
ctr-tab-entries = Entries
ctr-rooms-empty = No retirement or education accounts or limits for this tax year yet.
ctr-room-employee-used = Employee used
ctr-room-employer-total = Employer (does not consume room)
ctr-room-rollover-total = Rollover (does not consume room)
ctr-room-limit = Annual limit
ctr-room-limit-none = No limit set
ctr-room-remaining = Shared remaining room
ctr-room-percent-used = { $percent } used
ctr-room-accounts-heading = Accounts sharing this owner-subtype room
ctr-room-account-ytd = Employee: { $employee } · Employer: { $employer } · Rollover: { $rollover }
ctr-warn-over-limit = Over annual limit
ctr-warn-at-100 = 100% of annual limit reached
ctr-warn-at-90 = 90%+ of annual limit used
ctr-badge-seeded = Starter US limit
ctr-limits-empty = No contribution limits configured for { $year }.
ctr-limit-add-title = Add or update annual limit
ctr-limit-person = Owner
ctr-limit-subtype = Account subtype
ctr-limit-amount = Annual limit amount
ctr-limit-note = Note
ctr-limit-save = Save limit
ctr-limit-saved = Saved { $year } limit for { $person } ({ $subtype }).
ctr-limit-deleted = Deleted contribution limit.
ctr-entries-empty = No contribution entries recorded for { $year }.
ctr-entry-add-title = Record contribution
ctr-entry-edit-title = Edit contribution
ctr-entry-account = Retirement / education account
ctr-entry-date = Contribution date (YYYY-MM-DD)
ctr-entry-tax-year = Tax year
ctr-entry-amount = Amount
ctr-entry-source = Source
ctr-source-employee = Employee
ctr-source-employer = Employer
ctr-source-rollover = Rollover
ctr-entry-over-limit-badge = Over limit (saved)
ctr-entry-created = Recorded contribution to { $name }.
ctr-entry-updated = Updated contribution for { $name }.
ctr-entry-deleted = Deleted contribution entry.

## Tax Payments & Pinned Links
tax-title = Tax payments
tax-subtitle = Track estimated installments, net tax paid, processor fees, year credits, and pinned tax portals.
tax-years-empty = No tax years created yet. Create a tax year to track installments and payments.
tax-year-select = Tax year
tax-year-create-title = Create tax year
tax-year-number = Year
tax-year-owner = Scope / owner
tax-year-owner-household = Household (joint)
tax-year-label = Label (optional)
tax-year-seed-us = Seed US quarterly installments (Apr 15, Jun 15, Sep 15, Jan 15)
tax-year-create-submit = Create tax year
tax-year-created = Created tax year { $year }.
tax-year-deleted = Deleted tax year.
tax-summary-total-due = Total due
tax-summary-known-due = Known due: { $amount }
tax-summary-net-paid = Total tax paid (IRS)
tax-summary-gross-paid = Total out-of-pocket: { $amount }
tax-summary-fees = Total processor fees
tax-summary-remaining = Remaining due
tax-summary-credit = Year credit
tax-summary-filtered-paid = Tax paid in this filter
tax-summary-filtered-fees = Fees in this filter
tax-summary-filtered-outlay = Total outlay in this filter
tax-summary-year-due = Tax year total due
tax-summary-year-remaining = Tax year remaining due
tax-summary-year-credit = Tax year credit
tax-summary-months-left = Months left: { $months }
tax-unknown = Unknown
tax-tab-installments = Installments
tax-tab-payments = Payments
tax-tab-links = Pinned links
tax-inst-empty = No installments for this tax year.
tax-inst-add-title = Add installment
tax-inst-edit-title = Edit installment
tax-inst-period = Period label
tax-inst-due-date = Due date (YYYY-MM-DD)
tax-inst-amount-due = Amount due (leave blank if unknown)
tax-inst-allocated-net = Allocated net
tax-inst-linked-unlinked = Linked: { $linked } · Unlinked spill: { $unlinked }
tax-inst-remainder = Remainder
tax-inst-settled = Settled
tax-inst-not-settled = Not settled
tax-inst-created = Added installment { $label }.
tax-inst-updated = Updated installment { $label }.
tax-inst-deleted = Deleted installment.
tax-pay-empty = No tax payments recorded for this tax year.
tax-pay-add-title = Record tax payment
tax-pay-edit-title = Edit tax payment
tax-pay-installment = Linked installment (optional)
tax-pay-installment-unlinked = Unlinked (auto-allocate in due-date order)
tax-pay-date = Paid on (YYYY-MM-DD)
tax-pay-amount = Tax paid (IRS)
tax-pay-fee = Processor fee (added on top, does not reduce IRS credit)
tax-pay-net = Tax credited (IRS)
tax-pay-method = Payment method account
tax-pay-processor = Processor name
tax-pay-site-url = Payment portal URL
tax-pay-conf = Confirmation number (secret)
tax-pay-conf-input = Set or update confirmation number
tax-pay-conf-clear = Clear stored confirmation number
tax-pay-eft = EFT number (secret)
tax-pay-eft-input = Set or update EFT number
tax-pay-eft-clear = Clear stored EFT number
tax-pay-created = Recorded tax payment.
tax-pay-updated = Updated tax payment.
tax-pay-deleted = Deleted tax payment.
tax-link-empty = No pinned tax links yet.
tax-link-add-title = Add pinned link
tax-link-edit-title = Edit pinned link
tax-link-label = Link label
tax-link-url = URL
tax-link-person = Person (optional)
tax-link-scope-year = Attach to selected tax year
tax-link-created = Added pinned link { $label }.
tax-link-updated = Updated pinned link { $label }.
tax-link-deleted = Deleted pinned link.
bgt-line-tax-summary = Linked tax year: remaining due { $remaining } · { $months } months left

## Loyalty Programs
loy-title = Loyalty programs
loy-subtitle = Track points, miles, expiration policies, linked earner cards, and atomic point transfers.
loy-nw-excluded-note = Loyalty points are tracked independently and never included in net worth or card debt totals.
loy-tab-programs = Programs
loy-tab-transfer = Transfer points
loy-tab-activity = Activity log
loy-programs-empty = No loyalty programs recorded yet.
loy-prog-add-title = Add loyalty program
loy-prog-edit-title = Edit loyalty program
loy-prog-name = Program name
loy-prog-kind = Program kind
loy-kind-card-program = Card program
loy-kind-airline = Airline
loy-kind-hotel = Hotel
loy-kind-other = Other
loy-prog-unit = Unit (e.g. points, miles)
loy-unit-default = points
loy-prog-primary-owner = Primary owner
loy-prog-additional-owners = Additional owners
loy-prog-linked-cards = Linked earner cards
loy-prog-exp-policy = Expiration policy
loy-prog-next-exp-on = Next expiration date (YYYY-MM-DD)
loy-prog-next-exp-amt = Next expiration amount
loy-prog-exp-no-agenda-note = Expiration date is stored for reference only and is not added to Reminders.
loy-prog-balance-label = Points balance
loy-prog-balance-unknown = Unknown
loy-prog-balance-save = Save balance
loy-prog-balance-clear = Clear balance
loy-prog-balance-saved = Updated balance for { $name }.
loy-prog-created = Added loyalty program { $name }.
loy-prog-updated = Updated loyalty program { $name }.
loy-prog-deleted = Deleted loyalty program.
loy-transfer-title = Transfer points between programs
loy-transfer-need-two = Create at least two loyalty programs to record an atomic transfer.
loy-transfer-from = From program
loy-transfer-to = To program
loy-transfer-date = Transfer date (YYYY-MM-DD)
loy-transfer-from-points = Points sent
loy-transfer-to-points = Points received
loy-transfer-submit = Transfer points
loy-transfer-saved = Transferred points from { $from } to { $to }.
loy-activity-title = Record activity
loy-activity-empty = No loyalty activity recorded yet.
loy-activity-program = Program
loy-activity-date = Activity date (YYYY-MM-DD)
loy-activity-kind = Activity type
loy-activity-delta = Point delta
loy-activity-submit = Record activity
loy-activity-saved = Recorded activity on { $name }.
loy-act-earn = Earn
loy-act-redeem = Redeem
loy-act-transfer-in = Transfer in
loy-act-transfer-out = Transfer out
loy-act-expire = Expire
loy-act-adjust = Adjust
cc-card-loyalty-label = { $program } ({ $unit })
cc-card-loyalty-save = Save points
cc-card-loyalty-saved = Updated { $program } points without changing card debt.

## Identity Documents & Credit Scores
id-title = Identity & credit scores
id-subtitle = Store identity documents with encrypted document numbers and track credit score history per bureau.
id-ssn-note = Tax IDs (SSN/ITIN) live on the person record, not as separate identity documents.
id-scores-nw-note = Credit scores are reference records only and never affect net worth or book totals.
id-filter-person-all = Everyone
id-doc-type-filter-aria = Filter by document type
id-doc-type-filter-all = All types
id-filter-empty = No identity documents match the current filters.
id-clear-filters = Clear filters
id-tab-documents = Identity documents
id-tab-scores = Credit scores
id-docs-empty = No identity documents recorded yet.
id-doc-add-title = Add identity document
id-doc-edit-title = Edit identity document
id-doc-person = Person
id-doc-type = Document type
id-doc-type-driver-license = Driver's license
id-doc-type-passport = Passport
id-doc-type-passport-card = Passport card
id-doc-type-global-entry = Global Entry
id-doc-type-other = Other
id-doc-issuing-region = Issuing state / country
id-doc-name-on-doc = Name on document
id-doc-number = Document number (secret)
id-doc-number-input = Set or update document number
id-doc-number-clear = Clear stored document number
id-doc-license-class = License class
id-doc-endorsements = Endorsements
id-doc-restrictions = Restrictions
id-doc-issued-on = Issued on (YYYY-MM-DD)
id-doc-expires-on = Expires on (YYYY-MM-DD)
id-doc-created = Added identity document.
id-doc-updated = Updated identity document.
id-doc-deleted = Deleted identity document.
id-scores-latest-title = Latest score per person & bureau
id-scores-history-title = Full score history
id-scores-empty = No credit scores recorded yet.
id-score-add-title = Record credit score
id-score-edit-title = Edit credit score
id-score-bureau = Bureau / model
id-score-value = Score
id-score-recorded-on = Recorded on (YYYY-MM-DD)
id-score-created = Recorded credit score.
id-score-updated = Updated credit score.
id-score-deleted = Deleted credit score.
id-expiry-expired-days = Expired { $days }d ago
id-expiry-today = Expires today
id-expiry-in-days = Expires in { $days }d
id-expiry-valid-days = Valid · { $days }d
score-delta-up = ▲ +{ $points }
score-delta-down = ▼ -{ $points }
score-delta-flat = = 0
score-delta-flat-label = No change
score-band-strong = Strong
score-band-good = Good
score-band-fair = Fair
id-score-trends-title = Score trends
id-score-sparkline-aria = { $person } { $bureau } credit score trend across { $count } observations from { $earliest } to { $latest } (range { $min } to { $max })
id-score-sparkline-range = Range { $min } - { $max }
id-score-sparkline-obs-count = { $count } entries
id-score-sparkline-masked = Score trend hidden while amounts are masked
id-expiry-filter-aria = Filter by document expiration
id-expiry-filter-all = All
id-expiry-filter-expired = Expired
id-expiry-filter-expiring-180d = Expiring <= 180d
id-expiry-filter-valid = Valid
id-doc-form-toggle-add = Add document
id-doc-form-toggle-hide = Hide form
id-score-form-toggle-add = Record score
id-score-form-toggle-hide = Hide form

## Reminders & OS Notifications
ag-title = Reminders
ag-subtitle = Derived upcoming and overdue dates across your book - read-only, not a task manager.
ag-exclusion-note = Stale balances remain in Needs review and never enter Reminders or OS notifications. Loyalty point expirations and free-text notes are excluded.
ag-info-label = About reminder exclusions
ag-as-of = As of { $date }
ag-summary-total = { $count } items
ag-summary-overdue = { $count } overdue
ag-tab-list = Upcoming & overdue
ag-tab-settings = Lead times & notifications
ag-filter-person-all = Everyone
ag-filter-kind-label = Category
ag-filter-kind-all = All categories
ag-empty = No upcoming or overdue reminders within your configured lead times.
ag-owner-household = Household
ag-status-overdue = Overdue
ag-status-upcoming = Upcoming
ag-due-date = Due { $date }
ag-days-remaining = In { $days } days
ag-days-today = Due today
ag-days-overdue = { $days } days overdue
ag-miles-remaining = { $miles } mi remaining
ag-miles-exceeded = Mileage cap reached ({ $miles } mi)
ag-miles-detail = Odometer { $odometer } / { $cap } mi
ag-percent-used = { $percent }% of limit used
ag-amount-due = Amount: { $amount }
ag-amount-spend-required = Spend required: { $amount }
ag-amount-remaining-room = Remaining room: { $amount }
ag-kind-document-expiration = Document expiration
ag-kind-policy-renewal = Policy renewal
ag-kind-warranty-date = Warranty date
ag-kind-warranty-mileage = Warranty mileage
ag-kind-promo-rate-end = Promo rate ending
ag-kind-signup-bonus-deadline = Sign-up bonus deadline
ag-kind-annual-fee-due = Annual fee due
ag-kind-tax-installment-due = Estimated tax due
ag-kind-rate-lock-end = Utility rate lock ending
ag-kind-manual-premium-due = Manual premium due
ag-kind-contribution-room-90 = Contribution room (90%)
ag-kind-contribution-room-100 = Contribution room (100%)
ag-notif-status-on = OS notifications: On
ag-notif-status-off = OS notifications: Off
ag-notif-sync-action = Sync OS notifications
ag-notif-sync-result = Mirrored { $dispatched } new { $dispatched ->
    [one] notification
   *[other] notifications
} ({ $evaluated } { $evaluated ->
    [one] reminder
   *[other] reminders
} evaluated).
ag-notif-sync-up-to-date = OS notifications are up to date ({ $evaluated } { $evaluated ->
    [one] reminder
   *[other] reminders
} evaluated).
ag-notif-sync-disabled = OS notifications are turned off ({ $evaluated } { $evaluated ->
    [one] reminder
   *[other] reminders
} evaluated).
ag-settings-title = Reminder lead times & OS notifications
ag-settings-subtitle = Book-level thresholds controlling when items appear in Reminders and OS notifications.
ag-setting-document-expiry-days = Document expiration (days)
ag-setting-policy-renewal-days = Policy renewal (days)
ag-setting-warranty-days = Warranty date (days)
ag-setting-warranty-miles = Warranty remaining miles
ag-setting-promo-rate-days = Promo rate end (days)
ag-setting-signup-bonus-days = Sign-up bonus deadline (days)
ag-setting-annual-fee-days = Annual fee due (days)
ag-setting-tax-installment-days = Estimated tax installment (days)
ag-setting-rate-lock-days = Utility rate-lock end (days)
ag-setting-manual-premium-days = Manual premium due (days)
ag-setting-notifications-enabled = Mirror reminders to OS notifications
ag-setting-notifications-help = Defaults on. Only derived reminders are mirrored; stale balances never trigger OS notifications.
ag-settings-reset-defaults = Reset defaults
ag-settings-saved = Saved reminder lead times and notification settings.
ag-settings-invalid-number = Enter whole numbers of 0 or greater for all lead times.

## Custom Columns & Attachments
ccol-open-button = Custom columns
ccol-title = Custom columns
ccol-subtitle = Add typed user columns to any register without altering built-in tables.
ccol-ignored-note = Custom columns never alter built-in schema columns and are ignored by net worth, budget, and all book totals.
ccol-register-label = Register
ccol-reg-account = Accounts
ccol-reg-policy = Insurance policies
ccol-reg-property = Properties
ccol-reg-vehicle = Vehicles
ccol-reg-person = People
ccol-reg-identity-document = Identity documents
ccol-reg-loyalty-program = Loyalty programs
ccol-reg-tax-year = Tax years
ccol-reg-budget-line = Budget lines
ccol-reg-service = Services
ccol-reg-employment = Employment
ccol-list-empty = No custom columns defined for this register yet.
ccol-add-title = Add custom column
ccol-edit-title = Edit custom column
ccol-field-name = Column name
ccol-field-type = Column type
ccol-field-sort-order = Sort order
ccol-type-text = Text
ccol-type-money = Money
ccol-type-date = Date
ccol-type-url = URL
ccol-type-boolean = Yes / No
ccol-bool-unset = -
ccol-bool-true = Yes
ccol-bool-false = No
ccol-created = Added custom column "{ $name }".
ccol-updated = Updated custom column "{ $name }".
ccol-deleted = Deleted custom column "{ $name }".
ccol-value-saved = Saved "{ $column }" on { $row }.
ccol-value-cleared = Cleared "{ $column }" on { $row }.
ccol-value-invalid = Invalid value for "{ $column }". Kept in cell without writing.
ccol-open-url = Open link
ccol-edit-cell = Edit
ccol-filter-prefix = Custom: { $name }
ccol-sort-order-badge = Order { $order }
custom-cols-count = { $count ->
    [one] 1 custom column
   *[other] { $count } custom columns
}
custom-col-duplicate-name = A custom column named "{ $name }" already exists in this register.
custom-col-hint-text = Free-form text (searchable and sortable).
custom-col-hint-money = Exact currency amount in the book's minor units (excluded from totals).
custom-col-hint-date = Civil date in YYYY-MM-DD format.
custom-col-hint-url = Web link (http:// or https://) with quick open action.
custom-col-hint-boolean = Yes / No toggle (or blank when unset).
custom-col-toast-created = Added custom column "{ $name }".
custom-col-toast-updated = Updated custom column "{ $name }".
custom-col-toast-deleted = Deleted custom column "{ $name }".

att-open-button = Files
att-open-button-count = Files ({ $count })
att-title = Attachments
att-subtitle = Encrypted files attached to { $name }.
att-export-note = Stored encrypted inside the book. Listing files reads metadata only and never loads file bytes until you download a single file.
att-upload-title = Attach file
att-file-label = Choose file
att-notes-label = Notes (optional)
att-upload-submit = Attach file
att-empty = No files attached to this record yet.
att-col-filename = File
att-col-type = Type
att-col-size = Size
att-col-actions = Actions
att-download = Download
att-delete = Delete
att-uploaded = Attached "{ $filename }".
att-downloaded = Exported "{ $filename }" ({ $size }).
att-deleted = Deleted attachment "{ $filename }".
att-size-bytes = { $value } B
att-size-kb = { $value } KB
att-size-mb = { $value } MB
att-size-gb = { $value } GB
att-size-exact-bytes = { $bytes } bytes
att-drop-prompt = Drop a file here or choose a file to encrypt and attach
att-drop-active = Drop to encrypt & attach
att-mime-pdf = PDF document
att-mime-image = Image
att-mime-spreadsheet = Spreadsheet
att-mime-text = Text document
att-mime-archive = Archive
att-mime-generic = File
att-toast-uploaded = Encrypted and attached "{ $filename }".
att-toast-deleted = Deleted attachment "{ $filename }".
att-storage-summary = { $count ->
    [one] { $count } file · { $size } encrypted
   *[other] { $count } files · { $size } encrypted
  }
att-filter-showing = Showing { $shown } of { $total }
att-search-placeholder = Filter by filename, type, or note...
att-search-aria = Filter attachments
att-search-clear = Clear search
att-search-no-matches = No attachments match "{ $query }".
att-sort-aria = Sort attachments
att-sort-newest = Newest
att-sort-name = Name
att-sort-size = Size

## About, Backup & CSV Export
error-secrets-export-confirmation-required = Including secrets requires typing the exact book name and confirming that the CSV file is plaintext.
about-title = About CaiShen
about-pronunciation = Pronounced "{ $pronunciation }"
about-origin-sentence = The name is the Chinese god of wealth. In Thai, via Teochew, he is ไฉ่ซิงเอี๊ย (Chai Sing Ia), and people call him เทพเจ้าแห่งโชคลาภ, the god of fortune.
about-ledger-note = The interface is a book, not a shrine.
about-technical-id = Technical ID
about-license = License
about-version = Version
about-schema-version = Book schema
about-schema-value = v{ $version }

bk-title = Backup & export
bk-subtitle = Back up your encrypted book directory or export individual registers to CSV.
bk-policy-note = There is no unencrypted full-book export. Use Encrypted Backup for a full copy of the book, per-register CSV for individual tables, or export attachments one at a time from their record drawer.
bk-backup-title = Encrypted book backup
bk-backup-security-note = Checkpoints the open encrypted handle and holds writes and compaction until the copy completes. The backup stays encrypted and the password is never written beside it.
bk-dest-path-label = Backup destination directory
bk-dest-path-placeholder = /path/to/caishen-backup
bk-browse-folder-aria = Choose backup destination folder
bk-run-backup = Create encrypted backup
bk-backup-success = Encrypted backup created at { $path } ({ $files ->
    [one] { $files } file
   *[other] { $files } files
}, { $size }). Password was not written.

bk-csv-title = Export register to CSV
bk-register-label = Register to export
bk-output-path-label = Save to file path (optional - leave blank to download)
bk-output-path-placeholder = /path/to/export.csv
bk-include-secrets = Include secrets in CSV
bk-secrets-omitted-note = Default off: secret columns (passwords, full numbers, CVV, PIN, tax IDs, DOB, VIN, document numbers, confirmation/EFT numbers) and secret notes are omitted.
bk-plaintext-warning = Warning: This CSV file is plaintext and unencrypted. Anyone who can read the file can read every exported secret.
bk-plaintext-confirm = I understand this CSV file is plaintext and unencrypted.
bk-type-book-name = Type the book name "{ $bookName }" to enable export with secrets
bk-type-book-name-placeholder = { $bookName }
bk-export-csv = Export CSV
bk-export-csv-with-secrets = Export plaintext CSV with secrets
bk-csv-saved = Exported "{ $register }" CSV to { $path } ({ $rows } data rows).
bk-csv-downloaded = Exported "{ $register }" CSV ({ $rows } data rows).
bk-csv-preview-label = Last exported CSV ({ $register })
bk-reg-balance-observation = Balance observations
bk-reg-benefits-record = Benefits records
bk-reg-contribution-entry = Contribution entries
bk-reg-contribution-limit = Contribution limits
bk-reg-credit-score = Credit scores
bk-reg-income-line = Non-paycheck income
bk-reg-institution = Institutions
bk-reg-login = Logins
bk-reg-loyalty-activity = Loyalty activity
bk-reg-pinned-link = Pinned links
bk-reg-quote = Quotes
bk-reg-snapshot = Net-worth snapshots
bk-reg-tax-installment = Tax installments
bk-reg-tax-payment = Tax payments

## Hosted Desktop & Phone Client
error-insecure-scheme = Only https:// server URLs are allowed. Plaintext http:// is rejected.
error-redirect-rejected = Server redirects are rejected for security. Check the exact https:// endpoint URL.
error-certificate-rejected = The server's TLS certificate did not match your trusted certificate.
error-unauthorized = Bearer token was rejected by the server.
error-rate-limited = Too many requests. Wait a moment and try again.
rate-limited-retry-after =
    { $seconds ->
        [one] Too many requests. Try again in { $seconds } second.
       *[other] Too many requests. Try again in { $seconds } seconds.
    }
error-disconnected = Cannot reach the household server. Check your connection and retry.
error-schema-mismatch = Schema version mismatch between this app and the hosted book. Editing is disabled until upgraded.
error-keychain-unlock-required = OS authentication is required before reading the saved keychain token.
error-keychain-unavailable = The OS keychain is unavailable on this device. Connect with a bearer token directly instead.
error-hosted-mode-unsupported = This action is only available in local embedded mode.
error-invalid-date = Invalid date. Enter a valid calendar date in YYYY-MM-DD format.
error-import-blocked-unclassified = Import was blocked because some rows are still unclassified. Review and classify them first.
error-import-blocked-conflict = Import was blocked due to conflicting records. Resolve the conflicts and try again.
error-import-already-populated = This book already contains data and cannot run an initial import.
error-import-parse = Could not parse the import file. Check the file format and try again.

auth-tab-hosted = Connect to host
auth-hosted-notice = Connect to your household caishen host over HTTPS using your bearer token and trusted TLS certificate. Never enter the book password here.
auth-hosted-url = Server URL (https://)
auth-hosted-url-placeholder = https://book.home.arpa:8443
auth-hosted-token = Bearer token
auth-hosted-token-hint = Stored only in memory on desktop, or in the OS-unlock-gated keychain on phone.
auth-hosted-cert-pem = Trusted TLS certificate (PEM)
auth-hosted-cert-placeholder = -----BEGIN CERTIFICATE-----
auth-hosted-save-keychain = Save token in OS keychain (requires OS unlock prompt on resume)
auth-hosted-connect-submit = Connect to host
auth-hosted-connecting = Connecting...
auth-mobile-title = Connect to household host
auth-mobile-keychain-title = Saved host token in OS keychain
auth-mobile-keychain-note = Reading the saved token requires an explicit OS unlock prompt. Resuming the app silently never unlocks the book.
auth-mobile-os-unlock-submit = Unlock with OS authentication
auth-mobile-clear-keychain = Forget saved token
auth-mobile-new-connection = Use a different host or token

lock-curtain-background-reason = Locked automatically when the app left the foreground.
lock-curtain-mobile-unlock-action = Authenticate with OS unlock

book-status-hosted = Hosted: { $url }

disconnected-title = Server unreachable
disconnected-subtitle = Cannot connect to your household caishen host.
disconnected-detail = Registers are unavailable while disconnected, and no local writable copy is stored on this device.
disconnected-host = Host: { $url }
disconnected-retry = Retry connection
disconnected-retrying = Retrying...
disconnected-change-host = Change host or lock

schema-mismatch-banner-client = Schema mismatch: this app supports schema v{ $clientVersion }, but the hosted book is v{ $bookVersion }. Upgrade this app (client). Editing is disabled.
schema-mismatch-banner-server = Schema mismatch: this app supports schema v{ $clientVersion }, but the hosted book is v{ $bookVersion }. Upgrade caishen host (server). Editing is disabled.

bk-hosted-backup-title = Request server backup
bk-hosted-backup-note = Backup runs on your household server into its configured backup directory. This device never chooses a backup path, copies the volume, or downloads the book.
bk-hosted-backup-action = Request server backup
bk-hosted-backup-success = Server backup completed in the host's configured backup directory.
bk-hosted-backup-failed = Server did not complete the backup request.

mobile-nav-label = Navigation

## Localized Field Names & Agenda Notification Labels
field-id = ID
field-name = Name
field-institution = Institution
field-opened-on = Opened date
field-closed-on = Closed date
field-counts-toward-net-worth = Counts toward net worth
field-autopay-kind = Autopay
field-pay-from-account = Pay-from account
field-program-name = Program name
field-nickname = Nickname
field-carrier-name = Carrier
field-policy-type = Policy type
field-make = Make
field-model = Model
field-plate = License plate
field-vin-last = VIN suffix
field-provider-name = Provider
field-unit = Unit
field-doc-type = Document type
field-issuing-region = Issuing region
field-name-on-document = Name on document
ag-notif-due-prefix = Due
ag-notif-miles-remaining = mi remaining
ag-notif-percent-used = % used
ag-notif-summary-title-prefix = CaiShen reminders
ag-notif-summary-more-suffix = more

## Screen Error Recovery
screen-error-title = Something went wrong on this screen
screen-error-body = Your encrypted book is safe. Try reloading this view, switch to another screen, or lock the book from the sidebar.
screen-error-retry = Reload screen

## Empty-Person Gate
person-gate-title = Add a person to get started
person-gate-why = Every account, card, policy, and document belongs to a household member or entity so you can filter by person in one click.
person-gate-message = This section requires at least one person in your book before you can add or manage records.
person-gate-add-btn = Add Person
person-gate-name-label = Member or entity name
person-gate-name-placeholder = Your name
person-gate-name-required = Enter a name to add your first household member.
person-gate-color-label = Owner color
person-gate-quick-submit = Add & continue
person-gate-quick-submitting = Adding...
person-gate-full-dialog-btn = More options (Add Person)

## Account Setup Wizard
wizard-title = Account Setup Wizard
wizard-subtitle = Walk through setting up your household people and initial accounts. You can skip any optional step and finish at any time.
wizard-steps-label = Setup steps
wizard-step-nav-aria = Setup wizard progress navigation
wizard-step-jump-hint = Jump back to { $step }
wizard-progress-aria = Setup wizard progress
wizard-step-of = Step { $current } of { $total }
wizard-step-person = First Person
wizard-step-person-desc = Add at least one person to your book. You can add additional household members here before continuing.
wizard-step-property = Property
wizard-step-property-desc = Optionally add real estate or land holdings and their estimated values.
wizard-step-vehicles = Vehicles
wizard-step-vehicles-desc = Optionally add household vehicles and their estimated values.
wizard-step-loyalty = Loyalty programs
wizard-step-loyalty-desc = Optionally add airline, hotel, or card loyalty programs and point balances.
wizard-step-retirement = Retirement accounts
wizard-step-retirement-desc = Optionally add retirement accounts such as 401(k), IRA, or pension accounts.
wizard-step-investments = Investment accounts
wizard-step-investments-desc = Optionally add brokerage or digital asset investment accounts.
wizard-step-checking = Checking accounts
wizard-step-checking-desc = Optionally add everyday checking accounts and starting balances.
wizard-step-credit-cards = Credit cards
wizard-step-credit-cards-desc = Optionally add credit cards along with credit limits and current balances.
wizard-badge-required = Required
wizard-badge-optional = Optional
wizard-added-item = Added "{ $name }".
wizard-added-heading = Added in this step
wizard-person-required-hint = Add at least one person to continue to the next step.
wizard-field-property-name = Property nickname
wizard-field-estimated-value = Estimated value (optional)
wizard-field-vehicle-name = Vehicle nickname
wizard-field-vehicle-year = Year (optional)
wizard-field-starting-points = Starting points balance (optional)
wizard-field-starting-balance = Starting balance (optional)
wizard-add-property = Add property
wizard-add-vehicle = Add vehicle
wizard-add-loyalty = Add loyalty program
wizard-add-retirement = Add retirement account
wizard-add-investment = Add investment account
wizard-add-checking = Add checking account
wizard-add-card = Add credit card
wizard-back = Back
wizard-next = Next
wizard-skip-step = Skip step
wizard-skip-remaining = Skip remaining & finish
wizard-finish = Finish setup

## Dedicated Settings Page & Blades
settings-nav-label = Settings navigation
settings-back-to-ledger = Back to book
settings-back = Back
settings-group-preferences = Preferences
settings-group-ledger = Book
settings-group-info = Info
settings-blade-appearance = Appearance
settings-blade-language = Language
settings-blade-ledger-security = Book & security
settings-blade-ai-mcp = AI & MCP
settings-theme-desc = Choose from 13 themes. Changes apply immediately on this device.
settings-accessibility-title = Display & accessibility
settings-accessibility-desc = Adjust row density, high-contrast borders, and motion preferences.
settings-language-desc = Switch the interface language live between system default, English, and Thai.
settings-ledger-security-desc = Review active book status, default currency, auto-lock timing, and security actions.
settings-ledger-status-title = Active book details
settings-connection-status = Status
settings-status-unlocked = Unlocked
settings-default-currency = Default Currency
settings-autolock-label = Auto-lock
settings-ledger-actions-title = Book actions
settings-ledger-actions-desc = Run the guided setup wizard or lock your encrypted book immediately.
settings-launch-wizard = Launch Account Setup Wizard

## Settings: AI & MCP Blade
mcp-subtitle = Connect AI assistants and MCP clients over local stdio or authenticated remote HTTPS.
mcp-overview-title = Model Context Protocol server
mcp-overview-desc = Exposes CaiShen book tools, resources, and prompts using JSON-RPC 2.0.
mcp-protocol-label = Protocol version
mcp-tools-label = Tools
mcp-resources-label = Static resources
mcp-prompts-label = Prompts
mcp-remote-title = Remote HTTPS endpoint
mcp-remote-desc = Served by caishen host over TLS behind constant-time Bearer token authentication.
mcp-endpoint-label = Endpoint URL
mcp-path-label = Route path
mcp-stdio-title = Local stdio command
mcp-stdio-desc = Run locally for desktop MCP clients with password supplied via environment file.
mcp-command-label = Command (POSIX shell)
mcp-copy-config = Copy JSON config

## Grexa-style About, Licenses & Credits Pages
about-copied = Copied
about-stack-subtitle = Built on Rust + Tauri 2 + React + MongrelDB-Kit.
about-copy-diagnostics = Copy diagnostics
about-stack-pill = Rust · Tauri 2 · React
about-schema-pill = Schema v{ $version }
about-whats-inside = What's inside
about-hl-vault-title = Encrypted household book
about-hl-vault-body = Local MongrelDB-Kit book encrypted at rest with exact integer money math and zero cloud lock-in.
about-hl-ledger-title = Full household book
about-hl-ledger-body = Accounts, budgets, net worth, property, vehicles, insurance, loyalty, tax, and reminders in one place.
about-hl-hosted-title = Self-hosted & mobile ready
about-hl-hosted-body = Optional caishen host HTTPS server behind TLS for desktop and mobile companions.
about-hl-mcp-title = Local & remote MCP
about-hl-mcp-body = Model Context Protocol access over local stdio (caishen mcp) and authenticated HTTPS (/mcp).
about-highlights-title = Highlights & Power-User Tips
about-highlights-subtitle = Local-first tools built for fast, private household accounting.
about-highlights-item-command = Command Palette & Global Search: Live Account jump (Ctrl+J), global search (Ctrl+K), active-screen filter focus (Ctrl+F), power-user quick actions, and in-memory MRU history cleared on lock.
about-highlights-item-views = Spreadsheet Mastery & Export: Boxes & Spreadsheet views across all 17 registers (including unified Register & Audit Log), formula-safe "Copy TSV", pinned exact-BigInt totals, Ctrl+Home/End & PageUp/PageDown navigation, and Needs review fast-triage (Enter / Shift+Enter).
about-highlights-item-insights = Financial Insights & Strict-UTC Countdowns: Net Worth delta KPIs, Bucket Breakdown bar, Assets/Liabilities chart overlays, side-by-side Snapshot Comparison, Multi-Currency Exposure, Retirement Tax-Treatment Mix, Property Equity vs. Mortgage Debt, Estimated Annual Interest, Annualized Budget & Bills Timeline, plus strict-UTC countdowns across Cards, Loans, Contributions, Insurance, and Loyalty.
about-highlights-item-security = Security, Accessibility & Ergonomics: Encrypted Argon2id + AES-256-GCM local book, Privacy Mode (Ctrl+Shift+M), live clipboard auto-wipe & 30s reveal auto-hide countdowns, Unicode password strength meter, Collapsible Add forms, 100% Beneficiary share progress bar, WCAG 2.1 AA skip links, render-isolated Live ARIA Announcer, and mobile bottom-nav touch sheet.
about-highlights-item-themes = 13 WCAG 2.1 AA Grexa themes, full EN/TH localization, high-contrast, reduced-motion, and clean print-to-PDF stylesheets
about-shortcuts-title = Essential Keyboard Shortcuts
about-shortcuts-subtitle = Navigate registers, mask balances, and lock CaiShen without leaving the keyboard.
about-shortcuts-palette = Command palette & account jump
about-shortcuts-search = Global search
about-shortcuts-filter = Focus active screen filter
about-shortcuts-help = Keyboard shortcuts
about-shortcuts-mask = Privacy mode
about-shortcuts-sidebar = Compact sidebar
about-shortcuts-quick-nav = Quick screen jump
about-shortcuts-drawer-nav = Previous / next account in details
about-shortcuts-undo = Undo register edit
about-shortcuts-lock = Lock book
about-shortcuts-view-all = View all keyboard shortcuts
about-visit-repo = Visit CaiShen
about-legal-title = Licenses & Credits
about-legal-subtitle = Full GPL-3.0-only license text, third-party Rust and npm dependency licenses, runtime components, and acknowledgments bundled offline.
about-btn-licenses = Licenses
about-btn-credits = Credits
about-footer-built-by = Built by
about-footer-powered-by = Powered by Rust, Tauri 2, React, and MongrelDB-Kit

licenses-back-to-about = Back to About
licenses-title = Licenses
licenses-subtitle = Bundled license and attribution documents, available offline without opening a browser.
licenses-tab-caishen = CaiShen License
licenses-tab-third-party = Third-party
licenses-tab-acknowledgments = Acknowledgments
licenses-tab-runtime = Runtime components
licenses-doc-caishen-sub = GNU General Public License v3.0 only (GPL-3.0-only).
licenses-doc-third-party-sub = Grouped license texts for direct Rust crates and npm packages.
licenses-doc-acknowledgments-sub = Project copyright, compatibility notes, and open-source acknowledgments.
licenses-doc-runtime-sub = System and platform runtime component license texts.
licenses-copy = Copy
licenses-dialog-btn = Dialog
licenses-lines-count = { $count } lines
licenses-matches-count = { $count } matches
licenses-filter-placeholder = Find by crate, package, license, or phrase...
licenses-wrap = Wrap
licenses-clear = Clear
licenses-no-matches = No matches for "{ $query }".

credits-title = Credits
credits-summary-counts = { $rustCount } Rust crates · { $npmCount } npm packages · { $runtimeCount } runtime components
credits-runtime-title = Runtime components
credits-runtime-subtitle = System and platform libraries CaiShen relies on at execution.
credits-view-license = View license
credits-open-homepage = Project page
credits-deps-heading = Open-source dependencies
credits-filter-all = All
credits-filter-placeholder = Filter by crate, package, version, or license...
credits-col-package = Package
credits-col-type = Type
credits-col-version = Version
credits-col-license = License expression

search-table-signup-bonus = Sign-up bonus
search-table-education-profile = School profile
search-table-education-course = Course
field-title = Title
field-reward-text = Reward
field-school-name = School
field-student-id = Student ID
field-course-name = Course
field-subject = Subject
field-grade-or-term = Grade / Term

## Sign-Up Bonuses & Inline Account Notes
sub-panel-title = Sign-up bonuses
sub-add-btn = Add sign-up bonus
sub-empty = No sign-up bonuses tracked for this account yet.
sub-status-active = Active
sub-status-met = Met
sub-status-posted = Posted
sub-status-expired = Expired
sub-status-cancelled = Canceled
sub-reward-kind-cash = Cash
sub-reward-kind-points = Points / Miles
sub-reward-kind-other = Other
sub-req-kind-spend = Spend
sub-req-kind-debit-transactions = Debit card transactions
sub-req-kind-direct-deposit = Direct deposit
sub-req-kind-deposit-amount = Deposit amount
sub-req-kind-hold-balance = Hold balance
sub-req-kind-bill-pay = Bill pay
sub-req-kind-trades = Trades
sub-req-kind-custom = Custom
sub-deadline-on = Deadline: { $date }
sub-days-remaining = { $days }d left
sub-days-today = Due today
sub-days-overdue = { $days }d overdue
sub-all-met-badge = All requirements met
sub-progress-amount = { $current } / { $target }
sub-progress-count = { $current } / { $target } { $unit }
sub-increment-one = +1
sub-current-amount-label = Current amount
sub-current-count-label = Current count
sub-save-progress = Save
sub-completed-label = Completed
sub-mark-posted = Mark posted
sub-edit-bonus = Edit bonus
sub-delete-bonus = Delete bonus
sub-modal-add-title = Add sign-up bonus
sub-modal-edit-title = Edit sign-up bonus
sub-presets-label = Quick presets
sub-preset-card-cash = Card spend -> Cash
sub-preset-card-points = Card spend -> Points
sub-preset-bank-multi = Bank debit + Direct deposit
sub-preset-brokerage = Brokerage deposit + Hold
sub-field-title = Bonus title
sub-field-status = Status
sub-field-started-on = Opened / started on (YYYY-MM-DD)
sub-field-window-days = Window (days)
sub-field-deadline-on = Explicit deadline (optional)
sub-field-reward-kind = Reward type
sub-field-reward-cash = Cash reward amount
sub-field-reward-points = Points / miles amount
sub-field-reward-unit = Points unit (e.g. Chase UR points)
sub-field-reward-text = Reward summary (optional)
sub-field-notes = Bonus notes
sub-reqs-heading = Requirements
sub-req-add-btn = + Add requirement
sub-req-remove-btn = Remove
sub-req-kind = Requirement type
sub-req-label = Description (optional)
sub-req-target-amount = Target amount
sub-req-target-count = Target count
sub-req-unit-label = Unit (e.g. debit uses)
sub-req-window-days = Window (days)
sub-saved-created = Added sign-up bonus "{ $title }".
sub-saved-updated = Updated sign-up bonus "{ $title }".
sub-saved-deleted = Deleted sign-up bonus.
sub-progress-saved = Saved requirement progress.
sub-progress-aria = Spend progress for { $title }
sub-remaining-amount = { $amount } left
sub-target-met = Target met
sub-days-left = { $days }d left
sub-due-today = Due today
sub-overdue-days = Overdue by { $days }d
sub-pace-daily-weekly = { $daily }/day · { $weekly }/wk
sub-filter-aria = Filter sign-up bonuses by status
sub-filter-all = All
sub-filter-active = Active
sub-filter-completed = Completed
sub-filter-empty = No sign-up bonuses match this filter.
sub-filter-show-all = Show all
sub-hide-form = Hide form
sub-quick-spend-aria = Quick add spend for { $label }
sub-quick-spend-preset-aria = Add { $amount } to { $label }
sub-quick-spend-input-aria = Custom spend amount to add to { $label }
sub-quick-spend-placeholder = + Amount
sub-quick-spend-add-btn = + Add spend
sub-quick-spend-added = Added { $delta } (total { $total }).
sub-quick-spend-added-masked = Added spend to sign-up bonus.
sub-quick-spend-invalid = Enter a positive amount to add.

acct-notes-title = Account notes
acct-notes-edit = Edit notes
acct-notes-placeholder = Add notes about perks, retention offers, reminders, or account details...
acct-notes-save = Save notes
acct-notes-saved = Saved notes for { $name }.
acct-notes-indicator = Note: { $snippet }
acct-notes-unsaved = Unsaved changes
acct-notes-char-count = { $count ->
    [one] { $count } char
   *[other] { $count } chars
  }

## School, Courses & Academic Funding
ret-tab-accounts-benefits = Accounts & benefits
ret-tab-school-courses = School & courses
edu-title = School, courses & academic funding
edu-subtitle = Track academic profiles, encrypted portal logins, course progress, scholarships, 529 withdrawals, and out-of-pocket costs.
edu-filter-person-all = Everyone
edu-metric-completed = Completed courses
edu-metric-in-progress = In progress
edu-metric-planned = Planned
edu-metric-scholarships = Scholarships & grants
edu-metric-529 = 529 withdrawals
edu-metric-out-of-pocket = Out-of-pocket
edu-profiles-title = Academic profiles
edu-profiles-empty = No academic profiles yet.
edu-profile-add = Add academic profile
edu-profile-edit = Edit profile
edu-profile-save = Save profile
edu-profile-person = Student
edu-profile-school = School / program name
edu-profile-student-id = Student ID
edu-profile-grade = Current grade / year
edu-profile-portal-url = Portal URL
edu-profile-portal-user = Portal username
edu-profile-portal-password = Portal password
edu-profile-portal-password-input = Set or update portal password
edu-profile-portal-password-clear = Clear saved portal password
edu-profile-schedule-notes = Grade-year schedule notes
edu-profile-saved = Saved academic profile for { $school }.
edu-profile-deleted = Deleted academic profile.
edu-courses-title = Courses tracker
edu-courses-empty = No courses match the current filter.
edu-course-add = Add course
edu-course-edit = Edit course
edu-course-save = Save course
edu-course-profile = School profile (optional)
edu-course-profile-none = Unlinked
edu-course-name = Course name
edu-course-grade-term = Grade / term
edu-course-subject = Subject
edu-course-status = Status
edu-course-status-all = All statuses
edu-course-status-planned = Planned
edu-course-status-in-progress = In progress
edu-course-status-completed = Completed
edu-course-status-dropped = Dropped
edu-course-est-completion = Est. completion (YYYY-MM-DD)
edu-course-completed-on = Completed on (YYYY-MM-DD)
edu-course-credits = Credits
edu-course-grade-mark = Grade mark
edu-course-filter-term = Filter grade / term
edu-course-filter-subject = Filter subject
edu-course-saved = Saved course "{ $name }".
edu-course-deleted = Deleted course.
edu-funding-title = Scholarships & academic funding
edu-funding-empty = No academic funding records yet.
edu-funding-add = Add funding record
edu-funding-edit = Edit funding record
edu-funding-save = Save funding
edu-funding-date = Date (YYYY-MM-DD)
edu-funding-term = Academic term
edu-funding-kind = Funding kind
edu-funding-kind-scholarship = Scholarship
edu-funding-kind-grant = Grant
edu-funding-kind-withdrawal-529 = 529 withdrawal
edu-funding-kind-out-of-pocket = Out-of-pocket
edu-funding-kind-tuition = Tuition
edu-funding-item-title = Title
edu-funding-source = Source / institution
edu-funding-account = Linked account (optional)
edu-funding-amount = Amount
edu-funding-currency = Currency
edu-funding-confirmation = Confirmation #
edu-funding-saved = Saved academic funding "{ $title }".
edu-funding-deleted = Deleted academic funding record.

## Wave B Polish & MCP Settings Expansion
ag-open-source = Open
bgt-emp-multi-hint = Add multiple concurrent jobs per household member, each with independent payroll splits and retirement deferrals.
ctr-room-edit-limit = Edit limit
mcp-templates-label = Dynamic templates
mcp-scopes-title = Safe-by-default permissions & scopes
mcp-scopes-desc = AI clients receive full read and write book access by default, while secret reveals and destructive deletes stay blocked until explicitly opted in.
mcp-scopes-default-label = Default scopes
mcp-scopes-optin-label = Opt-in only (blocked by default)
mcp-scopes-flags-hint = Local CLI opt-in flags: --allow-secrets and --allow-delete (or --readonly for read-only).
mcp-oauth-title = OAuth 2.1 + PKCE remote discovery
mcp-oauth-desc = Remote AI connectors (Claude, ChatGPT, Gemini, Grok) discover authorization metadata automatically and keep secret/delete consent unchecked by default.
mcp-oauth-discovery-label = Discovery URL
mcp-clients-title = Client setup snippets (Claude, ChatGPT, Gemini, Grok)
mcp-clients-desc = Copy ready-to-paste JSON or remote connector settings for your preferred AI client.
mcp-client-claude = Claude Desktop / Code
mcp-client-chatgpt = ChatGPT Connectors
mcp-client-gemini = Gemini CLI
mcp-client-grok = Grok / Remote MCP


## Power-User Overhaul: Split Screens, Unified Budget, Contributions Dashboard, Tax Math, Settings & Spreadsheet Mode
cc-cards-title = Credit cards
cc-cards-subtitle = Manage credit and debit cards, balances, utilization, secrets, sign-up bonuses, payoff plans, and reward rules.
cc-bank-title = Bank accounts
cc-bank-subtitle = Manage checking, savings, cash, and gift card accounts, APY, secrets, sign-up bonuses, and account terms.
inv-tab-accounts = Accounts
inv-tab-quotes = FX quotes & currencies
edu-screen-title = Education
edu-screen-subtitle = Track 529 and education accounts, school profiles, courses, credits, and scholarships.
edu-tab-accounts = 529 & education accounts
edu-tab-school = School & courses
edu-accounts-empty = No 529 or education accounts in this view.
ben-title = Benefits
ben-subtitle = Track Social Security, Medicare, employer benefits, and government benefits (no balance; excluded from net worth).
bgt-filter-all = All
bgt-filter-bills = Recurring bills
bgt-filter-services = Utilities & providers
bgt-add-bill-btn = Add bill
bgt-add-service-btn = Add provider / service
bgt-linked-provider = Provider: { $provider }
bgt-unlinked-services-heading = Utilities & service providers
bgt-unified-empty = No recurring bills or utility providers yet.
bgt-facts-toggle = Housing facts, contributions & quick links
ctr-dashboard-empty = No household members or contribution limits for { $year } yet.
ctr-dash-ytd-total = YTD contributed
ctr-dash-annual-limit = Annual limit
ctr-dash-remaining = Remaining room
ctr-dash-status-over = Over limit
ctr-dash-status-at-limit = At limit
ctr-dash-status-room-left = Room left
ctr-dash-status-no-limit = No limit
ctr-dash-log-contribution = + Log contribution
ctr-dash-no-buckets = No retirement or education buckets configured yet.
ctr-dash-employer-note = Employer: { $employer }
tax-summary-out-of-pocket = Total out-of-pocket
tax-pay-total-charged = Total charged
tax-pay-fee-help = Processor fees are charged on top of the tax paid and do not reduce the tax credited to the IRS.
settings-blade-workflow = Workflow & defaults
settings-blade-reminders = Reminders & alerts
settings-workflow-desc = Configure start screen, default status filters, date format, keyboard speed, and clipboard auto-clear.
settings-reminders-desc = Customize advance lead days and OS notification reminders for renewals, warranties, promos, and tax installments.
settings-view-mode-title = Default display mode
settings-view-mode-desc = Switch between comfortable Boxes cards and high-density Excel-style Spreadsheet tables.
settings-view-mode-boxes-desc = Structured cards with full details, inline forms, and visual hierarchy.
settings-view-mode-spreadsheet-desc = Compact rows, sticky headers, inline balance and notes editing, and Enter-to-advance speed.
settings-show-sidebar-counts = Show sidebar item counts
settings-show-sidebar-counts-help = Display live record count pills beside each navigation item.
settings-mask-amounts = Privacy mode
settings-mask-amounts-help = Hide currency balances, totals, ratios, and chart proportions, and mask account numbers to their last 4 digits.
settings-mask-amounts-mode-label = Privacy mode behavior
settings-mask-amounts-mode-help = Choose whether masked amounts reveal on hover or keyboard focus, or stay strictly hidden with no peeking.
settings-mask-amounts-mode-hover-peek = Hover to Peek
settings-mask-amounts-mode-no-peek = No Peeking
settings-optional-sidebar-modules = Optional sidebar modules
settings-auto-collapse-sidebar-in-spreadsheet = Auto-collapse sidebar in Spreadsheet mode
settings-start-screen = Default start screen
settings-start-screen-help = Choose which page opens automatically when you unlock your book.
settings-default-status = Default account status filter
settings-default-status-help = Initial Open / Closed / All filter applied across account and asset screens.
settings-hide-zero-balances = Hide zero balances
settings-hide-zero-balances-help = Hide accounts whose recorded balance is zero in account registers and spreadsheet views.
settings-date-format = Date display format
settings-date-format-help = Choose how civil dates appear across tables, cards, and reminders.
settings-date-format-locale = Locale default
settings-date-format-iso = ISO (YYYY-MM-DD)
settings-date-format-us = US (MM/DD/YYYY)
settings-date-format-eu = EU (DD/MM/YYYY)
settings-enter-advances = Enter key saves & advances to next row
settings-enter-advances-help = Pressing Enter after editing a balance in Spreadsheet mode saves and moves straight down to the next row.
settings-confirm-delete = Confirm before deleting records
settings-confirm-delete-help = Ask for confirmation before permanently deleting items.
settings-clipboard-clear = Secret clipboard auto-clear (seconds)
settings-clipboard-clear-help = Automatically clear copied card numbers, PINs, and secrets after 5 to 300 seconds.
settings-book-edit-title = Book configuration
settings-book-edit-desc = Changes apply immediately to this encrypted book and persist across restarts.
settings-autolock-custom = Custom minutes
settings-autolock-preset = { $minutes } min
settings-autolock-never = Never
settings-autolock-help = 0 = Never auto-lock, or 1 to 1440 minutes of inactivity.
settings-staleness-fresh-days = Fresh through (days)
settings-staleness-aging-days = Needs review after (days)
settings-include-entities = Include business entities in Net worth
settings-include-entities-help = Include business-flagged accounts, properties, and assets in household totals by default.
settings-save-ledger = Save book settings
settings-ledger-saved = Saved book settings.
settings-diagnostics-title = Book health & audit log
settings-diagnostics-desc = Verify database integrity and inspect recent write activity.
settings-health-run = Run health check
settings-health-ok = Healthy (schema v{ $version }, { $rows } total rows)
settings-health-issues = Found { $count } { $count ->
    [one] issue
   *[other] issues
}
settings-health-status-healthy = Healthy
settings-health-status-issues = Issues found
settings-health-metric-schema = Schema
settings-health-metric-tables = Tables
settings-health-metric-rows = Total rows
settings-health-metric-migrations = Migrations
settings-health-metric-internal = Internal tables
settings-health-metric-internal-ok = OK
settings-health-metric-internal-error = Needs attention
settings-health-metric-encryption = Encryption
settings-health-encryption-value = Argon2id + AES-256-GCM
settings-health-issues-heading = Detected issues
settings-health-internal-tables-issue = One or more internal database tables failed integrity verification.
settings-health-corrupt-runs-issue = Dropped { $count } corrupt { $count ->
    [one] run
   *[other] runs
} during recovery: { $runs }
settings-health-tables-toggle = Table row counts ({ $count })
settings-health-tables-col-table = Table
settings-health-tables-col-rows = Rows
settings-health-tables-show-empty = Show empty tables ({ $count })
settings-health-tables-sort-rows = Sorted by rows
settings-health-tables-sort-name = Sorted A-Z
settings-health-tables-empty = No tables reported.
settings-health-toast-healthy = Health check passed: schema v{ $version }, { $rows } total rows.
settings-health-toast-issues = Health check detected { $count } { $count ->
    [one] issue
   *[other] issues
}.
settings-audit-load = Refresh audit log
settings-audit-empty = No audit log entries recorded yet.
settings-audit-time = Time
settings-audit-action = Action
settings-audit-entity = Entity
settings-audit-summary = Summary
settings-audit-filter-aria = Filter audit log by action type
settings-audit-filter-all = All
settings-audit-filter-create = Create
settings-audit-filter-update = Update
settings-audit-filter-delete = Delete
settings-audit-filter-security = Security
settings-audit-filter-other = Other
settings-audit-filter-search-placeholder = Search audit log...
settings-audit-filter-search-clear = Clear audit log search
settings-audit-filter-showing = Showing { $shown } of { $total }
settings-audit-filter-clear = Clear filters
settings-audit-filter-no-matches = No audit log entries match the current filters.
settings-audit-copy-tsv = Copy TSV
settings-audit-copy-tsv-toast = Copied { $count } audit rows as TSV
settings-audit-copy-tsv-copied = Copied TSV
settings-audit-tsv-timestamp = Timestamp
settings-audit-tsv-actor = Actor
settings-audit-tsv-target = Target
settings-audit-page-size-label = Rows per page
settings-audit-pagination-status = Showing { $shown } matching ({ $loaded } loaded)
settings-audit-load-more = Load more (+{ $count })
settings-audit-end-of-log = End of audit log
confirm-delete-prompt = Are you sure you want to permanently delete this record?
view-mode-label = Display mode
view-mode-boxes = Boxes
view-mode-spreadsheet = Spreadsheet
sheet-search-placeholder = Filter rows...
sheet-filter-clear = Clear filters
sheet-rows-count = { $count } rows
sheet-rows-filtered-count = Showing { $shown } of { $total }
sheet-copy-tsv = Copy TSV
sheet-copy-tsv-disabled-masked = Disable privacy mode to copy table
sheet-copy-tsv-success = Copied { $count } rows as TSV
sheet-hide-zero-active = Hiding zero balances
sheet-confirm-unchanged = Confirm unchanged
sheet-never = Never
sheet-saved = Saved
sheet-saving = Saving...
sheet-totals = Totals
sheet-col-account = Account
sheet-col-card = Card
sheet-col-bank = Bank / Account
sheet-col-type = Type
sheet-col-subtype = Subtype
sheet-col-owner = Owner
sheet-col-currency = Currency
sheet-col-due = Due
sheet-col-limit = Limit
sheet-col-balance = Balance
sheet-col-reporting-value = Reporting value
sheet-col-share = Share %
sheet-col-util = Util %
sheet-col-checked = Checked
sheet-col-opened = Opened
sheet-col-af = AF
sheet-col-autopay = AutoPay
sheet-col-sub = Sign-up bonus
sheet-col-apy = APY %
sheet-col-account-number = Acc #
sheet-col-cvv = CVV
sheet-col-beneficiaries = Beneficiaries
sheet-col-login = Login
sheet-col-notes = Notes
sheet-col-status = Status
sheet-col-property = Property
sheet-col-value = Value
sheet-col-equity = Equity
sheet-col-net-equity = Net equity
sheet-col-ltv = LTV %
sheet-col-linked-loan = Linked loan
sheet-col-vehicle = Vehicle
sheet-col-odometer = Odometer
sheet-col-warranties = Warranties
sheet-col-apr = APR %
sheet-col-payment = Payment
sheet-col-linked-asset = Linked asset
sheet-col-carrier = Carrier
sheet-col-policy-num = Policy #
sheet-col-term-start = Term start
sheet-col-term-end = Term end
sheet-col-premium = Premium
sheet-col-cadence = Cadence
sheet-col-name = Name
sheet-col-kind = Kind
sheet-col-category = Category
sheet-col-amount = Amount
sheet-col-monthly = Monthly
sheet-col-due-prepaid = Due / Prepaid
sheet-col-included = Included
sheet-col-program = Program
sheet-col-unit = Unit
sheet-col-expiration = Expiration
sheet-col-person = Person
sheet-col-grade-term = Grade / Term
sheet-col-subject = Subject
sheet-col-course = Course
sheet-col-est-completion = Est. completion
sheet-col-credits = Credits
sheet-col-date = Date
sheet-col-installment = Installment
sheet-col-tax-paid = Tax paid (IRS)
sheet-col-processor-fee = Processor fee
sheet-col-total-charged = Total charged
sheet-col-method-processor = Method / Processor
sheet-col-conf-eft = Conf # / EFT #
sheet-empty = No matching rows.
sheet-kind-bill = Bill
sheet-kind-service = Service
sheet-total-monthly = Monthly total
sheet-total-annual = Annual total
sheet-annual-suffix = /yr
sheet-monthly-suffix = /mo
sheet-total-rows = Total ({ $count ->
    [one] 1 row
   *[other] { $count } rows
})
sheet-total-payments = Total ({ $count ->
    [one] 1 payment
   *[other] { $count } payments
})
sheet-edit-row = Edit
sheet-col-origin = Origin
sheet-col-entities = Entities
sheet-col-gaps = Gaps
sheet-col-actions = Actions
sheet-col-timing = Timing
sheet-col-title = Title
sheet-col-used-pct = Used %
sheet-col-new-balance = Update balance
sheet-more-actions = More actions
nw-show-chart = Show chart
nw-hide-chart = Hide chart

## Right-Click Context Menu
ctx-menu-label = Context menu
ctx-cut = Cut
ctx-copy = Copy
ctx-paste = Paste
ctx-select-all = Select all
ctx-refresh = Refresh
ctx-switch-spreadsheet = Switch to Spreadsheet view
ctx-switch-boxes = Switch to Boxes view
ctx-add-account = Add account
ctx-settings = Settings
ctx-lock-ledger = Lock book
ctx-save-balance = Save balance
ctx-confirm-unchanged = Confirm unchanged
ctx-clear-unknown = Clear to unknown
ctx-open-details = Open details
ctx-attachments = Attachments
ctx-open-login = Open login
ctx-copy-account-name = Copy account name
ctx-copy-balance = Copy balance
ctx-copy-total = Copy total
ctx-close-account = Close account
ctx-reopen-account = Reopen account
ctx-open-linked-screen = Open linked screen
ctx-edit = Edit
ctx-delete = Delete
ctx-revise = Revise
ctx-shortcuts = Keyboard shortcuts
ctx-command-palette = Command palette
ctx-sidebar-collapse = Collapse sidebar
ctx-sidebar-expand = Expand sidebar
ctx-mask-amounts-hide = Enable privacy mode
ctx-mask-amounts-show = Disable privacy mode

## Keyboard Shortcuts Modal
nav-sidebar-collapse = Collapse sidebar (Ctrl+B)
nav-sidebar-expand = Expand sidebar (Ctrl+B)
nav-customize = Reorder menu
nav-customize-hint = Drag pages or sections, or use the arrow buttons. Your order is saved to this book.
nav-customize-mobile-hint = This changes the order of pages in More and of the existing bottom tabs. Pages in More stay in More.
nav-customize-up = Move { $item } up
nav-customize-down = Move { $item } down
nav-customize-reset = Restore default order
nav-group-overview = Overview
nav-group-accounts = Accounts
nav-group-wealth = Wealth & Protection
nav-group-planning = Planning & Records
nav-section-collapse-aria = Collapse { $section } section
nav-section-expand-aria = Expand { $section } section
nav-mask-amounts-hide = Enable privacy mode (Ctrl+Shift+M)
nav-mask-amounts-show = Disable privacy mode (Ctrl+Shift+M)
shortcuts-title = Keyboard shortcuts
shortcuts-subtitle = Quick reference for navigating and editing CaiShen.
shortcuts-filter-placeholder = Filter shortcuts...
shortcuts-filter-aria = Filter keyboard shortcuts
shortcuts-filter-clear = Clear
shortcuts-filter-empty = No matching shortcuts
shortcuts-section-global = Navigation & shell
shortcuts-section-register = Spreadsheets & fast triage
shortcuts-section-menus = Details, forms & overlays
shortcuts-global-palette = Command palette (screens, accounts & actions)
shortcuts-global-search = Global search
shortcuts-global-screen-filter = Focus active screen filter
shortcuts-global-sidebar = Collapse or expand sidebar
shortcuts-global-quick-nav = Jump to screens 1-9
shortcuts-global-mask = Toggle privacy mode (hide/show balances and account numbers)
shortcuts-global-lock = Lock book immediately
shortcuts-global-help = Keyboard shortcuts
shortcuts-global-skip-links = Skip links (main, search, navigation)
shortcuts-register-arrows = Move between cells and rows
shortcuts-register-enter = Edit cell, or save and advance in Needs review
shortcuts-register-shift-enter = Save and move up in Register, spreadsheets, and Needs review
shortcuts-register-tab = Next or previous cell
shortcuts-register-column-ends = First or last row in column
shortcuts-register-column-page = Jump 10 rows up or down
shortcuts-register-esc = Clear active filter, collapse Add form, close drawer/modal, or dismiss focused toast
shortcuts-register-undo = Undo last edit
shortcuts-register-login = Open login URL
shortcuts-details-drawer-nav = Previous or next account in Details drawer
shortcuts-details-notes-save = Quick-save account notes or submit modal form
shortcuts-menus-context = Row and page context menu
shortcuts-key-arrows = Arrow keys
shortcuts-key-right-click = Right-click
shortcuts-key-or = or
shortcuts-footer-hint = Press ?, Ctrl+/, or Cmd+/ at any time while unlocked to toggle this reference.

## Command Palette
palette-title = Command palette
palette-placeholder = Jump to a screen, account, setting, or action...
palette-search-label = Search screens, accounts, and actions
palette-group-recent = Recent
palette-recent-clear = Clear
palette-group-navigation = Navigation
palette-group-accounts = Accounts
palette-group-actions = Actions
palette-group-settings = Settings
palette-current-badge = Current
palette-action-toggle-mask-on = Enable privacy mode (hide balances and account numbers)
palette-action-toggle-mask-off = Disable privacy mode (show balances and full account numbers)
palette-action-sidebar-collapse = Toggle sidebar: Collapse
palette-action-sidebar-expand = Toggle sidebar: Expand
palette-action-hide-zero-on = Hide zero balances
palette-action-hide-zero-off = Show zero balances
palette-action-contrast-on = Enable high contrast
palette-action-contrast-off = Disable high contrast
palette-action-density-cycle = Cycle row density
palette-action-density-subtitle = Current: { $current } -> Next: { $next }
palette-action-locale-th = Switch language to Thai (ไทย)
palette-action-locale-en = Switch language to English
palette-action-refresh = Refresh book data
palette-toast-view-spreadsheet = Switched to Spreadsheet view
palette-toast-view-boxes = Switched to Boxes view
palette-toast-hide-zero-on = Hiding zero balances
palette-toast-hide-zero-off = Showing zero balances
palette-toast-sidebar-collapsed = Sidebar collapsed
palette-toast-sidebar-expanded = Sidebar expanded
palette-toast-contrast-on = High contrast enabled
palette-toast-contrast-off = High contrast disabled
palette-toast-density = Row density: { $density }
palette-toast-locale-th = Language switched to Thai (ไทย)
palette-toast-locale-en = Language switched to English
palette-toast-refresh = Refreshing book data...
palette-action-settings-appearance = Open Settings: Appearance
palette-action-settings-workflow = Open Settings: Workflow & defaults
palette-action-settings-ledger = Open Settings: Book & security
palette-action-settings-reminders = Open Settings: Reminders & alerts
palette-action-settings-backup = Open Settings: Backup & export
palette-action-settings-mcp = Open Settings: AI & MCP
palette-empty = No matching screens, accounts, or actions.
palette-footer-hint = Use arrow keys to move, Enter to run, and Esc to close.

## Topbar book and auto-lock status
topbar-book-hosted = Hosted
topbar-book-local = Local book
topbar-book-context-aria = Active book and auto-lock: { $name } · { $autoLock }. Open Book & security settings
topbar-autolock-minutes = { $minutes }m
topbar-autolock-hours = { $hours }h
topbar-autolock-hours-minutes = { $hours }h { $minutes }m
topbar-autolock-off = Auto-lock: Off
topbar-autolock-tooltip-on = Auto-locks after { $minutes } min idle.
topbar-autolock-tooltip-off = Auto-lock is disabled (Never). Press Ctrl+Shift+L to lock manually.

## Relative Age Labels
age-today = Today
age-yesterday = Yesterday
age-days-ago = { $count }d ago
age-months-ago = { $count }mo ago
age-years-ago = { $count }yr ago
age-in-days = in { $count }d

## In-App Toast Feedback
toast-dismiss = Dismiss notification
toast-copied = Copied
toast-action-reopen = Reopen
toast-repeat-count = Repeated { $count } times

## Inline Balance Expression Math
balance-expression-hint = Tip: supports + and - math (e.g. 1250.50 + 49.50)
balance-expression-preview = = { $value }

## Credit Cards KPI Strip
cards-kpi-aria = Credit cards summary
cards-kpi-debt = Total debt
cards-kpi-limit = Total credit limit
cards-kpi-utilization = Aggregate utilization
cards-kpi-active-subs = Active sign-up bonuses
cards-kpi-cards-counted = { $count } cards
cards-kpi-unknown-excluded = { $count } excluded
cards-kpi-none = None
cards-kpi-util-low = Low
cards-kpi-util-moderate = Moderate
cards-kpi-util-elevated = Elevated
cards-kpi-util-high = High
cards-kpi-subs-in-flight = In progress
cards-kpi-annual-fees = Annual fees
cards-kpi-af-cards-with-fee = { $count } with fee
cards-kpi-af-due-soon = { $count } due <= 30d

## Credit Cards Quick & Network Filters
cards-filter-quick-aria = Filter credit cards by attribute
cards-filter-all = All
cards-filter-high-util = High util (>30%)
cards-filter-active-sub = Active sign-up bonus
cards-filter-has-fee = Has annual fee
cards-filter-network-aria = Filter credit cards by network
cards-filter-network-all = All networks
cards-filter-showing-count = Showing { $shown } of { $total }
cards-filter-clear = Clear filters
cards-filter-empty = No credit cards match the current filters.

## Per-Card Utilization Progress Bar
card-utilization-aria = Credit utilization
card-utilization-aria-named = { $name } credit utilization
card-utilization-over-limit = Over limit

## Credit Card Due-Day Countdown Pills
card-due-today = Due today
card-due-tomorrow = Due tomorrow
card-due-in-days = Due in { $days }d

## Credit Card Autopay & Statement Close Badges
card-autopay-badge-on = Autopay
card-autopay-badge-manual = Manual pay
card-autopay-tooltip-on = Autopay enabled ({ $mode })
card-autopay-tooltip-manual = Manual payment required
card-autopay-tooltip-manual-balance = Manual payment required - card has an open balance
card-close-today = Closes today
card-close-in-days = Closes in { $days }d
card-close-day = Closes day { $day }
card-close-tooltip-day = Statement closes on day { $day }

## Credit Card Annual-Fee Renewal Countdown Pills
card-af-overdue = Fee overdue
card-af-due-today = Fee due today
card-af-due-in-days = Fee due in { $days }d
card-af-next-in-days = Next fee in { $days }d

## Bank Accounts KPI Strip
bank-kpi-aria = Bank accounts summary
bank-kpi-total = Total cash
bank-kpi-checking = Checking
bank-kpi-savings = Savings
bank-kpi-gift-cash = Gift cards & cash
bank-kpi-top-apy = Highest APY
bank-kpi-high-yield = High yield
bank-kpi-accounts-counted = { $count } accounts
bank-kpi-unknown-excluded = { $count } excluded
bank-kpi-no-apy = No APY set
bank-kpi-est-interest = Est. annual interest
bank-kpi-est-interest-monthly = ~{ $amount }/mo
bank-kpi-est-interest-earning = { $count } earning
bank-kpi-no-est-interest = No earning accounts
bank-est-interest-per-year = ~{ $amount }/yr

## Bank Accounts Kind & Yield Filters
bank-filter-kind-aria = Filter bank accounts by type
bank-filter-yield-aria = Filter bank accounts by yield or promo
bank-filter-all = All
bank-filter-yield-all = All rates
bank-filter-high-yield = High-yield (>= 3%)
bank-filter-promo-active = Promo active
bank-filter-promo-expiring = Promo expiring <= 30d
bank-filter-showing-count = Showing { $shown } of { $total }
bank-filter-clear = Clear filters
bank-filter-empty = No bank accounts match the current filter.

## Bank Accounts Promo Countdown Badges
bank-promo-ends-today = Promo ends today
bank-promo-ends-tomorrow = Promo ends tomorrow
bank-promo-ends-in-days = Promo ends in { $days }d
bank-promo-expired = Promo expired
bank-promo-rate-label = { $rate } promo
bank-promo-compact-today = Ends today
bank-promo-compact-tomorrow = Ends tomorrow
bank-promo-compact-in-days = Ends in { $days }d
bank-promo-compact-expired = Expired

## Credit Cards & Bank Accounts Person Filter
cards-cash-no-person-matches = No matching accounts for { $person }.
cards-cash-show-everyone = Show everyone

## Net Worth Period-over-Period Delta KPI Cards
nw-kpi-aria = Net worth period-over-period summary
nw-kpi-vs-prior = vs. Prior snapshot
nw-kpi-ytd = YTD change
nw-kpi-ath = All-time high
nw-kpi-since-date = Since { $date }
nw-kpi-at-peak = At peak
nw-kpi-from-peak = { $delta } from peak
nw-kpi-needs-history = Needs 2+ snapshots

## Net Worth Timeframe Selector
nw-timeframe-aria = Snapshot timeframe
nw-tf-3m = 3M
nw-tf-6m = 6M
nw-tf-1y = 1Y
nw-tf-ytd = YTD
nw-tf-all = All
nw-tf-empty = No snapshots in this timeframe.
nw-tf-show-all = Clear filters

## Net Worth Interactive Chart Crosshair & Readout
nw-chart-hover-hint = Hover or use Left/Right arrow keys to inspect a snapshot.
nw-chart-readout-assets = Assets
nw-chart-readout-liabilities = Liabilities
nw-chart-readout-change = vs. prev
nw-chart-keyboard-aria = Net worth history chart. Focus and use Left or Right arrow keys to inspect snapshots, Escape to clear.
nw-chart-masked = Chart hidden while amounts are masked
nw-sheet-col-delta = Change vs. prev

## Net Worth Chart Overlay Series Toggles
nw-series-toggle-aria = Chart overlay series
nw-series-net-worth = Net worth
nw-series-assets = Assets
nw-series-liabilities = Liabilities

## Investments KPI Strip & Asset-Mix Bar
inv-kpi-aria = Investments summary
inv-kpi-total = Total invested
inv-kpi-brokerage = Brokerage
inv-kpi-crypto = Crypto
inv-kpi-receivables = Receivables & inflows
inv-kpi-mix-label = Asset mix
inv-kpi-mix-masked = Proportions hidden while amounts are masked
inv-kpi-mix-receivables = Receivables
inv-kpi-mix-inflows = Expected inflows
inv-kpi-mix-other = Other assets
inv-kpi-accounts-counted = { $count } accounts
inv-kpi-excluded = { $count } excluded

## Retirement KPI Strip & Person Filter
ret-kpi-aria = Retirement summary
ret-kpi-total = Total retirement
ret-kpi-tax-deferred = Tax-deferred (401k / Trad.)
ret-kpi-tax-free = Tax-free (Roth)
ret-kpi-hsa-other = HSA / Other
ret-kpi-accounts-counted = { $count } accounts
ret-kpi-excluded = { $count } excluded
ret-no-person-matches = No retirement accounts for { $person }.
ret-show-everyone = Show everyone

## Assets & Property KPI Strip
assets-kpi-aria = Assets and property summary
assets-kpi-properties = Properties value
assets-kpi-vehicles = Vehicles value
assets-kpi-loans = Total loans
assets-kpi-equity = Net equity
assets-kpi-equity-sub = Assets minus loans
assets-kpi-ltv-pill = { $pct } LTV
assets-kpi-properties-counted = { $count } valued
assets-kpi-vehicles-counted = { $count } valued
assets-kpi-loans-counted = { $count } loans
assets-kpi-excluded = { $count } excluded

## Vehicle Warranty Mileage & Expiration Telemetry
veh-warranty-miles-aria = Warranty mileage usage
veh-warranty-miles-aria-named = { $name } warranty mileage usage
veh-warranty-miles-ratio = { $current } / { $cap } mi
veh-warranty-miles-left = { $miles } mi left
veh-warranty-miles-over = Over by { $miles } mi
veh-warranty-expires-today = Expires today
veh-warranty-expires-in-days = Expires in { $days }d
veh-warranty-expired = Expired

## Loans Summary & Payoff Telemetry
loans-summary-aria = Loans summary
loans-summary-monthly-label = Monthly payments
loans-summary-weighted-apr-label = Weighted avg APR
loans-summary-avg-apr-label = Avg APR
loans-summary-count-label = Active loans
loans-summary-count-value = { $count } active
loan-apr-pill = { $rate } APR
loan-apr-tier-fresh = Low
loan-apr-tier-info = Moderate
loan-apr-tier-aging = Elevated
loan-apr-tier-stale = High
loan-payment-monthly = { $amount }/mo
loan-payment-cadence = { $amount } { $cadence }
loan-payoff-pct = { $pct }% paid off
loan-payoff-compact = { $pct }% paid
loan-payoff-aria = Loan payoff progress
loan-payoff-aria-named = { $name } payoff progress
loan-payoff-masked = Payoff progress hidden

## Budget Monthly Cashflow KPI Strip
budget-kpi-aria = Monthly cashflow summary
budget-kpi-income = Monthly income
budget-kpi-outflow = Monthly bills & outflow
budget-kpi-net-cashflow = Monthly net
budget-kpi-surplus = Net surplus
budget-kpi-deficit = Net deficit
budget-kpi-savings-rate = Savings rate
budget-kpi-rate-strong = Strong
budget-kpi-rate-modest = Modest
budget-kpi-rate-deficit = Deficit
budget-kpi-no-income = No income
budget-kpi-annual-aria = Annualized cashflow estimate (x12)
budget-kpi-annual-income = Est. annual income
budget-kpi-annual-outflow = Est. annual bills
budget-kpi-annual-net-cashflow = Annual net
budget-period-toggle-aria = Cashflow display period
budget-period-monthly = Monthly
budget-period-annualized = Annualized (x12)

## Budget Month Stepper
budget-month-prev = Prev
budget-month-next = Next
budget-month-current = Current
budget-month-stepper-aria = Budget month navigation

## Budget Top Spending Categories Breakdown
budget-cat-breakdown-title = Top spending categories
budget-cat-other = Other
budget-cat-uncategorized = Uncategorized
budget-cat-breakdown-masked = Category spend breakdown hidden
budget-cat-breakdown-aria = Top monthly spending categories breakdown

## Budget Bills Quick Search & Filters
budget-bills-search-placeholder = Search bills, categories, notes...
budget-bills-search-clear = Clear bill search
budget-filter-cadence-aria = Filter bills by cadence
budget-filter-cadence-all = All
budget-filter-cadence-monthly = Monthly
budget-filter-cadence-annual = Annual
budget-filter-cadence-other = Other
budget-filter-autopay-aria = Filter bills by autopay
budget-filter-autopay-all = All
budget-filter-autopay-auto = Autopay
budget-filter-autopay-manual = Manual pay
budget-bills-showing-count = Showing { $shown } of { $total }
budget-bills-empty-filtered = No bills match the current search or filters.
budget-bills-clear-filters = Clear filters

## Contributions Tax-Year Stepper & Household Progress Header
contrib-year-stepper-aria = Contribution tax year navigation
contrib-year-prev = Prev
contrib-year-next = Next
contrib-year-current = Current
contrib-kpi-aria = Household contribution progress summary
contrib-kpi-contributed = Total contributed
contrib-kpi-cap = Total annual cap
contrib-kpi-remaining = Total remaining room
contrib-kpi-progress = Overall progress
contrib-kpi-progress-aria = Household contribution progress
contrib-kpi-over-cap-pill = { $count } over cap
contrib-kpi-rooms-maxed = { $maxed } of { $total } rooms maxed
contrib-kpi-no-caps = No caps set
contrib-quick-log-btn = + Log
contrib-quick-log-aria = Log contribution for { $person } { $subtype }
contrib-fill-remaining = Fill remaining ({ $amount })
contrib-fill-remaining-masked = Fill remaining
contrib-logged-toast = Contribution logged for { $account }.
contrib-deadline-closed = Window closed { $date }
contrib-deadline-filing-today = IRA/HSA deadline today!
contrib-deadline-filing-window = IRA/HSA window: { $days }d left ({ $date })
contrib-deadline-year-end-today = Year-end today · IRA/HSA until { $date }
contrib-deadline-year-end-in-days = Year-end in { $days }d · IRA/HSA until { $date }
contrib-deadline-future = Tax year { $year } starts { $date }
contrib-deadline-tooltip = Workplace plans (401(k)/403(b)) close { $calendarDate } · IRA/HSA filing deadline { $filingDate }

## Tax Payments KPI Strip & Quarterly Status Pills
tax-kpi-aria = Tax payments summary for selected year
tax-kpi-credited = Total credited
tax-kpi-fees = Processor fees
tax-kpi-outlay = Total outlay
tax-kpi-fee-rate = Effective fee rate
tax-kpi-fee-none = No fees
tax-kpi-fee-low = Low fee
tax-kpi-fee-high = High fee
tax-quarter-pills-aria = Quarterly estimated tax status
tax-quarter-label = Q{ $quarter }
tax-quarter-paid = Paid
tax-quarter-unpaid = No payments
tax-quarter-filter-active = Showing Q{ $quarter } payments ({ $shown } of { $total })
tax-quarter-filter-clear = Show all quarters
tax-quarter-empty-filtered = No tax payments recorded for Q{ $quarter }.
tax-copy-ref-title = Copy confirmation reference
tax-copied-ref = Confirmation reference copied
tax-ref-pill-masked = Ref ••••••••
tax-badge-credited = Credited
tax-badge-fee-on-top = fee on top
tax-badge-no-fee = No fee
tax-fee-on-top-tooltip = Charged on top of credited tax amount

## Education Student KPI Strip
edu-kpi-aria = Education student summary
edu-kpi-credits = Completed credits
edu-kpi-in-progress = In-progress credits
edu-kpi-gpa = Cumulative GPA
edu-kpi-funding = Total funding & aid
edu-kpi-balance = 529 / Education balance
edu-kpi-courses-count = { $count } courses
edu-kpi-graded-count = { $count } graded
edu-kpi-entries-count = { $count } entries
edu-kpi-accounts-count = { $count } open accounts
edu-kpi-excluded = { $count } excluded

## Education Courses Status Filter Chips & Quick Search
edu-courses-filter-status-aria = Filter courses by status
edu-courses-filter-all = All
edu-courses-filter-enrolled = Enrolled
edu-courses-filter-completed = Completed
edu-courses-filter-planned = Planned
edu-courses-filter-other = Other
edu-courses-filter-search-placeholder = Search courses, subject, term, grade, notes...
edu-courses-filter-search-clear = Clear course search
edu-courses-filter-showing-count = Showing { $shown } of { $total }
edu-courses-filter-clear = Clear filters
edu-courses-filter-empty = No courses match the current search or filters.

## Insurance Annualized Premium KPI Strip & Manual-Pay Warning
ins-kpi-aria = Insurance summary
ins-kpi-annual = Annualized premium
ins-kpi-monthly = Monthly equivalent
ins-kpi-monthly-sub = Average per month
ins-kpi-active = Active policies
ins-kpi-no-active = No active policies
ins-kpi-priced-count = { $count } priced
ins-kpi-excluded = { $count } excluded
ins-kpi-manual-pay-count = { $count } manual pay
ins-kpi-all-autopay = All on autopay
ins-kpi-renewals = Renewing soon (<= 30d)
ins-kpi-renewals-due = Due within 30 days
ins-kpi-renewals-none = None in next 30 days
ins-kpi-overdue-count = { $count } overdue
ins-kpi-coverage = Total coverage
ins-kpi-coverage-count = { $count } with coverage
ins-kpi-coverage-none = No coverage limits recorded
ins-kpi-deductible = Max deductible
ins-kpi-deductible-total = Total: { $amount }
ins-kpi-deductible-count = { $count } with deductible
ins-kpi-deductible-none = No deductibles recorded
ins-form-toggle-add = Add policy
ins-form-toggle-hide = Hide form
ins-manual-pay-badge = Manual pay
ins-manual-pay-tooltip = Not on autopay - renew manually before due date
ins-person-filter-aria = Filter policies by person
ins-person-filter-all = Everyone
ins-type-filter-aria = Filter policies by type
ins-type-filter-all = All
ins-type-auto = Auto
ins-type-home = Home
ins-type-life = Life
ins-type-health = Health
ins-type-umbrella = Umbrella
ins-type-renters = Renters
ins-type-disability = Disability
ins-type-other = Other
ins-filter-empty = No policies match the current filters.
ins-clear-filters = Clear filters

## Loyalty Category Filters & Summary KPI Strip
loy-kpi-aria = Loyalty summary
loy-kpi-programs = Programs
loy-kpi-programs-empty = No programs
loy-kpi-breakdown-airline = Airline { $count }
loy-kpi-breakdown-hotel = Hotel { $count }
loy-kpi-breakdown-bank = Bank { $count }
loy-kpi-breakdown-other = Other { $count }
loy-kpi-points = Total points / miles
loy-kpi-known-count = { $count } with balance
loy-kpi-unknown-count = { $count } unknown
loy-kpi-expiring = Expiring soon (<= 60d)
loy-kpi-expiring-due = Expiring within 60 days
loy-kpi-expiring-none = None in next 60 days
loy-kpi-expired-count = { $count } expired
loy-kpi-top-program = Top program
loy-kpi-top-none = No known balances
loy-filter-person-aria = Filter loyalty programs by person
loy-filter-person-all = Everyone
loy-filter-category-aria = Filter loyalty programs by category
loy-filter-category-all = All
loy-filter-category-airline = Airline
loy-filter-category-hotel = Hotel
loy-filter-category-bank = Bank
loy-filter-category-other = Other
loy-filter-empty = No loyalty programs match the current filters.
loy-filter-clear = Clear filters

## Loyalty Sold / Redeemed Points Summary & CPP Telemetry
loy-sold-summary-aria = Redeemed and sold points summary
loy-sold-summary-title = Redeemed / sold
loy-sold-points-label = Points redeemed
loy-sold-proceeds-label = Realized value
loy-sold-count = { $count } redemptions
loy-cpp-label = Avg value
loy-cpp-value = { $cpp } cpp

## Reminders Horizon Filters & Urgent Summary
ag-horizon-filter-aria = Filter reminders by due horizon
ag-horizon-all = All
ag-horizon-overdue = Overdue
ag-horizon-7d = Next 7d
ag-horizon-30d = Next 30d
ag-horizon-empty = No reminders fall in this time horizon.
ag-horizon-reset = Show all reminders
ag-urgent-overdue = { $count } overdue
ag-urgent-7d = { $count } due in 7d
ag-urgent-none = No urgent deadlines
ag-open-in-screen = Open in { $screen }
ag-open-action = Open
ag-open-in-screen-aria = Open { $title } in { $screen }

## Backup & Export Guided Cards & Secrets Warning
backup-guide-encrypted-badge = Encrypted · Argon2id + AES-256-GCM
backup-guide-encrypted-summary = Full encrypted copy of your CaiShen book directory, unlocked with your existing password.
backup-guide-encrypted-item-tables = All financial registers, balances, budgets, and history
backup-guide-encrypted-item-attachments = All encrypted file attachments and audit log entries
backup-guide-encrypted-item-passphrase = Password is never written to the backup folder
backup-guide-hosted-item-server = Runs directly on your household host into its configured backup directory
backup-guide-hosted-item-encrypted = Book remains encrypted with Argon2id + AES-256-GCM; never downloaded to this device
backup-guide-csv-badge = Unencrypted plaintext CSV
backup-guide-csv-warning-title = Plaintext file notice
backup-guide-csv-warning-body = Exported CSV files are not encrypted once written to disk. With "Include secrets" off, passwords, PINs, full numbers, and secret notes stay excluded.
backup-guide-csv-danger-title = Plaintext secrets export enabled
backup-guide-csv-danger-body = Secrets (passwords, PINs, full numbers, and secret notes) will be written in unencrypted plaintext. Store this CSV in an encrypted location or securely shred it immediately after use.
backup-guide-toast-backup-ok = Encrypted backup saved ({ $files } files, { $size }).
backup-guide-toast-hosted-backup-ok = Encrypted server backup completed.
backup-guide-toast-csv-ok = Exported "{ $register }" CSV ({ $rows } rows).

# Settings sidebar quick search
settings-search-placeholder = Find a setting...
settings-search-clear = Clear settings search
settings-search-empty = No matching settings
settings-search-reset = Clear search
settings-blade-keywords-appearance = theme, dark, light, oled, grexa, spreadsheet, boxes, view mode, density, compact, spacious, high contrast, reduced motion, accessibility, sidebar counts, mask amounts, privacy mode, privacy
settings-blade-keywords-workflow = start screen, default status, open, closed, date format, iso, clipboard, auto-clear, pin, card number, zero balances, enter, quick save, confirm delete, sidebar, optional modules, auto-collapse, spreadsheet
settings-blade-keywords-language = language, locale, english, thai, system default, translation, region
settings-blade-keywords-ledger-security = auto-lock, never, idle, timeout, password, rekey, currency, reporting currency, timezone, time zone, staleness, fresh, aging, needs review, business entities, health check, diagnostics, audit log, setup wizard, lock book, host, connection
settings-blade-keywords-reminders = reminders, alerts, notifications, desktop, os notifications, document expiry, policy renewal, warranty, odometer, miles, promo rate, sign-up bonus, annual fee, tax installment, rate lock, manual premium, lead time
settings-blade-keywords-backup-export = backup, export, csv, encrypted, argon2, aes, plaintext, secrets, server backup, restore, archive, download
settings-blade-keywords-ai-mcp = ai, mcp, model context protocol, claude, chatgpt, gemini, grok, oauth, pkce, scopes, tools, resources, prompts, stdio, streamable http, remote, tls, bearer token, endpoint
settings-blade-keywords-about = about, version, license, gpl, open source, credits, attributions, runtime, system info, shortcuts, support

# Settings Appearance live density preview
settings-density-preview-title = Live row density preview
settings-density-preview-pill-compact = Compact · Tight rows (30px)
settings-density-preview-pill-normal = Normal · Balanced (44px)
settings-density-preview-pill-spacious = Spacious · Extra breathing room (60px)
settings-density-preview-col-account = Account
settings-density-preview-col-type = Type
settings-density-preview-col-balance = Balance
settings-density-preview-sample-checking = Sample Checking
settings-density-preview-sample-savings = Sample Savings
settings-density-preview-sample-card = Sample Credit Card
settings-density-preview-type-checking = Checking
settings-density-preview-type-savings = Savings
settings-density-preview-type-card = Credit card

# Settings AI & MCP toolset comparison, scopes matrix, and copy feedback
settings-mcp-table-title = Toolset profiles
settings-mcp-table-desc = Compare the three official CaiShen MCP toolset profiles to match your workflow and context budget.
settings-mcp-table-col-profile = Profile
settings-mcp-table-col-tools = Tools
settings-mcp-table-col-summary = Included capabilities
settings-mcp-table-tools-count = { $count } tools
settings-mcp-table-core-desc = Full book management (accounts, balances, budget, tax, contributions, insurance, loyalty, identity, education, property, backup/health)
settings-mcp-table-daily-desc = Everyday balance checks, Needs review, reminders, budget, credit cards & quick queries
settings-mcp-table-readonly-desc = Strictly read-only inspection & reporting (no mutations)
settings-mcp-table-note = Switch profiles dynamically with enable_toolset. Permission scopes remain enforced independently: ledger:read and ledger:write are ON by default, while ledger:secrets, ledger:delete, and ledger:admin stay strictly opt-in OFF.
settings-mcp-scope-default-on = Default ON
settings-mcp-scope-optin-off = Opt-in OFF
settings-mcp-scope-read-desc = Read accounts, balances, net worth, reminders, and reports
settings-mcp-scope-write-desc = Record balances, create or update book entries
settings-mcp-scope-secrets-desc = Reveal stored login passwords, PINs, card numbers, and secret notes
settings-mcp-scope-delete-desc = Permanently delete book records and attachments
settings-mcp-scope-admin-desc = Run backups, health diagnostics, compaction, and book administration
settings-mcp-copied = ✓ Copied
settings-mcp-copy-url = Copy URL
settings-mcp-copy-command = Copy command
settings-mcp-copy-toast = Copied { $target } to clipboard.
settings-mcp-copy-error-toast = Could not copy to clipboard.

# Loading skeleton accessible status labels
loading-screen = Loading...
att-loading = Loading attachments...

# Quick Hide zero balance toggle chip
hide-zero-balances-chip = Hide zero
hide-zero-balances-tooltip-on = Zero-balance accounts are hidden (unknown balances stay visible). Click to show all.
hide-zero-balances-tooltip-off = Hide accounts with a known zero balance (unknown balances stay visible)

# Boundary screens polish (LockCurtain, DisconnectedScreen, ScreenErrorBoundary)
lock-curtain-enter-hint = Press Enter to unlock
disconnected-copy-host = Copy host URL
disconnected-retry-failed = Still unable to reach the server. Check your connection and try again.
disconnected-retry-count = Retry attempt #{ $count }
screen-error-go-register = Go to Register

# Passphrase strength meter
passphrase-strength-aria = Password strength
passphrase-strength-too-short = Too short ({ $count }/{ $min })
passphrase-strength-fair = Fair
passphrase-strength-good = Good
passphrase-strength-strong = Strong
passphrase-check-min-chars = At least { $min } characters
passphrase-check-match = Passwords match

# Civil date quick-fill chip
date-fill-today = Today
date-fill-today-tooltip = Set to today ({ $date })

# Person color swatches, live chip preview, and additional owners picker
person-color-presets-aria = Owner accent color presets
person-chip-preview-label = Badge preview
person-chip-preview-placeholder = New person
person-created-toast = Added { $name }.
additional-owners-selected-count = { $count ->
    [one] { $count } additional owner selected
   *[other] { $count } additional owners selected
}

# Register quick Account Kind filter chips
register-kind-filter-aria = Filter register by account kind
register-kind-group-banks = Banks & cash
register-kind-group-retirement = Retirement
register-kind-group-education = Education
register-kind-group-other = Other

# Net worth asset mix bucket breakdown bar
nw-bucket-bar-title = Asset mix
nw-bucket-bar-aria = Net worth asset mix breakdown
nw-bucket-debt-ratio = Debt-to-assets: { $pct }
nw-bucket-debt-only = Liabilities only
nw-bucket-nav-hint = Open { $bucket }

# Net worth snapshot comparison panel
nw-compare-toggle = Compare snapshots
nw-compare-title = Snapshot comparison
nw-compare-aria = Net worth snapshot comparison
nw-compare-from = From
nw-compare-to = To
nw-compare-swap = Swap
nw-compare-close = Close
nw-compare-col-category = Category
nw-compare-col-from = From
nw-compare-col-to = To
nw-compare-col-delta = Change
nw-compare-col-pct = % Change
nw-compare-row-net-worth = Net worth
nw-compare-span-days = { $days ->
    [one] { $days } day
   *[other] { $days } days
}
nw-compare-same-day = Same day
nw-compare-liability-down = Debt reduced
nw-compare-liability-up = Debt increased

# Investments quick filters
inv-filter-kind-aria = Filter investments by type
inv-filter-all = All
inv-filter-showing-count = Showing { $shown } of { $total }
inv-filter-clear = Clear filters
inv-filter-empty = No investment accounts match the current filter.
inv-filter-no-person-matches = No matching investment accounts for { $person }.

# Investments multi-currency exposure summary strip
inv-currency-aria = Currency exposure summary
inv-currency-title = Currency exposure
inv-currency-count = { $count ->
    [one] { $count } currency
   *[other] { $count } currencies
}
inv-currency-accounts = { $count ->
    [one] { $count } account
   *[other] { $count } accounts
}
inv-currency-missing-fx = Missing FX ({ $count })
inv-currency-unknown-balance = { $count } unknown
inv-currency-masked-note = Balances and shares hidden while amounts are masked
inv-currency-base-badge = Base

# Retirement tax-treatment filter & proportional mix bar
ret-filter-aria = Filter retirement accounts by tax treatment
ret-filter-all = All
ret-filter-tax-deferred = Tax-Deferred
ret-filter-tax-free = Tax-Free (Roth)
ret-filter-hsa-other = HSA & Other
ret-filter-clear = Clear filters
ret-filter-empty = No retirement accounts match the selected tax treatment.
ret-filter-empty-with-person = No { $treatment } retirement accounts for { $person }.
ret-tax-mix-aria = Retirement tax-treatment mix
ret-tax-mix-title = Tax-treatment mix
ret-tax-mix-masked-note = Balances and shares hidden while amounts are masked
ret-tax-mix-excluded = { $count } excluded
ret-tax-mix-filter-hint = Filter by { $treatment }

# Assets & Property person filter
lp-filter-clear = Clear filters
lp-prop-no-person-matches = No properties for { $person }.
lp-veh-no-person-matches = No vehicles for { $person }.
lp-loan-no-person-matches = No loans for { $person }.

# Property equity vs. mortgage debt stacked bar
prop-equity-bar-aria = Property equity and mortgage breakdown
prop-equity-pct-label = Equity { $pct }
prop-equity-ltv-label = LTV { $pct }
prop-equity-paid-off = Paid off (100% equity)
prop-equity-paid-off-short = Paid off
prop-equity-underwater = Underwater
prop-equity-high-ltv = High LTV
prop-equity-debt-label = Debt
prop-equity-net-label = Net equity

# Loan due-day and maturity countdown pills
loan-due-day-label = Due day
loan-due-day-value = Day { $day }
loan-due-today = Due today
loan-due-in-days = Due in { $days }d
loan-due-day-tooltip = Payment due on day { $day } each month
loan-maturity-label = Maturity
loan-maturity-matured = Matured
loan-maturity-today = Matures today
loan-maturity-in-days = Matures in { $days }d
loan-maturity-in-months = Matures in { $months }m
loan-maturity-in-years = Matures in { $years }y
loan-maturity-in-years-months = Matures in { $years }y { $months }m

# Collapsible inline form cards (Assets & property)
lp-form-hide = Hide form
lp-prop-add-toggle = Add property
lp-veh-add-toggle = Add vehicle
lp-loan-add-title = Add loan
lp-loan-add-toggle = Add loan
lp-loan-name = Loan name
lp-loan-created = Added loan { $name }.

# Upcoming bills due-day timeline strip
budget-bills-timeline-aria = Upcoming bills due-day timeline
budget-bills-timeline-week = Due within 7 days
budget-bills-timeline-two-weeks = Next 8-14 days
budget-bills-timeline-later = Later this cycle
budget-bills-timeline-count = { $count ->
    [one] { $count } bill
   *[other] { $count } bills
}
budget-bills-timeline-today = Today
budget-bills-timeline-in-days = in { $days }d
budget-bills-timeline-more = +{ $count } more
budget-bills-timeline-none = No bills due
budget-bills-timeline-foreign-note = +{ $count } other currency

# Budget income quick search, cadence filter & collapsible forms
budget-income-search-placeholder = Search income, person, cadence, notes...
budget-income-search-clear = Clear income search
budget-income-cadence-aria = Filter income by cadence
budget-income-empty-filtered = No income lines match the current search or filters.
bgt-form-hide = Hide form
bgt-inc-add-toggle = Add income

# Contributions person and bucket filters
contrib-ignore-person = Ignore { $name }
contrib-unignore-person = Stop ignoring { $name }
contrib-ignored-count = { $count } ignored
contrib-unignore-all = Stop ignoring all
contrib-filter-bucket-aria = Filter contributions by bucket
contrib-filter-all = All
contrib-filter-showing-count = Showing { $shown } of { $total }
contrib-filter-clear = Clear filters
contrib-filter-rooms-empty = No contribution rooms match the current filters.
contrib-filter-limits-empty = No contribution limits match the current filters.
contrib-filter-entries-empty = No contribution entries match the current filters.

# Tax payments year stepper & person filter
tax-year-stepper-aria = Tax year navigation
tax-year-prev = Prev
tax-year-next = Next
tax-year-current = Current
tax-year-empty-for-year = No tax year recorded for { $year } yet.
tax-person-filter-aria = Filter tax payments by person
tax-person-filter-all = Everyone
tax-person-empty-filtered = No tax payments recorded for { $person } in { $year }.
tax-filter-clear = Clear filters

# Tax payments jurisdiction breakdown & filter strip
tax-jurisdiction-aria = Tax payments by jurisdiction
tax-jurisdiction-all = All jurisdictions
tax-jurisdiction-federal = Federal
tax-jurisdiction-state = State
tax-jurisdiction-local = Local
tax-jurisdiction-other = Other
tax-jurisdiction-fee-on-top = +{ $fee } fee
tax-jurisdiction-filter-active = Showing { $jurisdiction } payments ({ $shown } of { $total })
tax-jurisdiction-empty-filtered = No { $jurisdiction } tax payments match the current filters.
tax-filters-clear = Clear filters

# Education degree completion progress bar & term filter
edu-degree-progress-title = Degree progress
edu-degree-progress-aria = Degree completion progress
edu-degree-progress-pct = { $pct }% complete
edu-degree-progress-gpa = GPA { $gpa }
edu-degree-progress-completed = Completed: { $credits }
edu-degree-progress-in-progress = In progress: { $credits }
edu-degree-progress-planned = Planned: { $credits }
edu-degree-progress-of-target = of { $target } credits
edu-degree-progress-total-tracked = { $total } credits tracked
edu-courses-filter-term-aria = Filter courses by term
edu-courses-filter-all-terms = All terms

# Education funding breakdown proportional bar
edu-funding-kind-other = Other
edu-funding-breakdown-aria = Education funding breakdown
edu-funding-breakdown-title = Funding breakdown
edu-funding-breakdown-entries = { $count } entries
edu-funding-breakdown-other-currency = { $count } in other currencies
edu-funding-breakdown-masked-note = Funding amounts and shares hidden while amounts are masked
edu-funding-breakdown-filter-hint = Filter funding by { $source }
edu-funding-breakdown-clear-filter = Clear filters
edu-funding-breakdown-filter-empty = No funding entries match this source filter.

# Benefits screen QoL overhaul (Wave 16)
ben-kpi-aria = Benefits summary
ben-kpi-total = Tracked benefits
ben-kpi-total-sub = { $visible } of { $total } records
ben-kpi-total-all = All household benefits
ben-kpi-people = People covered
ben-kpi-people-sub = of { $total } household members
ben-kpi-portals = Portal links
ben-kpi-portals-all = All have portal URLs
ben-kpi-portals-missing = { $count } without portal URL
ben-kpi-login-ready = Login ready
ben-kpi-login-ready-sub = { $count } with username
ben-search-placeholder = Filter benefits...
ben-search-clear = Clear benefits search
ben-filter-empty = No benefits records match the current filters.
ben-clear-filters = Clear filters
ben-copy-username-aria = Copy portal username for { $name }
ben-copy-url-aria = Copy portal URL for { $name }
ben-copy-url-label = Copy URL
ben-copied-pill = Copied
ben-copied-username = Copied username for { $name }.
ben-copied-url = Copied portal URL for { $name }.
ben-form-toggle-add = Add benefit
ben-form-toggle-hide = Hide form
ben-form-edit-title = Edit benefits record

# Insurance policy renewal countdown pills (Wave 17)
ins-renewal-overdue = Renewal overdue ({ $days }d)
ins-renewal-today = Renews today
ins-renewal-in-days = Renews in { $days }d

# Loyalty points expiration countdown pills (Wave 17)
loy-expiry-none = No expiry
loy-expiry-expired = Expired ({ $days }d ago)
loy-expiry-today = Expires today
loy-expiry-in-days = Expires in { $days }d

# Loyalty quick points adjustment and collapsible form (Wave 17)
loy-prog-form-toggle-add = Add program
loy-prog-form-toggle-hide = Hide form
loy-quick-adjust-aria = Quick points adjustment for { $name }
loy-quick-adjust-preset-aria = Adjust { $name } by { $delta } { $unit }
loy-quick-adjust-input-aria = Custom { $unit } adjustment for { $name }
loy-quick-adjust-placeholder = +2500 or -500
loy-quick-adjust-apply = Apply
loy-quick-adjust-invalid = Enter a non-zero whole number (for example +2500 or -500).
loy-quick-adjust-negative = Points balance cannot drop below zero.
loy-quick-adjust-saved = Adjusted { $name } by { $delta } (now { $balance } { $unit }).
loy-quick-adjust-saved-masked = Adjusted points balance for { $name }.

# Reminders category filter chips (Wave 17)
ag-cat-filter-aria = Filter reminders by category
ag-cat-all = All
ag-cat-cards = Cards & promos
ag-cat-bonuses = Sign-up bonuses
ag-cat-insurance = Insurance
ag-cat-identity = Identity
ag-cat-vehicles = Vehicles
ag-cat-tax = Tax
ag-cat-budget = Budget & bills
ag-cat-contributions = Contributions
ag-cat-other = Other
ag-filter-showing-count = Showing { $shown } of { $total } reminders
ag-filter-clear = Clear filters
ag-filter-empty = No reminders match the active filters.

# Reminders urgency group headers (Wave 17)
ag-urgency-overdue = Overdue
ag-urgency-this-week = Due this week (0-7d)
ag-urgency-this-month = Due this month (8-30d)
ag-urgency-later = Later (31d+)

# Backup freshness status card & CSV quick-selection presets (Wave 17)
bk-freshness-title = Backup freshness
bk-freshness-never = Never backed up
bk-freshness-today = Backed up today
bk-freshness-days-ago = Backed up { $days }d ago
bk-freshness-overdue = Backup overdue ({ $days }d ago)
bk-freshness-last-date = Last recorded backup: { $date }
bk-freshness-never-hint = Run an encrypted backup to protect your book against device loss.
bk-freshness-overdue-hint = Over 30 days since your last recorded backup. Create a fresh encrypted copy soon.
bk-freshness-aging-hint = Consider creating a fresh encrypted backup to keep your archive current.
bk-freshness-fresh-hint = Your encrypted backup is up to date.
bk-csv-presets-label = Quick filter
bk-csv-preset-all = All tables
bk-csv-preset-financial = Financial only
bk-csv-preset-household = Household & docs
bk-csv-preset-safe = Safe / non-secret
bk-csv-table-count = { $shown } / { $total } tables
bk-csv-popular-label = Popular tables
bk-csv-format-safe = UTF-8 CSV · Secrets excluded
bk-csv-format-secrets = UTF-8 CSV · Plaintext secrets included

# Settings -> People blade: linked account usage badges, archive guard & swatch picker (Wave 18)
settings-blade-people = People
settings-blade-keywords-people = people, household, members, owner, owners, person, color, swatch, accent, archive, relationship
settings-people-reorder-hint = Drag people or use the arrows to change their order in the person selector.
settings-people-subtitle = Manage household members, owner accent colors, and linked account usage.
settings-people-active-heading = Active members ({ $count })
settings-people-archived-heading = Archived members ({ $count })
settings-people-empty = No household members added yet.
settings-people-usage-open =
    { $count ->
        [one] { $count } open account
       *[other] { $count } open accounts
    }
settings-people-usage-closed-only =
    { $count ->
        [one] { $count } closed account
       *[other] { $count } closed accounts
    }
settings-people-usage-none = No accounts
settings-people-guard-sole-active = Sole active household member. Add or restore another person before archiving.
settings-people-guard-open-accounts =
    { $count ->
        [one] Owns { $count } open account. Reassign or close it before archiving if you want a clean handover.
       *[other] Owns { $count } open accounts. Reassign or close them before archiving if you want a clean handover.
    }
settings-people-edit-color = Edit color
settings-people-close-color = Done
settings-people-archive-btn = Archive
settings-people-unarchive-btn = Restore
settings-people-archived-badge = Archived
settings-people-color-updated-toast = Updated accent color for { $name }.
settings-people-archived-toast = Archived { $name }.
settings-people-restored-toast = Restored { $name }.

# Settings -> Reminders & Alerts blade: live lead-days horizon preview (Wave 18)
settings-reminders-preview-title = Alert horizon preview
settings-reminders-preview-desc = Live comparison of each reminder category's lead window before a due date.
settings-reminders-preview-scale = Scale: 0-{ $days }d
settings-reminders-preview-os-enabled = OS notifications enabled
settings-reminders-preview-os-paused = OS notifications paused
settings-reminders-preview-days-badge = { $days }d
settings-reminders-preview-invalid = Invalid
settings-reminders-preview-trigger-with-date = Alerts start { $days }d before due date (through { $date })
settings-reminders-preview-trigger-same-day = Alerts on due date ({ $date })
settings-reminders-preview-trigger-no-date = Alerts start { $days }d before due date
settings-reminders-preview-trigger-same-day-no-date = Alerts on due date
settings-reminders-preview-warranty-miles = Warranty mileage alert: within { $miles } miles remaining
settings-reminders-preview-coalesce-hint = Only derived reminders mirror to OS alerts (stale balances are never pushed). Bursts of more than 3 new alerts coalesce into a single summary notification.
settings-reminders-restore-defaults = Restore recommended defaults
settings-reminders-restore-defaults-hint = Populates recommended lead days into the form so you can review and save.

# Settings -> Preferences blade: Reset view & layout defaults (Wave 18)
settings-reset-layout-title = Reset view & layout defaults
settings-reset-layout-desc = Restore visual appearance, sidebar layout, and register column preferences on this device to factory defaults.
settings-reset-layout-resets-heading = Will be reset
settings-reset-layout-resets-body = Theme, density, high contrast, reduced motion, Boxes/Spreadsheet view mode, sidebar collapse and section layout, sidebar counts, hide-zero and masked-amount toggles, and custom column widths.
settings-reset-layout-preserved-heading = Untouched
settings-reset-layout-preserved-body = Encrypted book data, passwords, auto-lock timeout, language, date format, recent books, reminders, and hosted server connection.
settings-reset-layout-trigger = Reset view & layout defaults
settings-reset-layout-confirm-prompt = Reset view and layout settings on this device to factory defaults?
settings-reset-layout-confirm = Confirm reset
settings-reset-layout-cancel = Cancel
settings-reset-layout-toast = View and layout defaults restored.

# Settings -> Ledger & Security: Encryption & Passphrase Security overview card (Wave 18)
settings-security-overview-title = Encryption & password security
settings-security-overview-desc = Live encryption, auto-lock, and password readiness posture for this book.
settings-security-badge-cipher = Argon2id + AES-256-GCM · Always encrypted
settings-security-badge-autolock-on = Auto-lock: { $minutes }m
settings-security-badge-autolock-off = Auto-lock: Off (manual lock Ctrl+Shift+L)
settings-security-autolock-advisory = Idle auto-lock is disabled for this book. Lock manually with Ctrl+Shift+L whenever you step away.
settings-security-badge-clipboard = Clipboard auto-wipe: { $seconds }s
settings-security-badge-schema = Schema v{ $version }
settings-security-badge-policy = Password policy: >= { $min } Unicode characters
settings-security-tester-toggle = Test a new password strength / Rekey readiness
settings-security-tester-input-label = Candidate password
settings-security-tester-input-placeholder = Type a candidate password to test strength
settings-security-tester-confirm-label = Confirm candidate password (optional)
settings-security-tester-confirm-placeholder = Re-type to verify match
settings-security-tester-clear = Clear
settings-security-tester-memory-note = Checked 100% in memory only. Never saved or transmitted, and wiped immediately when collapsed or locked.
settings-security-rekey-guidance-title = Pre-rekey safety checklist
settings-security-rekey-guidance-body = Create an encrypted backup in Backup & export before rotating your book password, and record the new password in a trusted password manager. CaiShen cannot recover a lost password.

# Settings -> Ledger & Security: Hosted Server & Connection Diagnostics (Wave 18)
settings-hosted-diagnostics-title = Hosted Server & Connection Diagnostics
settings-hosted-diagnostics-desc = Verify HTTPS/TLS host URLs and inspect remote connection posture. Bearer tokens are never displayed or copied.
settings-hosted-mode-label = Connection mode
settings-hosted-mode-hosted = Hosted mode
settings-hosted-mode-local = Local desktop book
settings-hosted-tls-label = Transport security
settings-hosted-tls-posture = TLS 1.2+ HTTPS only
settings-hosted-target-label = Target host
settings-hosted-not-configured = Not configured
settings-hosted-token-label = Bearer token
settings-hosted-token-configured = Configured
settings-hosted-token-not-set = Not set
settings-hosted-url-label = Hosted server URL check
settings-hosted-url-placeholder = https://book.example.com
settings-hosted-copy-url = Copy Host URL
settings-hosted-copy-toast = Copied host URL { $url } to clipboard.
settings-hosted-url-badge-https = HTTPS / TLS verified
settings-hosted-url-badge-http = Plaintext HTTP blocked
settings-hosted-url-badge-invalid = Invalid URL
settings-hosted-url-badge-empty = Enter HTTPS URL
settings-hosted-url-hint-empty = Enter an https:// server URL (for example, https://book.example.com) to verify TLS readiness.
settings-hosted-url-hint-valid = Normalized origin: { $origin }
settings-hosted-url-hint-normalized = Trailing path, query, or fragment stripped for connection origin.
settings-hosted-url-hint-loopback = Loopback host detected - place caishen host behind a TLS reverse proxy for remote devices.
settings-hosted-url-hint-http = HTTPS required (HTTP blocked). CaiShen requires HTTPS/TLS via a reverse proxy such as nginx, Caddy, Tailscale Serve/Funnel, or Cloudflare Tunnel.
settings-hosted-url-hint-credentials = Embedded user:pass@ credentials in URLs are rejected for security. Authenticate with a bearer token instead.
settings-hosted-url-hint-scheme = Only https:// URLs are supported. Non-HTTPS schemes are blocked.
settings-hosted-url-hint-invalid = Enter a valid https:// host URL such as https://book.example.com.

# Mobile bottom navigation bar & More screens touch sheet (Wave 18)
mobile-nav-more = More
mobile-nav-more-aria = More screens
mobile-more-sheet-title = More screens
mobile-more-sheet-subtitle = Jump to any book register or planning screen.
mobile-more-sheet-close = Close screens menu
mobile-nav-overdue-aria = { $count } overdue

# FolderPathInput preview, validation, and 1-click copy (Wave 18)
folder-path-copy-aria = Copy folder path
folder-path-copy-title = Copy folder path to clipboard
folder-path-copied-toast = Copied folder path to clipboard.
folder-path-copy-failed = Could not copy folder path to clipboard.
folder-path-status-absolute = Absolute path
folder-path-status-relative = Relative path - full path recommended
folder-path-status-invalid = Invalid control characters in path
folder-path-status-create-ready = Absolute path - CaiShen book folder

# Floating Back to Top button (Wave 19)
back-to-top-label = Back to top
back-to-top-aria = Scroll back to top

# Screen reader live ARIA announcements (Wave 19)
announce-screen-changed = Navigated to { $screen }
announce-amounts-masked = Privacy mode enabled
announce-amounts-visible = Privacy mode disabled
announce-view-spreadsheet = Switched to Spreadsheet view
announce-view-boxes = Switched to Boxes view
announce-hide-zero-on = Hiding zero-balance accounts
announce-hide-zero-off = Showing zero-balance accounts
announce-locale-th = Language switched to Thai
announce-locale-en = Language switched to English

# WCAG 2.1 AA keyboard skip links (Wave 19)
skip-links-aria = Skip links
skip-to-main = Skip to main content
skip-to-search = Skip to search
skip-to-nav = Skip to navigation

# CollapsibleFormCard polish & Tax/Contributions inline form toggles (Wave 19)
collapsible-editing-badge = Editing
tax-pay-form-toggle-add = Add payment
tax-pay-form-toggle-hide = Hide form
ctr-limit-form-toggle-add = Add limit
ctr-limit-form-toggle-hide = Hide form
ctr-entry-form-toggle-add = Log contribution
ctr-entry-form-toggle-hide = Hide form

settings-auto-collapse-header-in-spreadsheet = Auto-collapse page headers in Spreadsheet mode
screen-header-collapse = Collapse filters & summary ({ $shortcut })
screen-header-expand = Expand filters & summary ({ $shortcut })
screen-header-collapsed = Page header collapsed
screen-header-expanded = Page header expanded
screen-header-toggle = Toggle page header & summary
full-sheet-focus-toggle = Toggle full-sheet focus mode
full-sheet-focus-on = Full-sheet focus mode on
full-sheet-focus-off = Full-sheet focus mode off
person-filter-show-empty = +{ $count } empty
person-filter-hide-empty = Hide empty

# Wave 2 UI chrome, register, search, dialogs & needs review polish
search-table-education-funding = Academic funding
ccol-delete-confirm = Delete custom column "{ $name }" and all values stored in it?
shortcuts-register-f2 = Edit focused cell in Register
register-confirm-unchanged-row = Confirm { $name } unchanged
full-sheet-focus-exit = Exit focus
full-sheet-focus-exit-aria = Exit full-sheet focus mode ({ $shortcut })
ctx-header-collapse = Collapse header
ctx-header-expand = Expand header
ctx-full-sheet-focus-enter = Enter full-sheet focus mode
ctx-full-sheet-focus-exit = Exit full-sheet focus mode
palette-action-settings-people = Open Settings: People
palette-action-settings-language = Open Settings: Language
search-searching = Searching...
person-color-blue = Blue
person-color-emerald = Emerald
person-color-purple = Purple
person-color-amber = Amber
person-color-rose = Rose
person-color-teal = Teal
person-color-indigo = Indigo
person-color-orange = Orange
person-color-sky = Sky
person-color-gold = Gold
review-bulk-close-confirm = { $count ->
    [one] Mark 1 selected account as closed?
   *[other] Mark { $count } selected accounts as closed?
}
bk-browse-csv-aria = Choose CSV export file path
auth-hosted-trust-public-roots = Trust public WebPKI certificate authorities (HTTPS with public CA)
auth-hosted-trust-public-roots-hint = Enable for hosts using a public CA certificate (for example, Let's Encrypt). Leave off to require a pinned PEM certificate.
auth-hosted-cert-pem-optional = Trusted TLS certificate (PEM, optional when trusting public CAs)
sheet-invalid-whole-number = Enter a valid whole number.
bgt-sheet-prepaid-through = Prepaid through { $date }
settings-people-edit-details = Edit details
settings-people-edit-title = Edit person
settings-people-updated-toast = Updated { $name }.
tax-copy-eft-title = Copy EFT number
tax-copied-eft = EFT number copied
tax-eft-pill-masked = EFT ••••••••
bk-book-name-match = Book name matches.
bk-book-name-mismatch = Book name does not match yet (exact case and spacing required).

# Themed confirmation dialogs (UI consistency Wave 3)
confirm-dialog-default-title = Confirm action
confirm-dialog-delete-title = Confirm delete
confirm-dialog-confirm = Confirm
confirm-delete-named-prompt = Permanently delete "{ $name }"? This cannot be undone.
confirm-delete-attachment-prompt = Permanently delete attachment "{ $name }"? This cannot be undone.
confirm-delete-bonus-prompt = Permanently delete sign-up bonus "{ $name }"? This cannot be undone.
confirm-forget-keychain-title = Clear saved credentials
confirm-forget-keychain-prompt = Remove the saved credentials stored in your device keychain? You will need to sign in again next time.
confirm-forget-book-title = Forget saved password
confirm-forget-book-prompt = Remove the saved password for "{ $target }" from your OS keyring? You will need to type your password the next time you unlock it.
confirm-forget-hosted-title = Forget saved token
confirm-forget-hosted-prompt = Remove the saved access token for "{ $target }" from your OS keyring? You will need to enter your token the next time you connect.
confirm-archive-person-title = Archive member
confirm-archive-person-prompt = Archive "{ $name }"? They will be hidden from active filters and new accounts until restored.
confirm-archive-person-open-warning = { $count ->
    [one] { $name } is still listed on 1 open account. Existing accounts remain unchanged.
   *[other] { $name } is still listed on { $count } open accounts. Existing accounts remain unchanged.
}
confirm-reset-layout-title = Reset view and layout
confirm-reset-layout-prompt = Reset column order and visibility for this register back to defaults? Your book data and theme will not be affected.

# Localized sign-up bonus presets, placeholders & additional shortcuts (Wave 6)
sub-preset-title-card-cash = { $name } cash bonus
sub-preset-title-card-points = { $name } points bonus
sub-preset-title-bank-multi = { $name } welcome bonus
sub-preset-title-brokerage = { $name } funding bonus
sub-preset-unit-points = points
sub-preset-unit-debit-uses = debit uses
sub-preset-req-card-spend = Qualifying card spend
sub-preset-req-min-spend = Minimum spend
sub-preset-req-debit-uses = 20 debit card uses in 60 days
sub-preset-req-direct-deposit = Qualifying direct deposits in 90 days
sub-preset-req-new-deposit = Net new deposit within 30 days
sub-preset-req-hold-balance = Maintain balance for 90 days
ret-subtype-code-placeholder = e.g. sep_ira
edu-course-grade-placeholder = e.g. A
shortcuts-register-copy-cell = Copy active cell value
shortcuts-register-row-ends = First or last column in row
shortcuts-register-context-menu = Open row actions menu
shortcuts-global-exit-focus = Exit full-sheet focus
