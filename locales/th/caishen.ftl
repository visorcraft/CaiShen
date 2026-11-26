# Cai Shen — Thai Fluent Catalog (ภาษาไทย)
# Mirrors locales/en/caishen.ftl with 100% message ID and $variable parity.

## App & Navigation
app-name = ไฉ่ซิงเอี๊ย (Cai Shen)
app-tagline = สมุดบัญชีครัวเรือนแบบเข้ารหัสในเครื่อง
app-about-origin = Cai Shen (ออกเสียงว่า "cash in") คือเทพเจ้าแห่งความมั่งคั่งของจีน — ในภาษาไทยเรียกว่า ไฉ่ซิงเอี๊ย (Chai Sing Ia) เทพเจ้าแห่งโชคลาภ
nav-needs-review = ต้องตรวจสอบ
nav-register = ทะเบียนบัญชี
nav-net-worth = ความมั่งคั่งสุทธิ
nav-investments = การลงทุนและอัตราแลกเปลี่ยน
nav-retirement = เกษียณและสวัสดิการ
nav-loans-property = เงินกู้และอสังหาริมทรัพย์
nav-people = สมาชิก
nav-settings = ตั้งค่า
nav-lock = ล็อกสมุดบัญชี
nav-add-person = เพิ่มสมาชิก
nav-add-account = เพิ่มบัญชี
nav-undo = เลิกทำ
nav-refresh = รีเฟรช
book-status-unlocked = ปลดล็อกแล้ว: { $path }
book-status-today = วันนี้: { $date } ({ $timeZone })
book-status-idle = ล็อกอัตโนมัติ: { $minutes } นาที
book-status-reporting = สกุลเงินรายงาน: { $currency }

## Unlock & Create Book Screen
auth-tab-unlock = ปลดล็อกสมุดบัญชี
auth-tab-create = สร้างสมุดบัญชีใหม่
auth-book-path = ตำแหน่งโฟลเดอร์สมุดบัญชี
auth-book-path-placeholder = /path/to/household.caishen
auth-passphrase = วลีรหัสผ่าน
auth-passphrase-confirm = ยืนยันวลีรหัสผ่าน
auth-passphrase-hint = อย่างน้อย 12 ตัวอักษร และจะไม่ถูกบันทึกลงในสมุดบัญชี
auth-time-zone = เขตเวลาของสมุดบัญชี
auth-loss-warning = หากลืมวลีรหัสผ่านจะไม่สามารถกู้คืนสมุดบัญชีได้ ไม่มีโหมดไม่เข้ารหัสและไม่มีทางกู้คืน
auth-loss-acknowledge = ฉันเข้าใจว่าหากลืมวลีรหัสผ่านจะไม่สามารถกู้คืนสมุดบัญชีนี้ได้
auth-create-submit = สร้างสมุดบัญชีแบบเข้ารหัส
auth-unlock-submit = ปลดล็อกสมุดบัญชี
auth-unlock-notice = กรอกวลีรหัสผ่านเพื่อปลดล็อกสมุดบัญชีแบบเข้ารหัสนี้
auth-creating = กำลังสร้างสมุดบัญชี…
auth-unlocking = กำลังปลดล็อก…

## Lock & Privacy Curtain
lock-curtain-title = ล็อกสมุดบัญชีแล้ว
lock-curtain-subtitle = ข้อมูลลับที่เปิดดูถูกล้างออกจากหน่วยความจำและซ่อนหน้าต่างแล้ว
lock-curtain-idle-reason = ล็อกอัตโนมัติหลังจากไม่มีการใช้งาน { $minutes } นาที
lock-curtain-manual-reason = ล็อกโดยผู้ใช้
lock-curtain-unlock-action = กรอกวลีรหัสผ่านเพื่อปลดล็อก

