// src/utils/csv.ts
// The one CSV cell rule of the app: RFC-4180 quoting plus protection against spreadsheet formulas.

/** A number a spreadsheet reads as a number, so `-5` keeps its sign and its type. */
const PLAIN_NUMBER = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i

/** Spreadsheets run a cell that starts with one of these, also after leading white space. */
const FORMULA_START = /^[\s\u0000-\u001f\ufeff]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/

/** One CSV cell. Text that a spreadsheet would run gets a leading apostrophe; numbers stay numbers. */
export function toCsvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  const safe = !PLAIN_NUMBER.test(text) && FORMULA_START.test(text) ? `'${text}` : text
  // A semicolon or tab separates cells in some locales, where the rest would start a new cell.
  return /[",;\t\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
