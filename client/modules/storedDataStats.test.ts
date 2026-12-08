import Dexie from "dexie";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { formatBytes } from "./formatBytes";
import {
  collectStoredDataStats,
  describeStorageUsage,
} from "./storedDataStats";

describe("formatBytes", () => {
  it("names the unit that keeps the number under a thousand", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(1024 ** 3)).toBe("1.0 GB");
  });

  it("drops the decimal once the number is wide", () => {
    expect(formatBytes(12 * 1024 ** 2)).toBe("12.0 MB");
    expect(formatBytes(350 * 1024 ** 2)).toBe("350 MB");
  });
});

describe("describeStorageUsage", () => {
  it("shows the usage alone, with no quota next to it", () => {
    // The quota is the browser's estimate of what the origin may use, not free
    // space, and some browsers report a fixed one (Brave hard-codes 2 GiB), so
    // it is never shown.
    expect(describeStorageUsage(500 * 1024 ** 2)).toBe(
      "500 MB used, downloaded models included.",
    );
    expect(describeStorageUsage(3.8 * 1024 ** 3)).toBe(
      "3.8 GB used, downloaded models included.",
    );
  });

  it("reports nothing when there is no usage", () => {
    expect(describeStorageUsage(null)).toBeNull();
  });
});

describe("collectStoredDataStats", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("counts the localStorage keys and the bytes they hold", async () => {
    localStorage.setItem("settings", "abcd");
    localStorage.setItem("accessKey", "ef");

    const stats = await collectStoredDataStats();

    expect(stats.localStorage.keyCount).toBe(2);
    // Twenty-three code units of keys and values, two bytes each.
    expect(stats.localStorage.bytes).toBe(46);
  });

  it("counts the rows of every IndexedDB database", async () => {
    const database = new Dexie("Counted");
    database.version(1).stores({ rows: "++id" });
    await database.open();
    await database.table("rows").bulkAdd([{ a: 1 }, { a: 2 }]);

    const stats = await collectStoredDataStats();

    const counted = stats.databases.find((entry) => entry.name === "Counted");
    expect(counted?.tables).toEqual([{ name: "rows", rowCount: 2 }]);

    await database.delete();
  });

  it("reports no storage estimate when the browser does not answer", async () => {
    vi.stubGlobal("navigator", {
      // oxlint-disable-next-line typescript/no-misused-spread -- stubbing navigator, a plain object is intended
      ...navigator,
      storage: { estimate: () => Promise.reject(new Error("blocked")) },
    });

    const stats = await collectStoredDataStats();

    expect(stats.usageBytes).toBeNull();
  });

  it("still reports the rest when one store cannot be read", async () => {
    localStorage.setItem("settings", "abcd");
    vi.spyOn(Dexie, "getDatabaseNames").mockRejectedValue(new Error("blocked"));

    const stats = await collectStoredDataStats();

    expect(stats.databases).toEqual([]);
    expect(stats.localStorage.keyCount).toBe(1);
  });
});
