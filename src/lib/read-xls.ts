/**
 * Reads the pre-2007 binary .xls format (BIFF), which One Zero and other
 * Israeli banks still export. An .xls is a small file system (OLE compound
 * file) holding a "Workbook" stream of records. Only cell values and number
 * formats are read, enough to turn the first sheet with data into a table.
 */

import {
  excelSerialToDay,
  FileReadError,
  isDateFormat,
  type Cell,
  type Table,
} from "./spreadsheet";

const END_OF_CHAIN = 0xfffffffe;
const NO_STREAM = 0xffffffff;

const REC = {
  FORMULA: 0x0006,
  EOF: 0x000a,
  DATEMODE: 0x0022,
  FILEPASS: 0x002f,
  CONTINUE: 0x003c,
  CODEPAGE: 0x0042,
  BOUNDSHEET: 0x0085,
  MULRK: 0x00bd,
  RSTRING: 0x00d6,
  XF: 0x00e0,
  SST: 0x00fc,
  LABELSST: 0x00fd,
  NUMBER: 0x0203,
  LABEL: 0x0204,
  BOOLERR: 0x0205,
  STRING: 0x0207,
  RK: 0x027e,
  FORMAT: 0x041e,
  FORMAT_OLD: 0x001e,
  BOF: 0x0809,
} as const;

interface Rec {
  type: number;
  data: Uint8Array;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

// ---------------------------------------------------------------------------
// The compound file: find the workbook stream

function workbookStream(bytes: Uint8Array): Uint8Array {
  const dv = view(bytes);
  const sectorSize = 1 << dv.getUint16(30, true);
  const miniSize = 1 << dv.getUint16(32, true);
  const miniCutoff = dv.getUint32(56, true);
  const perSector = sectorSize / 4;
  const maxSectors = Math.ceil(bytes.length / sectorSize) + 1;
  const sectorAt = (n: number) => bytes.subarray((n + 1) * sectorSize, (n + 2) * sectorSize);

  // Where the allocation table lives: 109 entries in the header, then chained sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) fatSectors.push(dv.getUint32(76 + i * 4, true));
  let difat = dv.getUint32(68, true);
  for (let guard = 0; difat < END_OF_CHAIN && guard < maxSectors; guard++) {
    const s = view(sectorAt(difat));
    for (let i = 0; i < perSector - 1; i++) fatSectors.push(s.getUint32(i * 4, true));
    difat = s.getUint32((perSector - 1) * 4, true);
  }
  const fat: number[] = [];
  for (const n of fatSectors) {
    // Unused slots (0xFFFFFFFF) end the list.
    if (n >= END_OF_CHAIN) continue;
    const s = sectorAt(n);
    const sv = view(s);
    for (let i = 0; i + 4 <= s.length; i += 4) fat.push(sv.getUint32(i, true));
  }

  const readChain = (start: number): Uint8Array => {
    const parts: Uint8Array[] = [];
    for (let n = start; n < END_OF_CHAIN && parts.length <= maxSectors; n = fat[n] ?? END_OF_CHAIN) {
      parts.push(sectorAt(n));
    }
    return concat(parts);
  };

  const directory = readChain(dv.getUint32(48, true));
  const dir = view(directory);
  let root: { start: number } | null = null;
  let book: { start: number; size: number } | null = null;
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const nameBytes = Math.max(0, dir.getUint16(at + 64, true) - 2);
    const name = new TextDecoder("utf-16le").decode(directory.subarray(at, at + Math.min(64, nameBytes)));
    const kind = directory[at + 66];
    const start = dir.getUint32(at + 116, true);
    const size = dir.getUint32(at + 120, true);
    if (kind === 5) root = { start };
    // "Workbook" since Excel 97, "Book" before it. Some files carry both; the newer wins.
    else if (kind === 2 && (name === "Workbook" || (name === "Book" && !book))) book = { start, size };
  }
  if (!book || book.start === NO_STREAM) throw new FileReadError("noSheets");

  if (book.size >= miniCutoff || !root) return readChain(book.start).subarray(0, book.size);

