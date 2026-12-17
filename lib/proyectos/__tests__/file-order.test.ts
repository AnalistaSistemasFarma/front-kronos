import { describe, expect, it } from 'vitest';
import { compareProjectFiles, mergeFolderOrder, moveItem, nextSortOrders, parseFileOrder, sameFileSet, sortProjectFiles } from '../file-order';
import { MAX_PROJECT_FILES } from '../../chat/projects-rules';

/** Manual order of the project files (2026-12-17): pure rules. */
const file = (id: number, sortOrder: number | null, createdAt: string) => ({ id, sortOrder, createdAt });

describe('sortProjectFiles', () => {
  it('without an order keeps the previous behaviour: newest first', () => {
    const files = [file(1, null, '2026-12-01T10:00:00Z'), file(2, null, '2026-12-03T10:00:00Z'), file(3, null, '2026-12-02T10:00:00Z')];
    expect(sortProjectFiles(files, (f) => f).map((f) => f.id)).toEqual([2, 3, 1]);
  });

  it('ordered files first (ascending), never-ordered ones after them, newest first', () => {
    const files = [
      file(1, 2, '2026-12-01T10:00:00Z'),
      file(2, null, '2026-12-05T10:00:00Z'),
      file(3, 1, '2026-12-02T10:00:00Z'),
      file(4, null, '2026-12-06T10:00:00Z'),
      file(5, 3, '2026-12-03T10:00:00Z'),
    ];
    expect(sortProjectFiles(files, (f) => f).map((f) => f.id)).toEqual([3, 1, 5, 4, 2]);
  });

  it('ties break by id; Date values and invalid dates are accepted', () => {
    expect(compareProjectFiles(file(7, 1, 'x'), file(3, 1, 'x'))).toBeGreaterThan(0);
    expect(compareProjectFiles(file(7, null, 'not-a-date'), file(3, null, 'not-a-date'))).toBeLessThan(0);
    const d = new Date('2026-12-01T10:00:00Z');
    expect(compareProjectFiles({ id: 1, sortOrder: null, createdAt: d }, { id: 2, sortOrder: null, createdAt: new Date(d.getTime() + 1000) })).toBeGreaterThan(0);
  });

  it('does not change the input array', () => {
    const files = [file(1, 2, 'x'), file(2, 1, 'x')];
    sortProjectFiles(files, (f) => f);
    expect(files.map((f) => f.id)).toEqual([1, 2]);
  });
});

describe('parseFileOrder', () => {
  it('accepts a list of distinct positive integers', () => {
    expect(parseFileOrder({ fileIds: [3, 1, 2] })).toEqual([3, 1, 2]);
  });

  it.each([
    ['null body', null],
    ['no list', {}],
    ['not a list', { fileIds: '1,2' }],
    ['empty', { fileIds: [] }],
    ['repeated id', { fileIds: [1, 1] }],
    ['zero', { fileIds: [0] }],
    ['decimal', { fileIds: [1.5] }],
    ['string id', { fileIds: ['1'] }],
    ['beyond INT', { fileIds: [2_147_483_648] }],
    ['too long', { fileIds: Array.from({ length: MAX_PROJECT_FILES + 1 }, (_, i) => i + 1) }],
  ])('rejects %s', (_label, body) => {
    expect(parseFileOrder(body)).toBeNull();
  });
});

describe('sameFileSet', () => {
  it('true only with exactly the same ids', () => {
    expect(sameFileSet([3, 1, 2], [1, 2, 3])).toBe(true);
    expect(sameFileSet([1, 2], [1, 2, 3])).toBe(false);
    expect(sameFileSet([1, 2, 4], [1, 2, 3])).toBe(false);
  });
});

describe('moveItem', () => {
  it('moves up and down and returns a copy', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });

  it('out of range or same position changes nothing', () => {
    expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], -1, 0)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 0, 2)).toEqual(['a', 'b']);
  });
});

describe('mergeFolderOrder', () => {
  it('puts the new order of one folder back in its slots and leaves the others where they were', () => {
    // Project: 10 (root), 20 (folder A), 30 (root), 40 (folder A), 50 (folder A)
    expect(mergeFolderOrder([10, 20, 30, 40, 50], [50, 20, 40])).toEqual([10, 50, 30, 20, 40]);
  });
});

describe('nextSortOrders', () => {
  it('NULL while the project was never ordered; max + 1… afterwards', () => {
    expect(nextSortOrders(null, 2)).toEqual([null, null]);
    expect(nextSortOrders(undefined, 1)).toEqual([null]);
    expect(nextSortOrders(7, 3)).toEqual([8, 9, 10]);
  });
});
