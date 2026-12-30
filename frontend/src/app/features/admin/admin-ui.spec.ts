import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { describe, expect, it } from 'vitest';

import { provideTranslocoTesting } from '../../testing/transloco-testing';
import { AdminRows, inBatches } from './admin-ui';

function table() {
  TestBed.configureTestingModule({ imports: [provideTranslocoTesting()] });
  return new AdminRows<{ id: string }>(
    TestBed.inject(TranslocoService),
    () => Promise.resolve(),
    (row) => row.id !== 'protected',
  );
}

describe('admin lists', () => {
  it('does not apply a late select-all to a new search', async () => {
    const rows = table();
    const first = { items: [{ id: 'a' }], total: 3 };
    await rows.load('fresh', async () => first);
    rows.selection.toggleAll(true);
    const old = rows.load('all', async () => ({
      items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      total: 3,
    }));
    expect(rows.selection.selecting()).toBe(true);
    await rows.load('fresh', async () => ({ items: [{ id: 'new' }], total: 1 }));
    await old;
    expect(rows.items()).toEqual([{ id: 'new' }]);
    expect(rows.selection.count()).toBe(0);
    expect(rows.selection.selecting()).toBe(false);
  });

  it('does not include protected rows in a range, a direct click or select-all', async () => {
    const rows = table();
    await rows.load('fresh', async () => ({
      items: [{ id: 'a' }, { id: 'protected' }, { id: 'b' }],
      total: 3,
    }));
    const sel = rows.selection;
    sel.row('protected', new MouseEvent('click', { ctrlKey: true }));
    expect(sel.count()).toBe(0);
    sel.box('a', new MouseEvent('click'));
    sel.box('b', new MouseEvent('click', { shiftKey: true }));
    expect([...sel.ids()]).toEqual(['a', 'b']);
    sel.toggle(true);
    expect([...sel.ids()]).toEqual(['a', 'b']);
    expect(sel.all()).toBe(true);
  });

  it('ticks the whole result but keeps rendering incrementally', async () => {
    const rows = table();
    const items = Array.from({ length: 211 }, (_, i) => ({ id: String(i) }));
    const fetch = async (offset: number, limit: number) => ({
      items: items.slice(offset, offset + limit),
      total: items.length,
    });
    await rows.load('fresh', fetch);
    await rows.load('all', fetch);
    expect(rows.selection.count()).toBe(211);
    expect(rows.visible()).toHaveLength(30);
    await rows.load('more', async () => {
      throw new Error('Already loaded');
    });
    expect(rows.visible()).toHaveLength(60);
    expect(rows.selection.all()).toBe(true);
  });

  it('combines multiple pages of video actions including purge bytes and skips', async () => {
    const calls: number[] = [];
    const result = await inBatches(
      Array.from({ length: 205 }, (_, i) => String(i)),
      async (batch) => {
        calls.push(batch.length);
        return { done: batch.length - 1, skipped: [batch[0]!], bytes: batch.length * 2 };
      },
    );
    expect(calls).toEqual([100, 100, 5]);
    expect(result).toEqual({ done: 202, skipped: ['0', '100', '200'], bytes: 410 });
  });
});
