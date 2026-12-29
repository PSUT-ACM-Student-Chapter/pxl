import { csvResponse as sharedCsvResponse, serializeCsv, type CsvCell } from "@pxl/server/csv";

/** Builds a formula-injection-safe CSV that opens cleanly in Excel (BOM for Arabic text, CRLF line endings). */
export function toCsv(rows: CsvCell[][]): string {
  return serializeCsv(rows, { bom: true, lineEnding: "\r\n" });
}

/** A download response with a sanitized filename and private no-store headers. */
export function csvResponse(body: string, name: string): Response {
  return sharedCsvResponse(name, body);
}
