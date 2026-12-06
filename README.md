# CoinNest

A personal budgeting and savings app for Android, built with React Native (Expo SDK 58, TypeScript).
Give every unit of income a job in an envelope, track where it goes, and save toward goals.

## What it does (stage 1)

**Accounts**

- Cash, bank, card and savings accounts with an opening balance and date. A card opened in debt has a
  negative opening balance.
- Balances are never stored: they are computed from the opening balance and every transaction.
- Transfers move money between two accounts and count as neither income nor spending.
- Accounts can be closed once empty (their history stays) and deleted only while unused.

**Transactions**

- Spending, income and transfers with amount, date, account, category, payee and note; add, edit and
  delete.
- Income in a spending category is a refund: it goes back into that envelope instead of to "to be
  assigned".
- Search by payee, note or category name, filter by kind, and narrow to one account, one category or
  one month from the Accounts, Budget and Reports screens. Payees used before are suggested.
- Money is stored as whole minor units (cents, or whole yen), never as floating-point numbers, and is
  parsed and formatted without `Intl`. One currency for the whole budget, chosen from ten; amounts are
  not converted when it changes, so a currency with a different number of decimals can only be chosen
  before any amounts exist.

**Categories**

- A default set of 15 categories in five groups (one income group, four spending groups).
- Add, rename, move between groups of the same side, hide, and delete. Deleting a category that has
  history moves its transactions, assignments, recurring rules and goals into another category.

**Envelope budget**

- Assign money to each spending category per month. Each envelope shows what was carried in,
  assigned, its activity and what is available.
- "To be assigned" = income and opening balances so far − everything assigned (including to later
  months) − overspending absorbed under the reset rule.
- Unspent money always rolls over. Overspending either stays in the envelope (carry, the default) or
  resets the envelope to zero and comes out of next month's "to be assigned" (reset). The rule is a
  setting and applies to all months.
- Shortcuts: repeat last month's assignments, cover all overspending, and fund every goal that is
  behind.

**Recurring transactions**

- Weekly (every 1–52 weeks), monthly on day N (every 1–12 months) and yearly, with optional end date.
- Day 29–31 falls on the last day of shorter months without drifting (31st → Feb 28 → Mar 31), and a
  yearly February 29 falls on the 28th in common years.
- Due transactions are created when the app opens, when the day changes and after any edit, including
  those missed while the app was closed (at most 500 at once). Each gets an id built from the rule and
  date, so none is created twice and a deleted one does not come back. Editing a rule never re-creates
  dates up to the last one it already generated.

**Savings goals**

- A target amount, an optional target month, and the envelope that holds the money. The required
  monthly amount spreads what is left over the months remaining (rounded up to a whole minor unit) and
  does not shrink as money is assigned this month. Status: reached, on track, needs money this month,
  past its target month, or no target month.

**Reports**

- Spending by category for a month, with shares that add up to exactly 100%.
- Income against spending for the last six months, with averages and the savings rate.
- Net worth (assets and debts) at the end of each of the last twelve months.

Not there yet: bank import, multiple currencies, split transactions, backups, an app lock, charts beyond
simple bars, and original artwork (the icons are the Expo template placeholders).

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
| `src/domain/` | Pure TypeScript rules: money, dates, accounts and transactions, budget, recurrence, goals, reports, and every ledger change. No React, React Native or storage imports. |
| `src/storage/` | Versioned save format with field-by-field validation and reference checks, and a repository over any key-value store. |
| `src/ui/` | React Native screens and the hook that connects them to the rules and storage. |
| `tests/` | Tests for the rules and storage, plus screen-level tests. |

Design notes:

- Days are local calendar dates (`YYYY-MM-DD`) and months `YYYY-MM`. Date arithmetic runs in UTC so
  daylight saving changes cannot skip or double a day.
- Balances, envelope figures, goal progress and reports are derived, never stored. What is stored:
  accounts, category groups, categories, transactions, assignments per month and category, recurring
  rules (with the last date each generated), goals and settings.
- Once every transaction is in the past, the sum of all account balances equals "to be assigned" +
  every envelope + money assigned to later months. A randomized test checks this under both
  overspending rules.
- A change to the save format needs a new `SAVE_VERSION` and an upgrade step in
  `src/storage/codec.ts`. Before an older save is upgraded, the original is copied to its own storage
  key. A save that fails validation is never overwritten without being set aside first.

## Verification status

Checked on Windows with Node 26.14.0:

- `tsc --noEmit` passes.
- Jest passes (145 tests): money parsing, formatting and exact splitting (including randomized
  round-trips); leap years and month arithmetic; recurrence on month ends, leap days and long
  intervals, and generation without duplicates; to be assigned, rollover under both overspending rules,
  refunds, transfers and future assignments; the balance identity above on 80 random ledgers; goals'
  monthly figures; the three reports; every ledger change and its validation; the save format and its
  rejection of damaged saves; and screen-level tests that drive the UI with an in-memory store.
- `expo export --platform android` builds the Android JavaScript (Hermes) bundle.

**Not verified:** the app has never been run on an Android device, emulator or Expo Go, and no APK or
AAB has been built. In particular these are untested:

- Visual layout, large font sizes, TalkBack, touch feel, the keyboard, the hardware back button,
  native dialogs and safe-area insets.
- Reading and writing real AsyncStorage on a device.
- Speed on a phone with years of transactions (every figure is recomputed from the full history).