## Themes (all 13 Grexa themes in selector order)
theme-system = ตามระบบ
theme-light = สว่าง (Light)
theme-dark = มืด (Dark)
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
settings-title = การตั้งค่าการแสดงผลและภาษา
settings-subtitle = บันทึกแยกตามอุปกรณ์นอกสมุดบัญชีที่เข้ารหัส
settings-theme = ธีมสี
settings-language = ภาษา
settings-language-en = English (อังกฤษ)
settings-language-th = ไทย (Thai)
settings-high-contrast = คอนทราสต์สูง
settings-high-contrast-help = เพิ่มความคมชัดของตัวอักษรและเส้นตารางในทุกธีม
settings-reduced-motion = ลดการเคลื่อนไหว
settings-reduced-motion-help = ปิดแอนิเมชันและเอฟเฟกต์การเปลี่ยนภาพทันที
settings-density = ความหนาแน่นของแถว
settings-density-compact = กะทัดรัด
settings-density-normal = ปกติ
settings-density-spacious = กว้างขวาง
settings-close = ปิด
settings-saved = บันทึกการตั้งค่าในอุปกรณ์นี้แล้ว

## Staleness & Status Badges
staleness-fresh = ล่าสุด
staleness-aging = เริ่มเก่า
staleness-stale = เก่าแล้ว
staleness-unknown = ไม่ทราบยอด
balance-unknown-dash = —
badge-joint = บัญชีร่วม
badge-closed = ปิดแล้ว
badge-business = ธุรกิจ
badge-debt = หนี้สิน

## Needs-Review Screen
review-title = รายการที่ต้องตรวจสอบ
review-subtitle = ยอดคงเหลือที่เก่าแล้วหรือไม่ทราบยอด ณ วันที่ { $today }
review-empty = ยอดคงเหลือทั้งหมดเป็นปัจจุบันแล้ว
review-count = { $count ->
   *[other] { $count } บัญชีที่ต้องตรวจสอบ
  }
review-balance-label = ยอดคงเหลือ ({ $currency })
review-balance-placeholder = เว้นว่างเพื่อตั้งเป็นไม่ทราบยอด
review-save = บันทึก
review-confirm-unchanged = ยืนยันว่ายอดไม่เปลี่ยนแปลง
review-clear-balance = ล้างเป็นไม่ทราบยอด
review-last-checked = ตรวจสอบล่าสุด: { $date }
review-never-checked = ยังไม่เคยตรวจสอบ
review-saved-applied = อัปเดตยอดคงเหลือของ { $name } แล้ว
review-saved-confirmed = ยืนยันว่ายอดของ { $name } ไม่เปลี่ยนแปลงแล้ว
review-saved-cleared = ล้างยอดคงเหลือของ { $name } เป็นไม่ทราบยอดแล้ว
review-saved-replay = ข้ามการส่งซ้ำ โดยคงยอดเดิมของ { $name } ไว้

## Register Grid & Controls
register-title = ทะเบียนบัญชี
register-all-accounts = บัญชีทั้งหมด
register-cards = บัตรเครดิต
register-cash = เงินสดและธนาคาร
register-investments = การลงทุน
register-retirement = เกษียณและการศึกษา
register-loans = เงินกู้
register-show-closed = แสดงบัญชีที่ปิดแล้ว
register-include-entities = รวมบัญชีนิติบุคคล/ธุรกิจ
register-person-all = ทุกคน
register-filter-field = กรองคอลัมน์
register-filter-none = ไม่กรองคอลัมน์
register-filter-value = ค่าที่ต้องการกรอง
register-filter-value-placeholder = พิมพ์เพื่อกรองแถว…
register-filter-clear = ล้างตัวกรอง
register-columns-button = คอลัมน์
register-columns-title = การจัดวางคอลัมน์ (บันทึกแยกตามอุปกรณ์)
register-columns-move-left = เลื่อนซ้าย
register-columns-move-right = เลื่อนขวา
register-columns-reset = รีเซ็ตการจัดวาง
register-columns-width = ความกว้าง (px)
register-empty = ไม่มีบัญชีที่ตรงกับมุมมองปัจจุบัน
register-row-count = { $count ->
   *[other] { $count } แถว
  }
register-sort-asc = เรียงจากน้อยไปมาก
register-sort-desc = เรียงจากมากไปน้อย
register-keyboard-hint = ลูกศรเลื่อนช่อง · Enter แก้ไข · Tab ถัดไป · Esc ยกเลิก · Ctrl+Shift+O เปิดเว็บล็อกอิน · Ctrl+Z เลิกทำ
register-open-login = เปิดเว็บล็อกอิน
register-inspect-row = รายละเอียด
register-invalid-money = จำนวนเงินไม่ถูกต้อง คงค่าไว้ในช่องโดยยังไม่บันทึก
register-conflict-banner = ข้อมูลขัดแย้งใน { $name }: แถวถูกแก้ไขเป็นเวอร์ชัน { $version } แล้ว โหลดข้อมูลล่าสุดแล้ว
register-undo-success = เลิกทำการแก้ไขล่าสุดของ { $name } แล้ว
register-undo-empty = ไม่มีรายการให้เลิกทำในเซสชันนี้
register-undo-mismatch = ไม่สามารถเลิกทำได้: { $name } มีการเปลี่ยนแปลงหลังจากที่คุณแก้ไข โหลดแถวล่าสุดแล้ว

