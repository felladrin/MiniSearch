/**
 * A bounded map that forgets the least recently used entry once it is over
 * either cap: an entry count, so a run of tiny values cannot grow it without
 * bound, and a byte total, so a few large ones cannot either.
 *
 * Insertion order is recency order: a read or a write moves the key to the
 * end, and eviction takes from the front. Only the caller knows what a value
 * weighs, so `sizeOf` says, and only the caller knows what the caps are worth.
 */
export interface LruCacheOptions<T> {
  maxEntries: number;
  maxBytes: number;
  sizeOf: (value: T) => number;
}

export interface LruCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  clear(): void;
}

export function createLruCache<T>(options: LruCacheOptions<T>): LruCache<T> {
  const entries = new Map<string, T>();
  let bytes = 0;

  return {
    get(key) {
      const value = entries.get(key);
      if (value === undefined) return undefined;
      // A Map keeps a key's original position on `set`, so moving it to the
      // end, away from the eviction side, takes a delete first.
      entries.delete(key);
      entries.set(key, value);
      return value;
    },

    set(key, value) {
      const previous = entries.get(key);
      if (previous !== undefined) {
        bytes -= options.sizeOf(previous);
        entries.delete(key);
      }
      entries.set(key, value);
      bytes += options.sizeOf(value);

      while (entries.size > options.maxEntries || bytes > options.maxBytes) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        const evicted = entries.get(oldestKey);
        entries.delete(oldestKey);
        if (evicted !== undefined) bytes -= options.sizeOf(evicted);
      }
    },

    clear() {
      entries.clear();
      bytes = 0;
    },
  };
}
