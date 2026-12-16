import { describe, expect, it } from "vite-plus/test";

import { createLruCache } from "./lruCache.ts";

function bytesCache(maxEntries: number, maxBytes: number) {
  return createLruCache<string>({
    maxEntries,
    maxBytes,
    sizeOf: (value) => value.length,
  });
}

describe("createLruCache", () => {
  it("holds a value it was given and nothing else", () => {
    const cache = bytesCache(2, 100);

    cache.set("a", "alpha");

    expect(cache.get("a")).toBe("alpha");
    expect(cache.get("b")).toBeUndefined();
  });

  it("forgets the entry it has not been asked for the longest", () => {
    const cache = bytesCache(2, 100);
    cache.set("a", "alpha");
    cache.set("b", "bravo");

    // A read makes `a` the most recently used of the two, so the third entry
    // evicts `b` even though `a` was written first.
    cache.get("a");
    cache.set("c", "charlie");

    expect(cache.get("a")).toBe("alpha");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe("charlie");
  });

  it("forgets on the byte cap even while the entry count is under it", () => {
    const cache = bytesCache(10, 9);
    cache.set("a", "12345");
    cache.set("b", "67890");

    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBe("67890");
  });

  it("charges a replaced value once, not twice", () => {
    const cache = bytesCache(10, 8);
    cache.set("a", "12345");
    cache.set("a", "6789");
    cache.set("b", "1");

    // A charge left over from the first write would put the cache over its
    // cap here and evict `a`, the entry it was replacing.
    expect(cache.get("a")).toBe("6789");
    expect(cache.get("b")).toBe("1");
  });

  it("holds nothing after a clear", () => {
    const cache = bytesCache(2, 100);
    cache.set("a", "alpha");
    cache.clear();

    expect(cache.get("a")).toBeUndefined();

    // The freed bytes are back, so the cache takes its cap again.
    cache.set("b", "1234567890");
    cache.set("c", "abcde");
    expect(cache.get("b")).toBe("1234567890");
  });
});
