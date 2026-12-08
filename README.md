# CoinNest

A personal budgeting and savings app for Android, built with React Native (Expo SDK 58, TypeScript).
Give every unit of income a job in an envelope, track where it goes, and save toward goals.

## What it does

### Stage 1: the budget

**Accounts**

- Cash, bank, card, savings and loan accounts with an opening balance and date. A card opened in debt
  has a negative opening balance.
- Balances are never stored: they are computed from the opening balance and every transaction.
- Transfers move money between two accounts and count as neither income nor spending.
- Accounts can be closed once empty (their history stays) and deleted only while unused.

**Transactions**

- Spending, income and transfers with amount, date, account, category, payee and note; add, edit and
  delete.
- Income in a spending category is a refund: it goes back into that envelope instead of to "to be
  assigned".
- Search by payee, note, category name or `#tag`, filter by kind and statement status, and narrow to
  one account, category, tag or month from other screens. Payees used before are suggested.
- Money is stored as whole minor units (cents, or whole yen), never as floating-point numbers, and is
  parsed and formatted without `Intl`.

**Categories, envelope budget, recurring transactions, goals, reports**

- A default set of 15 categories in five groups; add, rename, move, hide, and delete with the history
  merged into another category.
- Assign money to each spending category per month. "To be assigned" = income and opening balances −
  everything assigned − overspending absorbed under the reset rule. Unspent money rolls over;
  overspending either stays in the envelope (carry) or comes out of next month (reset).
- Recurring transactions weekly, monthly on day N or yearly, created when due without duplicates, with
  month-end and February 29 handled without drift.
- Savings goals with a target month and the monthly amount still needed.
- Spending by category, income against spending for six months, and net worth for twelve months.

### Stage 2

**1. Statement import (CSV)**

- Paste the text of a bank's CSV export. The delimiter, the header row (after any preamble lines), the
  date format (day-first, month-first, ISO and others, decided from all rows) and the decimal mark are
  detected; the columns can be remapped by hand (one amount column, or separate debit and credit
  columns). The layout is remembered per account.
- Duplicate detection against existing transactions: same amount, payee similarity and a date window,
  with each existing transaction able to match only one row and exact same-day matches claimed first.
- Categorization rules (payee contains some text, optionally limited to an account, spending or
  income, and an amount range; can also rename the payee) applied in order; a rule is suggested from a
  payee. An import can be undone as a whole.
- There is no file picker: the statement is pasted into a text box.

**2. Debts and loans**

- Debts with balance, APR and minimum payment, optionally following a loan or card account.
- Amortization schedules with exact interest in minor units, and payoff plans for an extra monthly
  amount under snowball (smallest balance first) or avalanche (highest rate first), compared with
  paying only the minimums: months to debt-free, total interest and the order debts are paid off.

**3. Multiple currencies**

- Each account can keep its own currency. Exchange rates are entered by date (reverse rates and one
  intermediate currency are used when no direct rate exists).
- Transfers between currencies record the amount that arrived. The budget and reports convert each
  transaction at the rate valid on its date; net worth uses month-end rates. Amounts with no rate are
  left out and listed, never guessed. The budget currency cannot be changed while accounts use their
  own currency.

**4. Split transactions, tags, attachments, reconciliation**

- A transaction can be split between categories; each part counts in its own envelope and report row,
  and the form shows what is left to split.
- Tags with suggestions while typing, totals per tag over a period with a category breakdown, and
  renaming, merging or removing a tag everywhere.
- Attachments record a receipt's name, type, size and where it is kept (a link such as `content://` or
  `https://`). Only these details are stored, not the file.
- Reconciliation against a statement balance: tick cleared transactions, see the difference, get a
  suggestion of which uncleared transactions would close it (an exact subset-sum search), and finish
  with or without an adjustment. Reconciled transactions that are later edited in amount, date or
  account go back to cleared.

**5. Cash flow forecast**

- Daily balances per account for the next 30, 60 or 90 days from transactions dated in the future,
  recurring rules, planned one-off items and, optionally, the money still assigned to envelopes,
  spread over the rest of each month and charged to the account that envelope is usually paid from.
- Low-balance warnings per account (below zero by default, or a level set per account; cards and loans
  only when asked), with the shortfall and an account in the same currency that could cover it.
- A monthly outlook by source, and planned items that can be recorded as transactions when they happen.

**6. Insights and export**

