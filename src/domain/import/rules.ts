/**
 * Automatic categorization. Rules are checked in order and the first match
 * wins; when no rule matches, the category used most often before for the same
 * payee is suggested.
 */
import { MAX_AMOUNT, Money } from '../money';
import { CategoryRule, Ledger, TransactionKind } from '../model';
import { MAX_TEXT, groupOf } from '../transactions';

/**
 * Reduces a bank's payee text to what identifies the merchant: lower case, no
 * card numbers, reference codes or punctuation. "AMZN Mktp US*2K4 #8812" → "amzn mktp us".
 */
export function normalizePayee(payee: string): string {
  return payee
    .toLowerCase()
    .replace(/[*#]\s*\w*\d\w*/g, ' ')
    .replace(/\b\w*\d{3,}\w*\b/g, ' ')
    .replace(/[^\p{L}\p{N}\s&']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CategorizeInput {
  payee: string;
  /** Always positive. */
  amount: Money;
  kind: Exclude<TransactionKind, 'transfer'>;
  accountId: string;
}

export function ruleMatches(rule: CategoryRule, input: CategorizeInput): boolean {
  if (rule.kind !== undefined && rule.kind !== input.kind) return false;
  if (rule.accountId !== undefined && rule.accountId !== input.accountId) return false;
  if (rule.minAmount !== undefined && input.amount < rule.minAmount) return false;
  if (rule.maxAmount !== undefined && input.amount > rule.maxAmount) return false;
  const needle = rule.payeeContains.trim().toLowerCase();
  return needle === '' || input.payee.toLowerCase().includes(needle);
}

export type CategorySource = 'rule' | 'history';

export interface Categorized {
  categoryId: string;
  /** The payee to record: the rule's replacement name, or the original text. */
  payee: string;
  source: CategorySource;
  ruleId?: string;
}

/** Whether `categoryId` may be used for this kind of transaction. */
function fits(ledger: Ledger, categoryId: string, kind: CategorizeInput['kind']): boolean {
  const category = ledger.categories.find((item) => item.id === categoryId);
  if (category === undefined || category.hidden) return false;
  // Income may land in a spending category (a refund); spending never in an income one.
  return kind === 'income' || groupOf(ledger.groups, category)?.kind === 'expense';
}

/** The category most often used before for this payee and kind, if any. */
export function learnedCategory(ledger: Ledger, input: CategorizeInput): string | null {
  const payee = normalizePayee(input.payee);
  if (payee === '') return null;
  const counts = new Map<string, number>();
  for (const transaction of ledger.transactions) {
    // Split transactions say little about a payee's usual category, so only plain ones count.
    if (transaction.kind !== input.kind || transaction.categoryId === undefined) continue;
    if (normalizePayee(transaction.payee) !== payee) continue;
    counts.set(transaction.categoryId, (counts.get(transaction.categoryId) ?? 0) + 1);
  }
  const best = [...counts.entries()]
    .filter(([categoryId]) => fits(ledger, categoryId, input.kind))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best === undefined ? null : best[0];
}

export function categorize(ledger: Ledger, input: CategorizeInput): Categorized | null {
  for (const rule of ledger.rules) {
    if (ruleMatches(rule, input) && fits(ledger, rule.categoryId, input.kind)) {
      const renamed = rule.renameTo?.trim();
      return { categoryId: rule.categoryId, payee: renamed ? renamed : input.payee, source: 'rule', ruleId: rule.id };
    }
  }
  const learned = learnedCategory(ledger, input);
  return learned === null ? null : { categoryId: learned, payee: input.payee, source: 'history' };
}

export type RuleDraft = Omit<CategoryRule, 'id'>;

export function ruleError(ledger: Ledger, draft: RuleDraft): string | null {
  if (draft.payeeContains.length > MAX_TEXT || (draft.renameTo ?? '').length > MAX_TEXT) {
    return `Keep text under ${MAX_TEXT} characters.`;
  }
  const bounded = (value: Money | undefined) => value === undefined || (Number.isSafeInteger(value) && value >= 0 && value <= MAX_AMOUNT);
  if (!bounded(draft.minAmount) || !bounded(draft.maxAmount)) return 'Amounts must be whole, positive and not too large.';
  if (draft.minAmount !== undefined && draft.maxAmount !== undefined && draft.minAmount > draft.maxAmount) {
    return 'The smallest amount is above the largest.';
  }
  if (draft.payeeContains.trim() === '' && draft.minAmount === undefined && draft.maxAmount === undefined) {
    return 'Give the rule payee text or an amount range, or it would match everything.';
  }
  if (draft.accountId !== undefined && !ledger.accounts.some((account) => account.id === draft.accountId)) {
    return 'Choose an account, or any account.';
  }
  const category = ledger.categories.find((item) => item.id === draft.categoryId);
  if (category === undefined) return 'Choose a category.';
  if (draft.kind === 'expense' && groupOf(ledger.groups, category)?.kind !== 'expense') {
    return 'Spending needs a spending category.';
  }
  if (draft.kind === undefined && groupOf(ledger.groups, category)?.kind === 'income') {
    return 'A rule for income categories must be limited to income.';
  }
  return null;
}

function clean(draft: RuleDraft): RuleDraft {
  const result: RuleDraft = { payeeContains: draft.payeeContains.trim(), categoryId: draft.categoryId };
  if (draft.kind !== undefined) result.kind = draft.kind;
  if (draft.accountId !== undefined) result.accountId = draft.accountId;
  if (draft.minAmount !== undefined) result.minAmount = draft.minAmount;
  if (draft.maxAmount !== undefined) result.maxAmount = draft.maxAmount;
  if (draft.renameTo !== undefined && draft.renameTo.trim() !== '') result.renameTo = draft.renameTo.trim();
  return result;
}

export function addRule(ledger: Ledger, draft: RuleDraft, id: string): Ledger {
  const error = ruleError(ledger, draft);
  if (error !== null) throw new Error(error);
  return { ...ledger, rules: [...ledger.rules, { id, ...clean(draft) }] };
}

export function editRule(ledger: Ledger, id: string, draft: RuleDraft): Ledger {
  const error = ruleError(ledger, draft);
  if (error !== null) throw new Error(error);
  return { ...ledger, rules: ledger.rules.map((rule) => (rule.id === id ? { id, ...clean(draft) } : rule)) };
}

export function deleteRule(ledger: Ledger, id: string): Ledger {
  return { ...ledger, rules: ledger.rules.filter((rule) => rule.id !== id) };
}

/** Moves a rule one place earlier (-1) or later (1); earlier rules win. */
export function moveRule(ledger: Ledger, id: string, direction: -1 | 1): Ledger {
  const index = ledger.rules.findIndex((rule) => rule.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= ledger.rules.length) return ledger;
  const rules = [...ledger.rules];
  [rules[index], rules[target]] = [rules[target], rules[index]];
  return { ...ledger, rules };
}

/**
 * A rule that would categorize this payee the way the user just did, for a
 * "remember this" offer. The payee is reduced to its stable part.
 */
export function suggestRule(payee: string, categoryId: string, kind: CategorizeInput['kind']): RuleDraft | null {
  const stable = normalizePayee(payee);
  if (stable.length < 3) return null;
  return { payeeContains: stable, categoryId, kind };
}
