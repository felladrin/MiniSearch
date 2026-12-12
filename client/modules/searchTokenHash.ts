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
