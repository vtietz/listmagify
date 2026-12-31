/** Minimal RFC 4180 CSV reading and writing, tolerant of what spreadsheet apps save. */

const DELIMITERS = [',', ';', '\t'];

export function toCsvLine(cells: readonly string[]): string {
  return cells.map((cell) => (/[",;\t\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(',');
}

/** Excel saves with `;` in locales that use a decimal comma, so go by the header line. */
function detectDelimiter(text: string): string {
  const header = text.split(/\r?\n/, 1)[0] ?? '';
  const count = (delimiter: string) => header.split(delimiter).length;
  return DELIMITERS.reduce((best, delimiter) => (count(delimiter) > count(best) ? delimiter : best));
}

/** Reads a quoted cell whose opening quote is at `start`; `end` is behind the closing quote. */
function readQuotedCell(text: string, start: number): { value: string; end: number } {
  let value = '';
  let index = start + 1;
  while (index < text.length) {
    const quote = text.indexOf('"', index);
    if (quote === -1) return { value: value + text.slice(index), end: text.length };
    value += text.slice(index, quote);
    if (text[quote + 1] !== '"') return { value, end: quote + 1 };
    value += '"';
    index = quote + 2;
  }
  return { value, end: index };
}

/** Parses CSV text into rows of cells, leaving out blank lines. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';

  const endRow = () => {
    row.push(cell);
    if (row.some((value) => value.trim() !== '')) rows.push(row);
    row = [];
    cell = '';
  };

  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (char === '"' && cell === '') {
      const quoted = readQuotedCell(text, index);
      cell = quoted.value;
      index = quoted.end;
      continue;
    }

    if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      endRow();
    } else if (char !== '\r') {
      cell += char;
    }
    index += 1;
  }

  endRow();
  return rows;
}
