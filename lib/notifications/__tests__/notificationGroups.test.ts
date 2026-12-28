import { describe, expect, it } from 'vitest';
import { countLabel, groupByDay, groupByMatter, rowTime, type BellNotification } from '../notificationGroups';

const NOW = new Date(2026, 11, 28, 11, 0);
const at = (day: number, hour = 9, minute = 5) => new Date(2026, 11, day, hour, minute).toISOString();
const notice = (id: number, url: string | null, created_at = at(28), title = 'Aviso', body = 'Texto'): BellNotification => ({ id, title, body, url, read_at: null, created_at });
const REQUEST = '/process/request-general/view-request?id=12';

describe('rows by matter', () => {
  it('merges the notices of one link, newest first, wherever they come back to', () => {
    const rows = groupByMatter([notice(1, REQUEST, at(26)), notice(3, `https://app.example.com${REQUEST}&from=general-requests`, at(28)), notice(2, REQUEST, at(27))]);
    expect(rows).toHaveLength(1);
    expect(rows[0].ids).toEqual([3, 2, 1]);
    expect(rows[0].latest.id).toBe(3);
  });

  it('keeps apart other requests, other documents and other kinds of page', () => {
    const links = [REQUEST, `${REQUEST}3`, `${REQUEST}&orionFileId=a`, `${REQUEST}&orionFileId=b`, '/process/request-general/view-activities?id=12', '/process/proyectos/4?conversacion=1', '/process/proyectos/5?conversacion=1'];
    expect(groupByMatter(links.map((url, i) => notice(i + 1, url)))).toHaveLength(links.length);
  });

  it('a general page is not a matter: only identical notices are merged', () => {
    const rows = groupByMatter([notice(1, '/process/invoices', at(28), 'Factura autorizada', 'Factura 1'), notice(2, '/process/invoices', at(28), 'Factura autorizada', 'Factura 2'), notice(3, '/process/invoices', at(27), 'Factura autorizada', 'Factura 1')]);
    expect(rows.map((r) => r.ids)).toEqual([[2], [1, 3]]);
  });

  it('a notice without a link does not open anything', () => {
    expect(groupByMatter([notice(1, null)])[0].path).toBeNull();
  });
});

describe('days and times', () => {
  it('goes by the newest notice, on the calendar of the person', () => {
    const rows = groupByMatter([notice(1, `${REQUEST}1`, at(28, 0, 1)), notice(2, `${REQUEST}2`, at(27, 23, 59)), notice(3, `${REQUEST}3`, at(26))]);
    expect(groupByDay(rows, NOW).map((g) => [g.label, g.rows.map((r) => r.latest.id)])).toEqual([['Hoy', [1]], ['Ayer', [2]], ['Antes', [3]]]);
    expect(groupByDay([], NOW)).toEqual([]);
  });

  it('shows the hour for two days and the date before', () => {
    expect(rowTime(at(28, 9, 5), NOW)).toBe('9:05');
    expect(rowTime(at(27, 16, 30), NOW)).toBe('16:30');
    expect(rowTime(at(24), NOW)).toBe('24 dic');
    expect(rowTime('nothing', NOW)).toBe('');
  });

  it('never gives a false total', () => {
    expect(countLabel(8, false)).toBe('8');
    expect(countLabel(50, true)).toBe('50+');
  });
});
