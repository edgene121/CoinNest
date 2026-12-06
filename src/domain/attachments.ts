/**
 * Attachments record that a receipt or invoice exists and where it is kept.
 * CoinNest stores only these details, never the file itself.
 */
import { DayKey, isDayKey } from './date';
import { Attachment, Ledger } from './model';

export const MAX_ATTACHMENTS = 10;
/** 100 MB: larger files are not receipts. */
export const MAX_ATTACHMENT_SIZE = 100 * 1024 * 1024;

const MIME_PATTERN = /^[a-z]+\/[a-z0-9.+-]+$/;

const EXTENSION_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  html: 'text/html',
  eml: 'message/rfc822',
};

/** Guesses a type from a file name, falling back to a generic binary type. */
export function mimeTypeFor(name: string): string {
  const extension = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase();
  return (extension !== undefined && EXTENSION_TYPES[extension]) || 'application/octet-stream';
}

/** "2.4 MB", "830 KB" or "512 B". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function attachmentError(attachment: Omit<Attachment, 'id'>): string | null {
  if (attachment.name.trim() === '') return 'Give the attachment a name.';
  if (attachment.name.length > 120) return 'Keep the attachment name under 120 characters.';
  if (!MIME_PATTERN.test(attachment.mimeType)) return 'Unknown file type.';
  if (attachment.size !== undefined && (!Number.isSafeInteger(attachment.size) || attachment.size < 0 || attachment.size > MAX_ATTACHMENT_SIZE)) {
    return 'That file is too large to be a receipt.';
  }
  if (attachment.uri !== undefined && (attachment.uri.length > 2000 || !/^[a-z][a-z0-9+.-]+:/i.test(attachment.uri))) {
    return 'The location must be a link such as file:// or https://.';
  }
  if (!isDayKey(attachment.addedOn)) return 'The date is not valid.';
  return null;
}

export function attachmentsError(attachments: readonly Attachment[]): string | null {
  if (attachments.length > MAX_ATTACHMENTS) return `A transaction can have at most ${MAX_ATTACHMENTS} attachments.`;
  if (new Set(attachments.map((item) => item.id)).size !== attachments.length) return 'An attachment is listed twice.';
  for (const attachment of attachments) {
    const error = attachmentError(attachment);
    if (error !== null) return error;
  }
  return null;
}

export interface AttachmentDraft {
  name: string;
  uri?: string;
  size?: number;
  mimeType?: string;
}

/** Adds an attachment's details to a transaction. */
export function attach(ledger: Ledger, transactionId: string, draft: AttachmentDraft, id: string, today: DayKey): Ledger {
  const transaction = ledger.transactions.find((item) => item.id === transactionId);
  if (transaction === undefined) throw new Error(`No transaction ${transactionId}`);
  const attachment: Attachment = { id, name: draft.name.trim(), mimeType: draft.mimeType ?? mimeTypeFor(draft.name), addedOn: today };
  if (draft.size !== undefined) attachment.size = draft.size;
  if (draft.uri !== undefined && draft.uri.trim() !== '') attachment.uri = draft.uri.trim();
  const attachments = [...(transaction.attachments ?? []), attachment];
  const error = attachmentsError(attachments);
  if (error !== null) throw new Error(error);
  return {
    ...ledger,
    transactions: ledger.transactions.map((item) => (item.id === transactionId ? { ...item, attachments } : item)),
  };
}

export function detach(ledger: Ledger, transactionId: string, attachmentId: string): Ledger {
  return {
    ...ledger,
    transactions: ledger.transactions.map((item) => {
      if (item.id !== transactionId || item.attachments === undefined) return item;
      const { attachments, ...rest } = item;
      const kept = attachments.filter((attachment) => attachment.id !== attachmentId);
      return kept.length === 0 ? rest : { ...rest, attachments: kept };
    }),
  };
}

/** Transactions with spending above `threshold` and no attachment, for "receipts to file" lists. */
export function missingReceipts(ledger: Ledger, threshold: number, from: DayKey): string[] {
  return ledger.transactions
    .filter((item) => item.kind === 'expense' && item.amount >= threshold && item.date >= from && (item.attachments?.length ?? 0) === 0)
    .map((item) => item.id);
}