## Register Column Headers
col-name = บัญชี
col-owners = เจ้าของ
col-kind = ประเภท
col-bucket = หมวดหมู่
col-balance = ยอดคงเหลือ
col-staleness = สถานะ
col-last-checked = ตรวจล่าสุด
col-credit-limit = วงเงิน
col-utilization = อัตราใช้วงเงิน
col-pending = รอตัดยอด
col-annual-fee = ค่าธรรมเนียมรายปี
col-due-day = วันครบกำหนด
col-close-day = วันตัดรอบบิล
col-last4 = 4 หลักท้าย
col-login = ล็อกอิน
col-notes = บันทึก

## Footer & Net-Worth Snapshot
footer-visible-total = ยอดรวมที่แสดง
footer-household-total = ยอดรวมครัวเรือน (ไม่กรอง)
footer-person-share = สัดส่วนของ { $person }
footer-excluded = { $count ->
   *[other] ไม่รวม { $count } รายการ (ไม่ทราบยอดหรือไม่มีอัตราแลกเปลี่ยน)
  }
footer-card-limit = วงเงินบัตรรวม
footer-card-pending = ยอดรอตัดรวม
footer-card-annual-fee = ค่าธรรมเนียมรายปีรวม
footer-card-utilization = อัตราใช้วงเงินรวม
snapshot-title = ความมั่งคั่งสุทธิวันนี้
snapshot-as-of = ณ วันที่ { $date }
snapshot-total = ความมั่งคั่งสุทธิ
snapshot-gaps = { $count ->
   *[other] ข้อมูลไม่ครบ { $count } บัญชี
  }
snapshot-none = ยังไม่มีสแนปช็อตที่บันทึกไว้
snapshot-bucket-cash = เงินสด
snapshot-bucket-invested = การลงทุน
snapshot-bucket-retirement = เกษียณ
snapshot-bucket-real-estate = อสังหาริมทรัพย์
snapshot-bucket-other-asset = สินทรัพย์อื่น
snapshot-bucket-liability = หนี้สิน
snapshot-bucket-unallocated = ยังไม่จัดหมวด

## Row Detail Drawer & Secrets
detail-title = รายละเอียดบัญชี
detail-close = ปิดรายละเอียด
detail-owners = เจ้าของบัญชี
detail-currency = สกุลเงิน
detail-version = เวอร์ชัน
detail-login-section = ข้อมูลการเข้าสู่ระบบ
detail-login-url = ลิงก์เข้าสู่ระบบ
detail-login-username = ชื่อผู้ใช้
detail-login-password = รหัสผ่าน
detail-notes-section = บันทึกทั่วไป (ค้นหาได้)
detail-notes-empty = ไม่มีบันทึกทั่วไป
detail-secret-note-section = บันทึกลับ (ไม่รวมในการค้นหา)
detail-secret-note-present = มีบันทึกลับเก็บไว้ในบัญชีนี้
detail-secret-note-empty = ไม่มีบันทึกลับ
secret-masked = ••••••••
secret-reveal = แสดง
secret-hide = ซ่อน
secret-copy = คัดลอก
secret-copied-auto-clear = คัดลอกข้อมูลลับแล้ว ระบบจะล้างคลิปบอร์ดอัตโนมัติใน { $seconds } วินาที
secret-copied-manual-clear = คัดลอกข้อมูลลับแล้ว ระบบนี้ไม่สามารถล้างคลิปบอร์ดอัตโนมัติหลังจาก { $seconds } วินาทีได้ — กรุณาล้างด้วยตนเอง
secret-copy-failed = ไม่สามารถคัดลอกข้อมูลลับไปยังคลิปบอร์ดได้

