/**
 * A CSV reader for bank statements. It follows RFC 4180 (quoted fields, doubled
 * quotes, line breaks inside quotes) and also copes with what banks actually
 * export: a byte-order mark, semicolon or tab delimiters, CR, LF or CRLF line
 * ends, blank lines and preamble lines before the real header.
 */

export type Delimiter = ',' | ';' | '\t' | '|';

export const DELIMITERS: readonly Delimiter[] = [',', ';', '\t', '|'];

export interface CsvTable {
  delimiter: Delimiter;
  rows: string[][];
}

/** Splits text into rows of fields. Rows that are entirely empty are dropped. */
export function parseCsv(text: string, delimiter: Delimiter): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  /** Whether the current field began with a quote; its contents are kept untrimmed. */
  let started = false;

  const endField = () => {
    row.push(started ? field : field.trim());
    field = '';
    started = false;
  };
  const endRow = () => {
    endField();
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (started && char !== delimiter && (char === ' ' || char === '	')) {
      // Padding after a closing quote is not part of the value.
      continue;
    }
    if (char === '"' && field.trim() === '' && !started) {
      field = '';
      quoted = true;
      started = true;
    } else if (char === delimiter) {
      endField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      endRow();
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0 || started) endRow();
  return rows;
}

/**
 * Picks the delimiter that splits the most lines into the same number of fields
 * (more than one). Ties go to the order of DELIMITERS.
 */
export function detectDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 20_000);
  let best: { delimiter: Delimiter; score: number } = { delimiter: ',', score: -1 };
  for (const delimiter of DELIMITERS) {
    const rows = parseCsv(sample, delimiter).slice(0, 50);
    const counts = new Map<number, number>();
    for (const row of rows) if (row.length > 1) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
    // The most common width, weighted by how wide it is so a stray comma in a note does not win.
    const score = Math.max(0, ...[...counts.entries()].map(([width, count]) => count * 100 + width));
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}

export function readCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): CsvTable {
  return { delimiter, rows: parseCsv(text, delimiter) };
}

/**
 * Banks often put an account summary above the transactions. The table starts at
 * the first row that has as many fields as most rows below it.
 */
export function findTableStart(rows: readonly string[][]): number {
  const widths = new Map<number, number>();
  for (const row of rows) widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
  let common = 0;
  let commonCount = 0;
  for (const [width, count] of widths) {
    if (count > commonCount || (count === commonCount && width > common)) {
      common = width;
      commonCount = count;
    }
  }
  const index = rows.findIndex((row) => row.length === common);
  return Math.max(0, index);
}

/** Quotes a field for writing CSV when it needs it. */
export function escapeCsvField(value: string, delimiter: Delimiter = ','): string {
  return /["\r\n]/.test(value) || value.includes(delimiter) || value !== value.trim()
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

export function writeCsv(rows: readonly (readonly string[])[], delimiter: Delimiter = ','): string {
  return rows.map((row) => row.map((field) => escapeCsvField(field, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}
