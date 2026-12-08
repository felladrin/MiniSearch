import Dexie from "dexie";
import { formatBytes } from "./formatBytes";

interface StoredTableStat {
  name: string;
  rowCount: number;
}

interface StoredDatabaseStat {
  name: string;
  tables: StoredTableStat[];
}

interface StoredCacheStat {
  name: string;
  entryCount: number;
}

export interface StoredDataStats {
  /** Bytes the origin reports using, when the browser answers the estimate. */
  usageBytes: number | null;
  localStorage: {
    keyCount: number;
    bytes: number;
  };
  caches: StoredCacheStat[];
  databases: StoredDatabaseStat[];
}

/**
 * The storage line of the App Data drawer, or null when the browser did not
 * report a usage at all.
 *
 * The quota is not shown: it is the browser's estimate of what the origin
 * may use, not free space, and it is not always real (Brave hard-codes
 * 2 GiB to fight fingerprinting, brave/brave-core#6622), so "X of Y"
 * can read as impossible or as free space that does not exist.
 */
export function describeStorageUsage(usageBytes: number | null): string | null {
  if (usageBytes === null) return null;

  return `${formatBytes(usageBytes)} used, downloaded models included.`;
}

/**
 * What the app holds in this browser: the localStorage keys, the Cache Storage
 * entries, and the rows of every IndexedDB database on the origin. Read once
 * when the App Data drawer opens, and never written to.
 *
 * A downloaded AI model is not among them: wllama keeps it in the origin
 * private file system, which no page API lists. Its bytes are in the storage
 * estimate, which is the one number that covers it.
 *
 * A store the browser refuses to read is reported as empty rather than as an
 * error: the drawer is a summary, and one blocked store (a private window, a
 * profile that blocks site data) says nothing about the rest.
 */
export async function collectStoredDataStats(): Promise<StoredDataStats> {
  const [usage, localStorage, caches, databases] = await Promise.all([
    readStorageEstimate(),
    readLocalStorageStats(),
    readCacheStats(),
    readDatabaseStats(),
  ]);

  return { ...usage, localStorage, caches, databases };
}

async function readStorageEstimate(): Promise<
  Pick<StoredDataStats, "usageBytes">
> {
  try {
    const { usage } = await navigator.storage.estimate();
    return { usageBytes: usage ?? null };
  } catch {
    return { usageBytes: null };
  }
}

async function readLocalStorageStats(): Promise<
  StoredDataStats["localStorage"]
> {
  try {
    let codeUnits = 0;

    // Walked by index rather than enumerated: a Storage is only enumerable in
    // the browsers that implement it as one, and every one of them has key().
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === null) continue;
      // A key counts even when its value cannot be read.
      codeUnits += key.length;
      codeUnits += (localStorage.getItem(key) ?? "").length;
    }

    // localStorage holds UTF-16 code units, so two bytes each.
    return { keyCount: localStorage.length, bytes: codeUnits * 2 };
  } catch {
    return { keyCount: 0, bytes: 0 };
  }
}

async function readCacheStats(): Promise<StoredCacheStat[]> {
  try {
    if (!self.caches) return [];

    const names = await self.caches.keys();

    return await Promise.all(
      names.map(async (name) => {
        try {
          const cache = await self.caches.open(name);
          const entries = await cache.keys();
          return { name, entryCount: entries.length };
        } catch {
          return { name, entryCount: 0 };
        }
      }),
    );
  } catch {
    return [];
  }
}

async function readDatabaseStats(): Promise<StoredDatabaseStat[]> {
  let names: string[];

  try {
    names = await Dexie.getDatabaseNames();
  } catch {
    return [];
  }

  return Promise.all(
    names.map(async (name) => {
      // Opened without a version of its own, so it opens at whatever version
      // the database already is and reads its tables as they are.
      const database = new Dexie(name);

      try {
        await database.open();

        const tables = await Promise.all(
          database.tables.map(async (table) => ({
            name: table.name,
            rowCount: await table.count(),
          })),
        );

        return { name, tables };
      } catch {
        return { name, tables: [] };
      } finally {
        try {
          await database.close();
        } catch {
          // A database that will not close holds nothing the summary needs.
        }
      }
    }),
  );
}
