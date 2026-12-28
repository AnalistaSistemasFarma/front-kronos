import { beforeEach, describe, expect, it, vi } from 'vitest';
import { foldText, highlight, isSmallHome, mostUsed, searchAccesses, type HomeModule } from '../homeAccesses';
import { PENDING_COUNTS_TTL_MS, cachedPendingCounts, forgetPendingCounts } from '../pendingCountsCache';

const access = (id_subprocess: number, subprocess: string, subprocess_url?: string) => ({ id_subprocess, subprocess, subprocess_url });
const modules: HomeModule[] = [
  { id_process: 1, process: 'Compras', subprocesses: [access(11, 'Órdenes de compra'), access(12, 'Proveedores')] },
  { id_process: 2, process: 'Comunicación', subprocesses: [access(21, 'Chat', '/process/chat/'), access(22, 'Correo', '/process/correo?x=1')] },
  { id_process: 3, process: 'Mantenimiento', subprocesses: [access(31, 'Órdenes de trabajo'), access(32, 'Equipos')] },
];
const names = (hits: { access: { subprocess: string } }[]) => hits.map((h) => h.access.subprocess);

describe('home accesses', () => {
  it('shows only what the person opens often, without the tabs of the bar', () => {
    const score: Record<number, number> = { 11: 4, 12: 1, 21: 90, 22: 50, 31: 9, 32: 2.9 };
    expect(names(mostUsed(modules, (id) => score[id]))).toEqual(['Órdenes de trabajo', 'Órdenes de compra']);
    expect(mostUsed(modules, () => undefined)).toEqual([]);
  });
  it('searches without accents, first by the name of the access and then by its module', () => {
    expect(names(searchAccesses(modules, 'orden'))).toEqual(['Órdenes de compra', 'Órdenes de trabajo']);
    expect(names(searchAccesses(modules, 'compra'))).toEqual(['Órdenes de compra', 'Proveedores']);
    expect(names(searchAccesses(modules, 'ORDENES mante'))).toEqual(['Órdenes de trabajo']);
    expect(searchAccesses(modules, 'xyz')).toEqual([]);
    expect(searchAccesses(modules, '  ')).toEqual([]);
  });
  it('highlights the original letters', () => {
    expect(foldText('Órdenes ñu')).toBe('ordenes nu');
    expect(highlight('Órdenes de compra', 'orden')).toEqual(['', 'Órden', 'es de compra']);
    expect(highlight('Proveedores', 'compra')).toBeNull();
  });
  it('opens everything only when there is little', () => {
    expect(isSmallHome(modules)).toBe(true);
    expect(isSmallHome([...modules, { ...modules[0], id_process: 4 }])).toBe(false);
  });
});

describe('pending counts cache', () => {
  const value = (tasks: number) => ({ authorizations: 1, tasks });
  beforeEach(() => forgetPendingCounts('a', 'b'));
  it('asks the database once in two minutes, also for simultaneous visits', async () => {
    const load = vi.fn(async () => value(5));
    await Promise.all([cachedPendingCounts('a', load, 1_000), cachedPendingCounts('a', load, 1_001)]);
    await cachedPendingCounts('a', load, 1_000 + PENDING_COUNTS_TTL_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await cachedPendingCounts('a', load, 1_000 + PENDING_COUNTS_TTL_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('is separate per person, and a resolved task clears it', async () => {
    await cachedPendingCounts('a', async () => value(5), 1_000);
    expect(await cachedPendingCounts('b', async () => value(9), 1_000)).toEqual(value(9));
    forgetPendingCounts('a', null, undefined);
    expect(await cachedPendingCounts('a', async () => value(4), 1_001)).toEqual(value(4));
  });
  it('does not keep a failure', async () => {
    await expect(cachedPendingCounts('a', async () => Promise.reject(new Error('db')), 1_000)).rejects.toThrow('db');
    expect(await cachedPendingCounts('a', async () => value(2), 1_001)).toEqual(value(2));
  });
});
