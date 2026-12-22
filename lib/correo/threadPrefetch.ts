/**
 * Prefetch of threads so that opening one paints its body at once. Deliberately small: one request at a
 * time, a short queue and a cap per minute, because Exchange limits concurrent requests per mailbox.
 * It only READS the thread; marking it as read happens when the person opens it.
 */

export interface ThreadPrefetcherOptions<T> {
  load: (conversationId: string) => Promise<T>;
  isCached: (conversationId: string) => boolean;
  maxPerMinute?: number;
  maxQueue?: number;
  now?: () => number;
}

export class ThreadPrefetcher<T> {
  private queue: string[] = [];
  private current: { id: string; promise: Promise<T | null> } | null = null;
  private started: number[] = [];
  private readonly now: () => number;

  constructor(private readonly options: ThreadPrefetcherOptions<T>) {
    this.now = options.now ?? Date.now;
  }

  /** Adds threads to the queue. `first`: ahead of the others (the pointer is on it). */
  request(ids: string[], first = false): void {
    const wanted = [...new Set(ids)].filter((id) => id !== this.current?.id && !this.options.isCached(id));
    const rest = this.queue.filter((id) => !wanted.includes(id));
    this.queue = (first ? [...wanted, ...rest] : [...rest, ...wanted]).slice(0, this.options.maxQueue ?? 3);
    this.pump();
  }

  /** Drops what has not started. */
  cancel(): void {
    this.queue = [];
  }

  /** The request already in flight for this thread, if any (null result = it failed). */
  inFlight(id: string): Promise<T | null> | null {
    return this.current?.id === id ? this.current.promise : null;
  }

  private pump(): void {
    if (this.current) return;
    const now = this.now();
    this.started = this.started.filter((t) => now - t < 60_000);
    if (this.started.length >= (this.options.maxPerMinute ?? 12)) {
      this.queue = [];
      return;
    }
    const id = this.queue.shift();
    if (id === undefined) return;
    if (this.options.isCached(id)) return this.pump();
    this.started.push(now);
    const promise = this.options
      .load(id)
      .catch(() => null)
      .finally(() => {
        this.current = null;
        this.pump();
      });
    this.current = { id, promise };
  }
}
