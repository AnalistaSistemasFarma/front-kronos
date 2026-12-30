import type { TableColumn } from '../../lib/requests-general/tableField';

/** First width of each column of a request table, before the person changes it. */
const BY_TYPE: Partial<Record<TableColumn['type'], number>> = { date: 130, money: 140, number: 120, yesno: 110 };
const TEXT_WIDTH = 170;
const LONG_TEXT_WIDTH = 340;

export const defaultWidths = (columns: TableColumn[]): Record<string, number> =>
  Object.fromEntries(columns.map((c) => [c.key, BY_TYPE[c.type] ?? (/observaci|descripci|detalle/i.test(c.label) ? LONG_TEXT_WIDTH : TEXT_WIDTH)]));

/** Same table, same widths: reading it, correcting it and in every request. */
export const widthsTable = (label: string) =>
  `request-${label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}`;