- Month-over-month comparison per envelope; while a month is running it is compared with the same days
  of the previous month.
- Unusual spending: envelopes and payments far above their usual amount (median and median absolute
  deviation, so one odd month does not hide the next), and the same charge twice within three days.
- Subscriptions and regular bills detected from history (weekly, monthly, quarterly, yearly), with
  price changes, the next expected date, yearly cost, payments that stopped, and a button to track one
  as a recurring rule.
- Reports export as CSV through Android's share sheet: transactions, spending by category, the month
  comparison, cash flow, net worth, subscriptions and tags. Text that a spreadsheet would run as a
  formula is defused.

**7. Security and backups**

- App lock with a 4–8 digit PIN (sequences and repeated digits refused). Only a salted
  PBKDF2-HMAC-SHA-256 hash (20,000 iterations) is stored, separately from the budget. SHA-256, HMAC and
  PBKDF2 are written in TypeScript and checked against FIPS 180-4, RFC 4231 and RFC 7914 vectors.
  After five wrong PINs the wait doubles from 30 seconds up to an hour, and the wait survives closing
  the app. The app locks again after being in the background for a chosen time.
- The lock keeps people out of the app; it does **not** encrypt the data. Anyone who can read the app's
  storage can read the budget, and could brute-force a short PIN from its hash. A forgotten PIN cannot
  be recovered; reinstalling removes the PIN and the data, after which a backup can be restored.
- Backups: one JSON file with a format version, the save version and a SHA-256 checksum, shared
  through the share sheet. Restoring is done by pasting the file's contents (no file picker); it shows
  what the backup holds, refuses edited, truncated or newer-version files, upgrades older saves, and
  keeps the current save on the device before replacing it.

### Stage 3

**Envelope targets and quick assign**

- A target says what an envelope should get each month: a fixed amount, a top-up to a level, or a bill
  every few months saved for until it is due. The budget shows what each target still needs.
- Quick assign fills envelopes in one go from "to be assigned", with a preview: by underfunded
  targets, last month's spending, the average of three months, or the amount that would have covered
  four in five of the months since the budget began (up to twelve).

**Shared costs, investments, bills, payees**

- Shared costs and IOUs with other people: one payer and a share per person, balances with each
  person, and the fewest payments that settle a group.
- Investment holdings with buys, sales, dividends and prices. Units are exact to a millionth; sales
  take from the oldest lots first. Value, gains, allocation by asset class and rebalancing toward
  target weights.
- A bill calendar of payments expected each day (recurring rules, planned items, transactions entered
  ahead and detected subscriptions), what is due soon, and money left between paydays.
- A payee list with how often and how much each was paid; renaming a payee changes every transaction
  and rule using it, which also merges payees.
- A year in review: income, spending and savings against the year before, top envelopes, payees and
  purchases, spending by weekday, and days without spending.

**Savings-goal plan**

- For each goal: the recent pace (the average assigned over the last six months, counting empty
  months), the month it would be reached at that pace and whether that is early or late, and the
  monthly amount still needed to arrive by the target month.
- A what-if with any monthly amount and optional interest on the savings (APR / 12 on the balance at
  the start of each month, rounded half up), month by month. With interest, the amount needed is the
  smallest whole amount that still arrives in time, found by bisection.

**Envelope trends**

- From an envelope on the budget, "Trend" shows 6, 12 or 24 months of assigned, spent and left, with
  the average, median, highest month, months overspent, and whether spending is rising or falling
  (a least-squares slope). Months before the budget began are left out.
- It suggests next month's amount as the smallest that would have covered four in five of those
  months, and can assign it.

**Daily spending**

- The month as a calendar shaded by how much was spent each day; a day opens its transactions.
- The pace of the month: spending per day so far, the whole month at that pace, days without
  spending, the busiest day, and an allowance per remaining day from what is left in envelopes that
  are not savings goals. Spending by weekday.
- Envelopes that still have money but at this pace will run out before the month ends, with the day
  they would empty; the budget mentions how many there are.

**Financial health**

- Age of money: money in (income, refunds, positive opening balances) forms a queue and each payment
  takes the oldest money first. The age is the amount-weighted number of days over the last ten
  payments, with its value at each of the last six month ends. Money spent before it arrived (on
  credit) counts as zero days, and such payments are pointed out.
- Runway: cash, bank and savings balances against the average spending of the last three full months
  since the budget began. Debts against assets, and the savings rate of the last six full months.

