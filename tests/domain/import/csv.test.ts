import { detectDelimiter, findTableStart, parseCsv, readCsv, writeCsv } from '../../../src/domain/import/csv';
import { AmountStyle, detectDateFormats, detectDecimalMark, parseBankAmount, parseDate } from '../../../src/domain/import/formats';
import { seededRandom } from '../../helpers';

describe('parseCsv', () => {
  it('reads plain rows with any line ending', () => {
    expect(parseCsv('a,b\r\nc,d\ne,f\rg,h', ',')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
      ['g', 'h'],
    ]);
  });

  it('handles quotes, doubled quotes, delimiters and line breaks inside quotes', () => {
    expect(parseCsv('"Smith, J","He said ""hi""","line\nbreak"\n', ',')).toEqual([['Smith, J', 'He said "hi"', 'line\nbreak']]);
  });

  it('keeps empty fields, trims unquoted ones and drops blank lines', () => {
    expect(parseCsv('a,,c\n\n  , ,\n x , "  y  " ,z\n', ',')).toEqual([
      ['a', '', 'c'],
      ['x', '  y  ', 'z'],
    ]);
  });

  it('strips a byte-order mark and reads a last line without a line end', () => {
    expect(parseCsv('﻿date;amount\n2026-01-01;5', ';')).toEqual([
      ['date', 'amount'],
      ['2026-01-01', '5'],
    ]);
  });

  it('round-trips anything it writes', () => {
    const random = seededRandom(5);
    const alphabet = ['a', 'b', ',', ';', '"', '\n', '\r\n', ' ', 'é', '1'];
    for (let i = 0; i < 200; i++) {
      const rows = Array.from({ length: random.int(1, 5) }, () =>
        Array.from({ length: 3 }, () => Array.from({ length: random.int(1, 6) }, () => random.pick(alphabet)).join('')),
      ).filter((row) => row.some((field) => field !== ''));
      const text = writeCsv(rows);
      expect(parseCsv(text, ',')).toEqual(rows);
    }
  });
});

describe('detecting the layout', () => {
  it('finds the delimiter', () => {
    expect(detectDelimiter('Date;Amount;Payee\n01.02.2026;-5,00;Shop\n')).toBe(';');
    expect(detectDelimiter('Date\tAmount\n2026-02-01\t5.00\n')).toBe('\t');
    expect(detectDelimiter('Date,Amount,Payee\n2026-02-01,"1,234.00",Shop\n')).toBe(',');
    // A comma in the amounts must not beat the real delimiter.
    expect(detectDelimiter('Datum;Betrag;Text\n01.02.2026;-1,50;A\n02.02.2026;-2,50;B\n')).toBe(';');
  });

  it('skips a preamble above the table', () => {
    const table = readCsv('Account: 1234\nBalance,500\n\nDate,Payee,Amount\n2026-01-01,A,-1\n2026-01-02,B,-2\n');
    expect(findTableStart(table.rows)).toBe(2);
    expect(table.rows[findTableStart(table.rows)]).toEqual(['Date', 'Payee', 'Amount']);
  });
});

describe('dates', () => {
  it.each<[string, Parameters<typeof parseDate>[1], string | null]>([
    ['2026-03-04', 'YMD', '2026-03-04'],
    ['2026/3/4', 'YMD', '2026-03-04'],
    ['04/03/2026', 'DMY', '2026-03-04'],
    ['04.03.26', 'DMY', '2026-03-04'],
    ['03/04/2026', 'MDY', '2026-03-04'],
    ['20260304', 'YYYYMMDD', '2026-03-04'],
    ['2026-03-04T10:15:00Z', 'YMD', '2026-03-04'],
    ['04/03/2026 23:59', 'DMY', '2026-03-04'],
    ['4 Mar 2026', 'MDY', '2026-03-04'],
    ['04-MAR-26', 'YMD', '2026-03-04'],
    ['Mar 4, 2026', 'DMY', '2026-03-04'],
    ['4 September 2026', 'DMY', '2026-09-04'],
    ['29/02/2027', 'DMY', null],
    ['29/02/2028', 'DMY', '2028-02-29'],
    ['13/13/2026', 'DMY', null],
    ['2026-03-04', 'DMY', null],
    ['yesterday', 'YMD', null],
  ])('reads %p as %p → %p', (text, format, expected) => {
    expect(parseDate(text, format)).toBe(expected);
  });

  it('narrows formats using every value', () => {
    expect(detectDateFormats(['03/04/2026', '05/06/2026'])).toEqual(['DMY', 'MDY']);
    expect(detectDateFormats(['03/04/2026', '25/06/2026'])).toEqual(['DMY']);
    expect(detectDateFormats(['03/04/2026', '06/25/2026'])).toEqual(['MDY']);
    expect(detectDateFormats(['2026-01-31'])).toEqual(['YMD']);
    expect(detectDateFormats(['hello'])).toEqual([]);
  });
});

describe('amounts', () => {
  const point = { decimal: '.' as const };
  const comma = { decimal: ',' as const };

  it.each<[string, AmountStyle, number | null]>([
    ['1,234.56', point, 123456],
    ['-12.00', point, -1200],
    ['12.00-', point, -1200],
    ['(12.50)', point, -1250],
    ['+5', point, 500],
    ['$1,000', point, 100000],
    ['-$5.25', point, -525],
    ['€ 12.5', point, 1250],
    ['12.00 EUR', point, 1200],
    ['USD 7.10', point, 710],
    ['50.00 DR', point, -5000],
    ['50.00 CR', point, 5000],
    ['1.234,56', comma, 123456],
    ['-1 234,56', comma, -123456],
    ['1 234,5', comma, 123450],
    ['−3,10', comma, -310],
    ['12.345', point, null],
    ['abc', point, null],
    ['', point, null],
    ['1,234.56', comma, null],
  ])('reads %p', (text, style, expected) => {
    expect(parseBankAmount(text, style, 2)).toBe(expected);
  });

  it('follows the currency digits', () => {
    expect(parseBankAmount('5,000', { decimal: '.' }, 0)).toBe(5000);
    expect(parseBankAmount('5.5', { decimal: '.' }, 0)).toBeNull();
    expect(parseBankAmount('1.005', { decimal: '.' }, 3)).toBe(1005);
  });

  it('guesses the decimal mark', () => {
    expect(detectDecimalMark(['-12.50', '1,234.00'])).toBe('.');
    expect(detectDecimalMark(['-12,50', '1.234,00'])).toBe(',');
    expect(detectDecimalMark(['-12,5'])).toBe(',');
    expect(detectDecimalMark(['1.234', '5.678'])).toBe(',');
    expect(detectDecimalMark(['1,234', '5,678'])).toBe('.');
    expect(detectDecimalMark(['12', '7'])).toBe('.');
  });
});
