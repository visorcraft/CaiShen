# Cai Shen — Canonical English Fluent Catalog
# All other locales under locales/<bcp47>/caishen.ftl must match these exact
# message IDs and $variable sets (verified by scripts/check_locale_sync.py).

## App & Navigation
app-name = Cai Shen
app-tagline = Local encrypted household ledger
app-about-origin = Cai Shen ("cash in") is the Chinese god of wealth — in Thai, ไฉ่ซิงเอี๊ย (Chai Sing Ia), เทพเจ้าแห่งโชคลาภ, the god of fortune.
nav-needs-review = Needs review
nav-register = Register
nav-net-worth = Net worth
nav-investments = Investments & quotes
nav-retirement = Retirement & benefits
nav-loans-property = Loans & property
nav-insurance-vehicles = Insurance & vehicles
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
book-status-reporting = Reporting: { $currency }

## Unlock & Create Book Screen
auth-tab-unlock = Unlock book
auth-tab-create = Create new book
auth-book-path = Book directory path
auth-book-path-placeholder = /path/to/household.caishen
auth-passphrase = Passphrase
auth-passphrase-confirm = Confirm passphrase
auth-passphrase-hint = At least 12 characters. Never written to the book.
auth-time-zone = Book time zone
auth-loss-warning = A lost passphrase is a lost book. There is no plaintext mode and no recovery path.
auth-loss-acknowledge = I understand that a lost passphrase is a lost book and cannot be recovered.
auth-create-submit = Create encrypted book
auth-unlock-submit = Unlock book
auth-unlock-notice = Enter your passphrase to unlock this encrypted book.
auth-creating = Creating book…
auth-unlocking = Unlocking…

## Lock & Privacy Curtain
lock-curtain-title = Book locked
lock-curtain-subtitle = Revealed secrets were cleared from memory and the ledger is hidden.
lock-curtain-idle-reason = Locked automatically after { $minutes } minutes of inactivity.
lock-curtain-manual-reason = Locked on demand.
lock-curtain-unlock-action = Enter passphrase to unlock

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
balance-unknown-dash = —
badge-joint = Joint
badge-closed = Closed
badge-business = Business
badge-debt = Debt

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
review-last-checked = Last checked: { $date }
review-never-checked = Never checked
review-saved-applied = Updated balance for { $name }.
review-saved-confirmed = Confirmed unchanged for { $name }.
review-saved-cleared = Cleared balance to unknown for { $name }.
review-saved-replay = Duplicate submission ignored; preserved balance for { $name }.

## Register Grid & Controls
register-title = Accounts register
register-all-accounts = All accounts
register-cards = Credit cards
register-cash = Cash
register-investments = Investments
register-retirement = Retirement & education
register-loans = Loans
register-show-closed = Show closed
register-include-entities = Include business entities
register-person-all = Everyone
register-filter-field = Filter column
register-filter-none = No column filter
register-filter-value = Filter value
register-filter-value-placeholder = Filter rows…
register-filter-clear = Clear filters
register-columns-button = Columns
register-columns-title = Column layout (saved per device)
register-columns-move-left = Move left
register-columns-move-right = Move right
register-columns-reset = Reset layout
register-columns-width = Width (px)
register-empty = No accounts match the current view.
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
register-conflict-banner = Conflict on { $name }: row changed to version { $version }. Refreshed with latest data.
register-undo-success = Undid last edit on { $name }.
register-undo-empty = Nothing to undo in this session.
register-undo-mismatch = Undo refused: { $name } changed since your edit. Row refreshed.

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
detail-owners = Owners
detail-currency = Currency
detail-version = Version
detail-login-section = Login & credentials
detail-login-url = Login URL
detail-login-username = Username
detail-login-password = Password
detail-notes-section = Ordinary notes (searchable)
detail-notes-empty = No ordinary notes.
detail-secret-note-section = Secret note (excluded from search)
detail-secret-note-present = Secret note stored on this account.
detail-secret-note-empty = No secret note.
secret-masked = ••••••••
secret-reveal = Reveal
secret-hide = Hide
secret-copy = Copy
secret-copied-auto-clear = Secret copied. Clipboard will clear automatically in { $seconds } seconds.
secret-copied-manual-clear = Secret copied. This system cannot clear the clipboard automatically after { $seconds } seconds — please clear it manually.
secret-copy-failed = Could not copy secret to the clipboard.

## Search Bar
search-placeholder = Search names, institutions, notes, or last 4…
search-label = Search book (non-secret fields only)
search-clear = Clear search
search-no-results = No non-secret matches for "{ $query }".
search-result-count = { $count ->
    [one] { $count } match
   *[other] { $count } matches
  }
search-table-person = Person
search-table-institution = Institution
search-table-account = Account
search-table-login = Login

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
dialog-account-due-day = Payment due day (1–31)
dialog-account-close-day = Statement close day (1–31)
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
error-empty = Passphrase cannot be empty.
error-too-short = Passphrase must be at least 12 characters.
error-mismatch = Passphrase entries do not match.
error-loss-not-acknowledged = You must acknowledge that a lost passphrase is a lost book.
error-wrong-passphrase = Passphrase rejected or the book could not be decrypted.
error-locked = The book is locked. Unlock it to continue.
error-book-busy = This book directory is already open in another process.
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
inv-title = Investments & quotes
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
inv-quote-rate-invalid = Enter a positive decimal rate (e.g. 0.03 or 60000).
inv-fx-checking-note = Foreign-currency bank accounts are kind Checking (Cash bucket), not Investments.

## Retirement, Education & Benefits
ret-title = Retirement, education & benefits
ret-subtitle = Manage retirement and education accounts, custodians, beneficiaries, custom subtypes, and non-balance benefits records.
ret-empty = No retirement or education accounts in this view.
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
ret-subtypes-title = Custom subtypes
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
lp-title = Loans & property
lp-subtitle = Track loans, payoff plans, real estate values, and computed property equity.
lp-tab-loans = Loans
lp-tab-property = Property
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
iv-title = Insurance & vehicles
iv-subtitle = Track insurance policies, coverages, beneficiaries, vehicles, odometers, and warranties.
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
iv-policy-no-autopay-warning = NO AUTOPAY warning (manual payment required)
iv-policy-no-autopay-badge = NO AUTOPAY (manual pay)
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