**Financial independence**

- The amount whose yearly withdrawal at a chosen rate (4% to start) pays a year of spending, and when
  saving a chosen amount each month with a chosen return after inflation reaches it, using the same
  monthly projection as goals. Spending and saving start from the averages of the last twelve full
  months; the start is the accounts' net worth plus priced investments. It shows how much sooner a
  tenth more saving each month would get there. It is a rough guide that assumes steady returns.

**More exports**: daily spending (every day of a month) and each envelope's assigned, spent and
available amounts for twelve months.

**Save format.** Stage 2 raised the save format to version 2. A version 1 save from stage 1 is copied
to its own storage key and then upgraded by adding the new, empty lists. Stage 3 raised it to version 3
for targets, shared costs and investments; the features after those add nothing to the save.

Still missing: a file picker for statements and backups, storing attachment files, encryption, charts
beyond simple bars, and original artwork (the icons are the Expo template placeholders).

## Running it

Requires Node.js (developed with 26.x).

```sh
npm install
npm start          # then open in Expo Go or an Android emulator
npm run typecheck
npm test
npm run verify     # type check, tests, and an Android bundle export
```

`com.coinnest.app` in `app.json` is a placeholder application id.

## Layout

| Path | Contents |
| --- | --- |
| `src/domain/` | Pure TypeScript rules: money, dates, transactions, budget, recurrence, goals and goal plans, targets, reports, envelope trends, daily spending, financial health, independence, bills, payees, the year in review, shared costs, splits, tags, attachments, reconciliation and every ledger change. No React, React Native or storage imports. |
| `src/domain/investments/` | Holdings, trades and quotes, first-in-first-out lots, and portfolio value and rebalancing. |
| `src/domain/import/` | CSV parsing and writing, format detection, column mapping, duplicates, rules, import and undo. |
| `src/domain/debts/` | Amortization and payoff strategies. |
| `src/domain/currency/` | Exchange rates and converted views of the ledger. |
| `src/domain/forecast/` | Planned items, expected envelope spending, the projection and warnings. |
| `src/domain/insights/` | Robust statistics, month comparison, anomalies, subscriptions and CSV export. |
| `src/domain/security/` | SHA-256, HMAC, PBKDF2 and the PIN lock. |
| `src/storage/` | Versioned save format with validation and reference checks, the repository, backups and the lock store. |
| `src/ui/` | React Native screens and the hooks that connect them to the rules and storage. |
| `tests/` | Tests for the rules and storage, plus screen-level tests. |

Design notes:

- Days are local calendar dates (`YYYY-MM-DD`) and months `YYYY-MM`. Date arithmetic runs in UTC so
  daylight saving changes cannot skip or double a day.
- Balances, envelope figures, goal progress, forecasts and reports are derived, never stored.
- Once every transaction is in the past, the sum of all account balances equals "to be assigned" +
  every envelope + money assigned to later months. A randomized test checks this.
- A change to the save format needs a new `SAVE_VERSION` and an upgrade step in
  `src/storage/codec.ts`. A save that fails validation is never overwritten without being set aside.

## Verification status

Checked on Windows with Node 26.14.0:

- `tsc --noEmit` passes.
- Jest passes (507 tests in 47 files) covering the rules above and screen-level tests that drive the UI
  with an in-memory store, a mocked share sheet and mocked app-state changes. Jest has at times
  reported that a worker process did not exit gracefully at the end of the run; this already happened
  before the app lock was added and has not been tracked down.
- `npm run verify` passes, including `expo export --platform android`, which built the Android
  JavaScript bundle (707 modules) with everything above.

**Not verified:** the app has never been run on an Android device, emulator or Expo Go, and no APK or
AAB has been built. In particular these are untested:

- Visual layout, large font sizes, TalkBack, touch feel, the keyboard, the hardware back button,
  native dialogs, the share sheet and safe-area insets.
- Reading and writing real AsyncStorage on a device.
- How long PIN hashing takes on a phone: 20,000 PBKDF2 iterations in plain JavaScript on Hermes may take
  around a second or more; this has not been measured.
- Whether `crypto.getRandomValues` exists in the app's JavaScript engine; without it the salt falls back
  to `Math.random` mixed with the time (a salt only needs to be unique).
- Speed on a phone with years of transactions (every figure is recomputed from the full history).
