/** Pieces shared by the readers of exported bank files (see import-file.ts). */

export type Cell = string | number | null;
export type Table = Cell[][];

/** Why a file couldn't be read; the import dialog words it in the user's language. */
export type FileReadProblem = "empty" | "noRows" | "noTable" | "noSheets" | "damaged" | "password";

export class FileReadError extends Error {
  constructor(public problem: FileReadProblem) {
    super(problem);
  }
}

/** Built-in Excel number formats that are dates. */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** Whether a number format shows a number as a date. `code` is set for formats the file defines. */
export function isDateFormat(id: number, code?: string): boolean {
  if (code == null) return BUILTIN_DATE_FORMATS.has(id);
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
  return /[dmy]/i.test(bare) && !/^[#0.,%\s]*$/.test(bare);
}

export function excelSerialToDay(serial: number, since1904 = false): string {
  // Day 0 is 1899-12-30 once Excel's fictional 1900-02-29 is accounted for.
  // The fraction is the time of day, so it's dropped, never rounded up.
  const epoch = since1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(Math.floor(serial) * 86_400_000 + epoch);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}
