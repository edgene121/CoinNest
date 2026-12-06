/**
 * Debts the user is paying off. A debt either follows a card or loan account
 * (its balance is what the account owes) or carries a balance entered by hand.
 */
import { MonthKey, isMonthKey } from '../date';
import { MAX_AMOUNT, Money } from '../money';
import { Debt, Ledger } from '../model';
import { MAX_TEXT, balances } from '../transactions';
import { MAX_APR_BPS, amortize, levelPayment } from './amortization';
import { PlanDebt } from './strategies';

/** What is owed now: the linked account's debt, or the balance entered by hand. */
export function debtBalance(ledger: Ledger, debt: Debt, accountBalances = balances(ledger)): Money {
  if (debt.accountId !== undefined) return Math.max(0, -(accountBalances.get(debt.accountId) ?? 0));
  return debt.balance ?? 0;
}

export function planDebts(ledger: Ledger): PlanDebt[] {
  const accountBalances = balances(ledger);
  return ledger.debts.map((debt) => ({
    id: debt.id,
    balance: debtBalance(ledger, debt, accountBalances),
    aprBps: debt.aprBps,
    minimum: debt.minimum,
  }));
}

export type DebtDraft = Omit<Debt, 'id'>;

export function debtError(ledger: Ledger, draft: DebtDraft, id?: string): string | null {
  if (draft.name.trim() === '') return 'Give the debt a name.';
  if (draft.name.length > MAX_TEXT) return `Keep the name under ${MAX_TEXT} characters.`;
  if (!Number.isInteger(draft.aprBps) || draft.aprBps < 0 || draft.aprBps > MAX_APR_BPS) return 'Enter an interest rate from 0 to 1000%.';
  if (!Number.isSafeInteger(draft.minimum) || draft.minimum <= 0 || draft.minimum > MAX_AMOUNT) {
    return 'The minimum payment must be more than zero.';
  }
  if (draft.accountId !== undefined) {
    const account = ledger.accounts.find((item) => item.id === draft.accountId);
    if (account === undefined) return 'Choose an account.';
    if (ledger.debts.some((debt) => debt.id !== id && debt.accountId === draft.accountId)) {
      return 'Another debt already follows that account.';
    }
    if (draft.balance !== undefined) return 'A debt follows its account or has its own balance, not both.';
  } else if (draft.balance === undefined || !Number.isSafeInteger(draft.balance) || draft.balance < 0 || draft.balance > MAX_AMOUNT) {
    return 'Enter what is owed.';
  }
  if (draft.loan !== undefined) {
    const { principal, termMonths, firstPayment } = draft.loan;
    if (!Number.isSafeInteger(principal) || principal <= 0 || principal > MAX_AMOUNT) return 'The amount borrowed must be more than zero.';
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600) return 'The term must be 1 to 600 months.';
    if (!isMonthKey(firstPayment)) return 'Enter the first payment month as YYYY-MM.';
  }
  return null;
}

function clean(draft: DebtDraft): DebtDraft {
  const debt: DebtDraft = { name: draft.name.trim(), aprBps: draft.aprBps, minimum: draft.minimum };
  if (draft.accountId !== undefined) debt.accountId = draft.accountId;
  if (draft.balance !== undefined) debt.balance = draft.balance;
  if (draft.loan !== undefined) debt.loan = { ...draft.loan };
  return debt;
}

export function addDebt(ledger: Ledger, draft: DebtDraft, id: string): Ledger {
  const error = debtError(ledger, draft);
  if (error !== null) throw new Error(error);
  return { ...ledger, debts: [...ledger.debts, { id, ...clean(draft) }] };
}

export function editDebt(ledger: Ledger, id: string, draft: DebtDraft): Ledger {
  const error = debtError(ledger, draft, id);
  if (error !== null) throw new Error(error);
  return { ...ledger, debts: ledger.debts.map((debt) => (debt.id === id ? { id, ...clean(draft) } : debt)) };
}

export function deleteDebt(ledger: Ledger, id: string): Ledger {
  return { ...ledger, debts: ledger.debts.filter((debt) => debt.id !== id) };
}

/** The original schedule of an installment loan, from its terms. */
export function originalSchedule(debt: Debt) {
  if (debt.loan === undefined) return null;
  const payment = levelPayment(debt.loan.principal, debt.aprBps, debt.loan.termMonths);
  return { payment, schedule: amortize(debt.loan.principal, debt.aprBps, payment, debt.loan.firstPayment) };
}

export interface LoanStatus {
  /** Where the original schedule says the balance should be after last month's payment. */
  scheduledBalance: Money;
  /** Positive when the loan is ahead of schedule (owes less than planned). */
  ahead: Money;
  paymentsMade: number;
  paymentsLeft: number;
}

/** Compares an installment loan's balance with where its schedule says it should be in `month`. */
export function loanStatus(ledger: Ledger, debt: Debt, month: MonthKey): LoanStatus | null {
  const original = originalSchedule(debt);
  if (original === null || !original.schedule.ok) return null;
  const rows = original.schedule.rows;
  const made = rows.filter((row) => row.month < month).length;
  const scheduledBalance = made === 0 ? debt.loan!.principal : rows[made - 1].balance;
  return {
    scheduledBalance,
    ahead: scheduledBalance - debtBalance(ledger, debt),
    paymentsMade: made,
    paymentsLeft: rows.length - made,
  };
}