## Search Bar
search-placeholder = ค้นหาชื่อ สถาบันการเงิน บันทึก หรือเลข 4 หลักท้าย…
search-label = ค้นหาสมุดบัญชี (เฉพาะข้อมูลที่ไม่เป็นความลับ)
search-clear = ล้างคำค้นหา
search-no-results = ไม่พบรายการที่ไม่เป็นความลับสำหรับ "{ $query }"
search-result-count = { $count ->
   *[other] พบ { $count } รายการ
  }
search-table-person = สมาชิก
search-table-institution = สถาบันการเงิน
search-table-account = บัญชี
search-table-login = ล็อกอิน

## Dialogs: Add Person & Add Account
dialog-cancel = ยกเลิก
dialog-save = บันทึก
dialog-person-title = เพิ่มสมาชิก
dialog-person-legal-name = ชื่อตามกฎหมาย
dialog-person-preferred-name = ชื่อที่ใช้แสดง
dialog-person-kind = ประเภทสมาชิก
dialog-person-relationship = ความสัมพันธ์ (ไม่บังคับ)
dialog-person-color = สีประจำเจ้าของบัญชี
person-kind-adult = ผู้ใหญ่
person-kind-minor = ผู้เยาว์
person-kind-entity = นิติบุคคล
dialog-account-title = เพิ่มบัญชีหรือบัตร
dialog-account-name = ชื่อบัญชี
dialog-account-kind = ประเภทบัญชี
dialog-account-subtype = ประเภทย่อย (ไม่บังคับ)
dialog-account-primary-owner = เจ้าของหลัก
dialog-account-additional-owners = เจ้าของร่วม (ไม่บังคับ)
dialog-account-currency = สกุลเงิน
dialog-account-bucket = หมวดหมู่ความมั่งคั่ง
dialog-account-credit-limit = วงเงินเครดิต (ไม่บังคับ)
dialog-account-annual-fee = ค่าธรรมเนียมรายปี (ไม่บังคับ)
dialog-account-due-day = วันครบกำหนดชำระ (1–31)
dialog-account-close-day = วันสรุปยอดบิล (1–31)
dialog-account-last4 = เลข 4 หลักท้าย (ไม่เป็นความลับ)
dialog-account-login-url = ลิงก์เข้าสู่ระบบ (https://...)
dialog-account-login-username = ชื่อผู้ใช้ล็อกอิน
dialog-account-notes = บันทึกทั่วไป (ค้นหาได้)
dialog-account-secret-note = บันทึกลับ (ไม่รวมในการค้นหา)
dialog-account-business = บัญชีธุรกิจ
dialog-account-need-person = กรุณาเพิ่มสมาชิกอย่างน้อย 1 คนก่อนสร้างบัญชี

## Canonical Account Kinds & Buckets
kind-checking = กระแสรายวัน
kind-savings = ออมทรัพย์
kind-cash = เงินสด
kind-gift-card = บัตรของขวัญ
kind-credit-card = บัตรเครดิต
kind-debit-card = บัตรเดบิต
kind-brokerage = บัญชีหลักทรัพย์
kind-crypto-exchange = ศูนย์ซื้อขายคริปโต
kind-crypto-wallet = กระเป๋าคริปโต
kind-receivable = ลูกหนี้
kind-expected-inflow = เงินรับคาดการณ์
kind-other-asset = สินทรัพย์อื่น
kind-retirement = เกษียณอายุ
kind-education = เพื่อการศึกษา
kind-loan = เงินกู้
bucket-cash = เงินสด
bucket-invested = การลงทุน
bucket-retirement = เกษียณ
bucket-real-estate = อสังหาริมทรัพย์
bucket-other-asset = สินทรัพย์อื่น
bucket-liability = หนี้สิน

## Structured IPC Errors
error-empty = วลีรหัสผ่านต้องไม่ว่างเปล่า
error-too-short = วลีรหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร
error-mismatch = วลีรหัสผ่านทั้งสองช่องไม่ตรงกัน
error-loss-not-acknowledged = คุณต้องยืนยันความเข้าใจว่าหากลืมวลีรหัสผ่านจะไม่สามารถกู้คืนสมุดบัญชีได้
error-wrong-passphrase = วลีรหัสผ่านไม่ถูกต้องหรือไม่สามารถถอดรหัสสมุดบัญชีได้
error-locked = สมุดบัญชีถูกล็อกอยู่ กรุณาปลดล็อกเพื่อดำเนินการต่อ
error-book-busy = โฟลเดอร์สมุดบัญชีนี้กำลังถูกเปิดใช้งานโดยโปรเซสอื่นอยู่
error-conflict = รายการนี้ถูกเปลี่ยนแปลงก่อนที่คุณจะบันทึก กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองอีกครั้ง
error-person-in-use = ไม่สามารถลบสมาชิกนี้ได้เนื่องจากยังมีรายการอ้างอิงอยู่
error-secret-field-not-filterable = ไม่สามารถกรองหรือเรียงลำดับคอลัมน์ข้อมูลลับได้
error-invalid-constraint = ข้อมูลบางช่องไม่ผ่านเงื่อนไขการตรวจสอบ
error-invalid-money = กรุณากรอกจำนวนเงินให้ถูกต้อง
error-money-overflow = จำนวนเงินเกินขอบเขตที่ระบบรองรับ
error-bad-ratio = อัตราส่วนหรือสัดส่วนความเป็นเจ้าของไม่ถูกต้อง
error-invalid-url = ลิงก์เข้าสู่ระบบต้องขึ้นต้นด้วย https:// หรือ http://
error-not-found = ไม่พบรายการที่ร้องขอ
error-migration = การอัปเกรดโครงสร้างสมุดบัญชีล้มเหลว
error-internal = เกิดข้อผิดพลาดภายในระบบที่ไม่คาดคิด
error-unknown = การดำเนินการล้มเหลว ({ $code })

## Investments & Quotes
inv-title = การลงทุนและอัตราแลกเปลี่ยน
inv-subtitle = ติดตามบัญชีหลักทรัพย์ คริปโต ลูกหนี้ เงินรับคาดการณ์ และอัตราแลกเปลี่ยนที่กรอกเอง
inv-empty = ไม่มีบัญชีการลงทุนในมุมมองนี้
inv-col-native-balance = ยอดสกุลเงินเดิม
inv-col-converted-balance = แปลงเป็น ({ $currency })
inv-col-detail = รายละเอียด
inv-missing-quote = ไม่มีอัตราแลกเปลี่ยน (ไม่รวมในยอดรวม)
inv-inflow-status-open = รอรับ (นับรวม)
inv-inflow-status-received = ได้รับแล้ว (ไม่นับรวม)
inv-counterparty-label = คู่สัญญา
inv-counterparty-placeholder = ชื่อบุคคลหรือองค์กร
inv-counterparty-save = บันทึกคู่สัญญา
inv-counterparty-saved = บันทึกคู่สัญญาสำหรับ { $name } แล้ว
inv-inflow-reason = เหตุผล
inv-inflow-tax-year = ปีภาษี
inv-inflow-status = สถานะเงินรับ
inv-inflow-received-on = วันที่ได้รับ (YYYY-MM-DD)
inv-inflow-save = บันทึกเงินรับคาดการณ์
inv-inflow-saved = อัปเดตเงินรับคาดการณ์สำหรับ { $name } แล้ว
inv-currencies-title = สกุลเงินและหน่วยที่กำหนดเอง
inv-currency-code = รหัสสกุลเงิน / หน่วย
inv-currency-scale = ตำแหน่งทศนิยม
inv-currency-save = บันทึกหน่วย
inv-currency-saved = บันทึกหน่วย { $code } (ทศนิยม { $scale } ตำแหน่ง) แล้ว
inv-quotes-title = อัตราแลกเปลี่ยนที่กรอกเอง
inv-quotes-subtitle = กรอกอัตราแลกเปลี่ยนด้วยตนเอง สแนปช็อตที่บันทึกไว้จะคงอัตราที่ใช้ในวันนั้น
inv-quotes-empty = ยังไม่มีอัตราแลกเปลี่ยนที่บันทึกไว้
inv-quote-base = หน่วยต้นทาง
inv-quote-currency = สกุลเงินปลายทาง
inv-quote-rate = อัตรา (1 หน่วยต้นทางต่อสกุลปลายทาง)
inv-quote-as-of = วันที่ของอัตรา (YYYY-MM-DD)
inv-quote-add = เพิ่มอัตราแลกเปลี่ยน
inv-quote-delete = ลบ
inv-quote-added = เพิ่มอัตรา { $base } → { $quote } ({ $rate }) ณ วันที่ { $date } แล้ว
inv-quote-deleted = ลบอัตราแลกเปลี่ยนแล้ว
inv-quote-rate-invalid = กรุณากรอกอัตราทศนิยมที่เป็นบวก (เช่น 0.03 หรือ 60000)
inv-fx-checking-note = บัญชีธนาคารสกุลเงินต่างประเทศใช้ประเภทกระแสรายวัน (หมวดเงินสด) ไม่ใช่การลงทุน

## Retirement, Education & Benefits
ret-title = เกษียณ การศึกษา และสวัสดิการ
ret-subtitle = จัดการบัญชีเกษียณและการศึกษา ผู้ดูแลบัญชี ผู้รับผลประโยชน์ ประเภทย่อย และรายการสวัสดิการที่ไม่มีตัวเลขยอดคงเหลือ
ret-empty = ไม่มีบัญชีเกษียณหรือบัญชีเพื่อการศึกษาในมุมมองนี้
ret-education-bucket-note = บัญชีเพื่อการศึกษาจะอยู่ในหมวดเกษียณเป็นค่าเริ่มต้นเพื่อให้เปรียบเทียบกับสแนปช็อตเดิมได้
ret-room-rule-note = วงเงินสมทบลูกจ้างนับเฉพาะเจ้าของบัญชีหลัก ผู้ดูแลและผู้รับผลประโยชน์ไม่ใช้สิทธิ์วงเงิน
ret-subtype = ประเภทย่อย
ret-custodian = ผู้ดูแลบัญชี
ret-custodian-none = ไม่มี
ret-employer-contrib = รับเงินสมทบจากนายจ้าง
ret-employer-yes = รับเงินสมทบนายจ้างได้
ret-employer-no = เฉพาะลูกจ้าง
ret-ytd-employee = เงินสมทบลูกจ้างปีนี้
ret-shared-room = วงเงินคงเหลือของเจ้าของหลัก
ret-room-not-set = ยังไม่ตั้งวงเงิน
ret-account-number = เลขที่บัญชี (ความลับ)
ret-account-number-input = ตั้งค่าหรือแก้ไขเลขที่บัญชี
ret-account-number-clear = ล้างเลขที่บัญชีที่เก็บไว้
ret-detail-save = บันทึกรายละเอียด
ret-detail-saved = อัปเดตรายละเอียดบัญชีเกษียณ/การศึกษาสำหรับ { $name } แล้ว
ret-beneficiaries-title = ผู้รับผลประโยชน์
ret-beneficiaries-empty = ยังไม่มีผู้รับผลประโยชน์
ret-beneficiary-person = ผู้รับผลประโยชน์
ret-beneficiary-percent = สัดส่วน (%)
ret-beneficiary-add = เพิ่มผู้รับผลประโยชน์
ret-beneficiary-remove = ลบ
ret-beneficiaries-save = บันทึกผู้รับผลประโยชน์
ret-beneficiaries-saved = อัปเดตผู้รับผลประโยชน์สำหรับ { $name } แล้ว
ret-subtypes-title = ประเภทย่อยที่กำหนดเอง
ret-subtype-kind = ประเภทบัญชี
ret-subtype-code = รหัสประเภทย่อย
ret-subtype-label = ชื่อประเภทย่อย
ret-subtype-add = เพิ่มประเภทย่อย
ret-subtype-added = เพิ่มประเภทย่อย { $label } ({ $code }) แล้ว
ret-benefits-title = รายการสวัสดิการ (ไม่มียอดคงเหลือ)
ret-benefits-subtitle = สิทธิประโยชน์เช่นประกันสังคมไม่มียอดคงเหลือและไม่นำมานับในความมั่งคั่งสุทธิ
ret-benefits-empty = ยังไม่มีรายการสวัสดิการ
ret-benefits-person = สมาชิก
ret-benefits-program = ชื่อโครงการ / สิทธิประโยชน์
ret-benefits-login-url = ลิงก์พอร์ทัล (ไม่บังคับ)
ret-benefits-login-user = ชื่อผู้ใช้พอร์ทัล (ไม่บังคับ)
ret-benefits-notes = บันทึก (ไม่บังคับ)
ret-benefits-add = เพิ่มรายการสวัสดิการ
ret-benefits-edit = แก้ไข
ret-benefits-save = บันทึกการแก้ไข
ret-benefits-delete = ลบ
ret-benefits-saved = บันทึกรายการสวัสดิการ { $name } แล้ว
ret-benefits-deleted = ลบรายการสวัสดิการแล้ว

## Loans & Property
lp-title = เงินกู้และอสังหาริมทรัพย์
lp-subtitle = ติดตามเงินกู้ แผนปิดหนี้ มูลค่าอสังหาริมทรัพย์ และส่วนทุนสุทธิที่คำนวณได้
lp-tab-loans = เงินกู้
lp-tab-property = อสังหาริมทรัพย์
lp-equity-note = ส่วนทุนคำนวณจากมูลค่าทรัพย์สินลบด้วยยอดเงินกู้ที่เชื่อมโยงและไม่เก็บเป็นหมวดหมู่แยก ความมั่งคั่งสุทธิรวมมูลค่าอสังหาริมทรัพย์และหนี้สินไว้ครบถ้วนแล้ว
lp-loans-empty = ไม่มีบัญชีเงินกู้ในมุมมองนี้
lp-loan-rate = อัตราดอกเบี้ย (%)
lp-loan-payment = ยอดผ่อนชำระ
lp-loan-cadence = รอบการชำระ
lp-loan-next-due = วันครบกำหนดถัดไป (YYYY-MM-DD)
lp-loan-original = ยอดเงินกู้เริ่มต้น
lp-loan-payoff-section = แผนปิดหนี้
lp-loan-payoff-amount = ยอดชำระตามแผน
lp-loan-payoff-cadence = รอบแผนปิดหนี้
lp-loan-payoff-target = วันที่เป้าหมายปิดหนี้ (YYYY-MM-DD)
lp-loan-linked-property = อสังหาริมทรัพย์ที่เชื่อมโยง
lp-loan-linked-none = ไม่มี
lp-loan-save-detail = บันทึกรายละเอียดเงินกู้
lp-loan-detail-saved = อัปเดตรายละเอียดเงินกู้สำหรับ { $name } แล้ว
lp-loan-subtype-mortgage = สินเชื่อบ้าน
lp-loan-subtype-auto = สินเชื่อรถยนต์
lp-loan-subtype-student = เงินกู้เพื่อการศึกษา
lp-loan-subtype-personal = สินเชื่อส่วนบุคคล
lp-loan-subtype-other = เงินกู้อื่น ๆ
cadence-weekly = รายสัปดาห์
cadence-biweekly = ทุก 2 สัปดาห์
cadence-semimonthly = เดือนละ 2 ครั้ง
cadence-monthly = รายเดือน
cadence-quarterly = รายไตรมาส
cadence-annual = รายปี
lp-prop-empty = ไม่มีอสังหาริมทรัพย์ในมุมมองนี้
lp-prop-add-title = เพิ่มอสังหาริมทรัพย์
lp-prop-edit-title = แก้ไขอสังหาริมทรัพย์
lp-prop-nickname = ชื่อเรียกทรัพย์สิน
lp-prop-kind = ประเภทอสังหาริมทรัพย์
prop-kind-primary-residence = ที่อยู่อาศัยหลัก
prop-kind-rental = อสังหาริมทรัพย์ให้เช่า
prop-kind-land = ที่ดิน
prop-kind-other = อื่น ๆ
lp-prop-street = ที่อยู่ (ถนน/บ้านเลขที่)
lp-prop-locality = เมือง / อำเภอ
lp-prop-region = จังหวัด / รัฐ
lp-prop-postal = รหัสไปรษณีย์
lp-prop-country = ประเทศ
lp-prop-acquired-on = วันที่ได้มา (YYYY-MM-DD)
lp-prop-closed-on = วันที่ขาย / ปิด (YYYY-MM-DD)
lp-prop-value-basis = แหล่งประเมินมูลค่า
lp-prop-hoa-amount = ค่าส่วนกลาง (HOA)
lp-prop-hoa-cadence = รอบค่าส่วนกลาง
lp-prop-tax-amount = ภาษีอสังหาริมทรัพย์
lp-prop-tax-cadence = รอบภาษี
lp-prop-linked-loan = เงินกู้ที่เชื่อมโยง
lp-prop-counts-nw = นับรวมในความมั่งคั่งสุทธิ
lp-prop-value-label = มูลค่าทรัพย์สิน
lp-prop-linked-loan-balance = ยอดเงินกู้เชื่อมโยง
lp-prop-equity-label = ส่วนทุนสุทธิ (คำนวณ)
lp-prop-value-placeholder = เว้นว่างเพื่อตั้งเป็นไม่ทราบมูลค่า
lp-prop-save-value = บันทึกมูลค่า
lp-prop-clear-value = ล้างมูลค่า
lp-prop-value-saved = อัปเดตมูลค่าของ { $name } แล้ว
lp-prop-value-cleared = ล้างมูลค่าของ { $name } เป็นไม่ทราบมูลค่าแล้ว
lp-prop-created = เพิ่มอสังหาริมทรัพย์ { $name } แล้ว
lp-prop-updated = อัปเดตอสังหาริมทรัพย์ { $name } แล้ว
lp-prop-footer-value = มูลค่าอสังหาฯ ที่แสดง
lp-prop-footer-loans = ยอดเงินกู้เชื่อมโยงรวม
lp-prop-footer-equity = ส่วนทุนสุทธิรวม (คำนวณ)
lp-prop-footer-household-value = มูลค่าครัวเรือน (ไม่กรอง)
lp-prop-edit-btn = แก้ไข

## Net Worth
nw-title = ความมั่งคั่งสุทธิ
nw-subtitle = ยอดความมั่งคั่งสุทธิปัจจุบัน ประวัติสแนปช็อต และกราฟแยกตามหมวดหมู่
nw-filter-household = ครัวเรือนทั้งหมด
nw-filter-note = มุมมองรายบุคคลใช้สัดส่วนความเป็นเจ้าของ ส่วนสแนปช็อตที่บันทึกไว้จะเป็นยอดรวมของครัวเรือนเสมอ
nw-include-entities = รวมบัญชีนิติบุคคล/ธุรกิจ
nw-save-entities-default = บันทึกเป็นค่าเริ่มต้นของสมุดบัญชี
nw-entities-default-saved = อัปเดตค่าเริ่มต้นการรวมบัญชีธุรกิจแล้ว
nw-snapshot-now = บันทึกสแนปช็อตวันนี้
nw-snapshot-created = บันทึกสแนปช็อตครัวเรือน ณ วันที่ { $date } แล้ว
nw-snapshot-revised = คำนวณสแนปช็อต ณ วันที่ { $date } ใหม่จากบัญชีปัจจุบันแล้ว
nw-snapshot-deleted = ลบสแนปช็อต ณ วันที่ { $date } แล้ว
nw-live-heading = ความมั่งคั่งสุทธิปัจจุบัน ({ $date })
nw-live-scope-household = มุมมองครัวเรือน
nw-live-scope-person = สัดส่วนของ { $person }
nw-chart-title = ประวัติความมั่งคั่งสุทธิ (แยกตามหมวดหมู่และยอดรวม)
nw-chart-empty = บันทึกสแนปช็อตเพื่อแสดงกราฟประวัติ ระบบไม่สร้างจุดข้อมูลในวันที่ไม่มีสแนปช็อต
nw-chart-total-series = ยอดความมั่งคั่งสุทธิรวม
nw-history-title = สแนปช็อตครัวเรือนที่บันทึกไว้
nw-history-empty = ยังไม่มีสแนปช็อตที่บันทึกไว้
nw-origin-computed = คำนวณโดยแอป
nw-origin-imported = นำเข้าจากไฟล์เดิม
nw-badge-revised = ปรับปรุงใหม่แล้ว
nw-badge-entities-on = รวมธุรกิจ
nw-badge-entities-off = ไม่รวมธุรกิจ
nw-action-revise = คำนวณใหม่
nw-action-delete = ลบ
nw-gaps-title = รายการที่ข้อมูลไม่ครบหรือไม่รวมในยอด
nw-gaps-empty = บัญชีและทรัพย์สินทั้งหมดมียอดคงเหลือและอัตราแลกเปลี่ยนครบถ้วน
nw-gap-reason-unknown = ไม่ทราบยอดคงเหลือ
nw-gap-reason-missing-quote = ไม่มีอัตราแลกเปลี่ยน
nw-gap-item-account = บัญชี #{ $id }
nw-gap-item-property = อสังหาริมทรัพย์ #{ $id }
