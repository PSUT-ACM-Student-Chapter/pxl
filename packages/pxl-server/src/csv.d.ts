export type CsvCell = string | number | bigint | boolean | Date | null | undefined;

export type CsvCellOptions = {
  alwaysQuote?: boolean;
};

export type SerializeCsvOptions = CsvCellOptions & {
  /** Prepend UTF-8 BOM for Arabic Excel compatibility (default: `true`). */
  bom?: boolean;
  /** Line ending (default: `"\r\n"`). */
  lineEnding?: "\r\n" | "\n";
  /** Append trailing line ending when non-empty (default: `true`). */
  trailingNewline?: boolean;
};

export type CsvResponseOptions = SerializeCsvOptions & {
  status?: number;
  headers?: HeadersInit;
};

export function escapeCsvCell(value: CsvCell, opts?: CsvCellOptions): string;
export function escapeTsvCell(value: CsvCell): string;
export function serializeCsv(rows: Iterable<Iterable<CsvCell>>, opts?: SerializeCsvOptions): string;
export function sanitizeCsvFilename(rawFilename: string): { ascii: string; utf8: string };
export function csvResponse(
  filename: string,
  rowsOrCsv: string | Iterable<Iterable<CsvCell>>,
  opts?: CsvResponseOptions,
): Response;
export function tsvResponse(
  filename: string,
  body: string,
  opts?: { status?: number; headers?: HeadersInit },
): Response;
