import { hashWithArgon2id, verifyArgon2 } from "./argon2";
import { getConfig } from "./config";
import { addLogEntry } from "./logEntries";
import { getLastSearchTokenHash, updateLastSearchTokenHash } from "./pubSub";

export async function getSearchTokenHash() {
  const { searchToken: password } = await getConfig();
  const lastSearchTokenHash = getLastSearchTokenHash();

  try {
    const lastSearchTokenHashIsValid = await verifyArgon2(
      password,
      lastSearchTokenHash,
    );

    if (lastSearchTokenHashIsValid) {
      addLogEntry("Using cached search token hash");
      return lastSearchTokenHash;
    }
  } catch {
    // An unverifiable cached hash is replaced by a fresh one below.
  }

  const newSearchTokenHash = await hashWithArgon2id(password);

  updateLastSearchTokenHash(newSearchTokenHash);

  addLogEntry("New search token hash generated");

  return newSearchTokenHash;
}

/**
 * The hash is stable for the server's lifetime, so a page of results that
 * needs one URL per result hashes once and every caller reuses the promise. A
 * rejection clears the memo, so the next caller retries instead of inheriting
 * a permanently dead promise.
 */
let searchTokenHashPromise: Promise<string> | null = null;

export function getSearchTokenHashOnce(): Promise<string> {
  searchTokenHashPromise ??= getSearchTokenHash().catch((error) => {
    searchTokenHashPromise = null;
    throw error;
  });
  return searchTokenHashPromise;
}
