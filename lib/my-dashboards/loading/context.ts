/**
 * Context of the slice being read. The source code (SAP families, views, code sources) does not
 * know about slices: the Service Layer client asks here whether it may go on.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { SliceContext } from './slice-loader';

const storage = new AsyncLocalStorage<SliceContext>();

export function runInSliceContext<T>(context: SliceContext, run: () => Promise<T>): Promise<T> {
  return storage.run(context, run);
}

export function currentSlice(): SliceContext | undefined {
  return storage.getStore();
}