  // Small streams sit in the "mini stream", with an allocation table of their own.
  const mini = readChain(root.start);
  const miniFatBytes = readChain(dv.getUint32(60, true));
  const miniFat = view(miniFatBytes);
  const parts: Uint8Array[] = [];
  for (let n = book.start; n < END_OF_CHAIN && parts.length * miniSize < book.size + miniSize; ) {
    parts.push(mini.subarray(n * miniSize, (n + 1) * miniSize));
    n = n * 4 + 4 <= miniFatBytes.length ? miniFat.getUint32(n * 4, true) : END_OF_CHAIN;
  }
  return concat(parts).subarray(0, book.size);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Records and strings

function* records(stream: Uint8Array, from = 0): Generator<Rec & { offset: number }> {
  const dv = view(stream);
  let at = from;
  while (at + 4 <= stream.length) {
    const type = dv.getUint16(at, true);
    const size = dv.getUint16(at + 2, true);
    yield { type, data: stream.subarray(at + 4, at + 4 + size), offset: at };
    at += 4 + size;
  }
}

/** UTF-16, or its low bytes alone when every character fits in one. */
function chars(bytes: Uint8Array, wide: boolean): string {
  if (wide) return new TextDecoder("utf-16le").decode(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

/** Bytes of a record and the CONTINUE records after it, which long strings run across. */
class Segments {
  private part = 0;
  private at = 0;
  constructor(private parts: Uint8Array[]) {}

  get done(): boolean {
    this.settle();
    return this.part >= this.parts.length;
  }

  private settle(): void {
    while (this.part < this.parts.length && this.at >= this.parts[this.part].length) {
      this.part++;
      this.at = 0;
    }
  }

  byte(): number {
    this.settle();
    if (this.part >= this.parts.length) throw new FileReadError("damaged");
    return this.parts[this.part][this.at++];
  }

  u16(): number {
    return this.byte() | (this.byte() << 8);
  }

  u32(): number {
    return this.u16() + this.u16() * 0x10000;
  }

  skip(n: number): void {
    for (let left = n; left > 0; ) {
      this.settle();
      if (this.part >= this.parts.length) return;
      const step = Math.min(left, this.parts[this.part].length - this.at);
      this.at += step;
      left -= step;
    }
  }

  /** Text that crosses into the next record starts there with a fresh "wide or not" byte. */
  text(count: number, wide: boolean): string {
    let out = "";
    let left = count;
    while (left > 0) {
      if (this.part >= this.parts.length) throw new FileReadError("damaged");
      const part = this.parts[this.part];
      const width = wide ? 2 : 1;
      const fits = Math.min(left, Math.floor((part.length - this.at) / width));
      out += chars(part.subarray(this.at, this.at + fits * width), wide);
      this.at += fits * width;
      left -= fits;
      if (left > 0) {
        this.part++;
        this.at = 0;
        wide = (this.byte() & 1) !== 0;
      }
    }
    return out;
  }
}

/** A string with a 16-bit length, options byte and optional formatting runs. */
function unicodeString(seg: Segments, length = seg.u16()): string {
  const flags = seg.byte();
  const runs = flags & 0x08 ? seg.u16() : 0;
  const extra = flags & 0x04 ? seg.u32() : 0;
  const s = seg.text(length, (flags & 1) !== 0);
  seg.skip(runs * 4 + extra);
  return s;
}

/** Excel's packed number: 30 bits of a double or an integer, maybe times 100. */
function rkNumber(rk: number): number {
  let n: number;
  if (rk & 2) {
    n = rk >> 2;
  } else {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setInt32(4, rk & ~3, true);
    n = dv.getFloat64(0, true);
  }
  return rk & 1 ? n / 100 : n;
}

// ---------------------------------------------------------------------------
// The workbook

/** Labels in pre-97 files are single-byte text; Hebrew ones say 1255. */
function codepageDecoder(codepage: number): TextDecoder {
  try {
    return new TextDecoder(codepage >= 1250 && codepage <= 1258 ? `windows-${codepage}` : "windows-1255");
  } catch {
    return new TextDecoder("windows-1255");
  }
}

export function readXls(bytes: Uint8Array): Table {
  try {
    return readWorkbook(workbookStream(bytes));
  } catch (err) {
    if (err instanceof FileReadError) throw err;
    // Offsets pointing outside the file.
    throw new FileReadError("damaged");
  }
}

function readWorkbook(stream: Uint8Array): Table {
  const all = [...records(stream)];
  let unicode = true;
  let decoder = codepageDecoder(1255);
  let since1904 = false;
  const sheets: { offset: number; hidden: boolean }[] = [];
  const formats = new Map<number, string>();
  const xfFormat: number[] = [];
  let shared: string[] = [];

  const label = (data: Uint8Array): string => {
    if (unicode) return unicodeString(new Segments([data]));
    const length = data[0] | (data[1] << 8);
    return decoder.decode(data.subarray(2, 2 + length));
  };

  for (let i = 0; i < all.length; i++) {
    const { type, data } = all[i];
    const dv = view(data);
    if (type === REC.BOF && i === 0) unicode = dv.getUint16(0, true) >= 0x0600;
    else if (type === REC.FILEPASS) throw new FileReadError("password");
    else if (type === REC.CODEPAGE) decoder = codepageDecoder(dv.getUint16(0, true));
    else if (type === REC.DATEMODE) since1904 = dv.getUint16(0, true) === 1;
    else if (type === REC.BOUNDSHEET) {
      // Type 0 is a worksheet; charts and macro sheets hold no table.
      if (data[5] === 0) sheets.push({ offset: dv.getUint32(0, true), hidden: (data[4] & 3) !== 0 });
    } else if (type === REC.FORMAT || type === REC.FORMAT_OLD) {
      const id = dv.getUint16(0, true);
      const code = unicode
        ? unicodeString(new Segments([data.subarray(2)]))
        : decoder.decode(data.subarray(3, 3 + data[2]));
      formats.set(id, code);
    } else if (type === REC.XF) xfFormat.push(dv.getUint16(2, true));
    else if (type === REC.SST) {
      const parts = [data.subarray(8)];
      while (all[i + 1]?.type === REC.CONTINUE) parts.push(all[++i].data);
      const seg = new Segments(parts);
      const count = dv.getUint32(4, true);
      shared = [];
      while (shared.length < count && !seg.done) shared.push(unicodeString(seg));
    } else if (type === REC.EOF) break;
  }

  const number = (value: number, xf: number): Cell => {
    const format = xfFormat[xf] ?? 0;
    return isDateFormat(format, formats.get(format)) ? excelSerialToDay(value, since1904) : value;
  };

  // The first sheet that has rows; hidden ones only when nothing else does.
  sheets.sort((a, b) => Number(a.hidden) - Number(b.hidden));
  for (const sheet of sheets) {
    const table = readSheet(stream, sheet.offset, { number, label, shared });
    if (table.length > 0) return table;
  }
  if (sheets.length === 0) throw new FileReadError("noSheets");
  return [];
}

function readSheet(
  stream: Uint8Array,
  offset: number,
  book: { number: (v: number, xf: number) => Cell; label: (data: Uint8Array) => string; shared: string[] }
): Table {
  const rows: Table = [];
  const put = (r: number, c: number, value: Cell) => {
    (rows[r] ??= [])[c] = value;
  };
  let depth = 0;
  // A formula that gives text stores it in the STRING record that follows.
  let textAt: { r: number; c: number } | null = null;

  for (const { type, data } of records(stream, offset)) {
    if (type === REC.BOF) {
      depth++;
      continue;
    }
    if (type === REC.EOF) {
      // Embedded charts nest their own BOF/EOF pair inside the sheet.
      if (--depth <= 0) break;
      continue;
    }
    if (depth !== 1 || data.length < 6) {
      if (type === REC.STRING && textAt) put(textAt.r, textAt.c, book.label(data));
      continue;
    }
    const dv = view(data);
    const r = dv.getUint16(0, true);
    const c = dv.getUint16(2, true);
    const xf = dv.getUint16(4, true);
    if (type === REC.LABELSST) put(r, c, book.shared[dv.getUint32(6, true)] ?? "");
    else if (type === REC.LABEL || type === REC.RSTRING) put(r, c, book.label(data.subarray(6)));
    else if (type === REC.NUMBER) put(r, c, book.number(dv.getFloat64(6, true), xf));
    else if (type === REC.RK) put(r, c, book.number(rkNumber(dv.getInt32(6, true)), xf));
    else if (type === REC.MULRK) {
      const last = dv.getUint16(data.length - 2, true);
      for (let i = 0; c + i <= last; i++) {
        put(r, c + i, book.number(rkNumber(dv.getInt32(6 + i * 6, true)), dv.getUint16(4 + i * 6, true)));
      }
    } else if (type === REC.BOOLERR) {
      if (data[7] === 0) put(r, c, data[6] ? "TRUE" : "FALSE");
    } else if (type === REC.FORMULA) {
      if (dv.getUint16(12, true) !== 0xffff) put(r, c, book.number(dv.getFloat64(6, true), xf));
      else if (data[6] === 0) textAt = { r, c };
      else if (data[6] === 1) put(r, c, data[8] ? "TRUE" : "FALSE");
    } else if (type === REC.STRING && textAt) {
      put(textAt.r, textAt.c, book.label(data));
      textAt = null;
    }
  }
  return Array.from(rows, (row) => Array.from(row ?? [], (x) => x ?? null));
}
