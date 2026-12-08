import { notifications } from "@mantine/notifications";
import { ARGON2_PARAMETERS } from "@shared/argon2Parameters";
import { argon2id } from "hash-wasm";

import { addLogEntry } from "./logEntries";
import * as safeStorage from "./safeStorage";

const ACCESS_KEY_STORAGE_KEY = "accessKeyHash";

interface StoredAccessKey {
  hash: string;
  timestamp: number;
}

async function hashAccessKey(accessKey: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  return argon2id({
    password: accessKey,
    salt,
    ...ARGON2_PARAMETERS,
    outputType: "encoded",
  });
}

/**
 * Validates the key against the server; on success the hash is stored locally
 * so later loads can go through `verifyStoredAccessKey`.
 */
export type AccessKeyResult =
  | "valid"
  | "invalid"
  | "rateLimited"
  | "unreachable";

export async function validateAccessKey(
  accessKey: string,
): Promise<AccessKeyResult> {
  try {
    const hash = await hashAccessKey(accessKey);
    const response = await fetch("/api/validate-access-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessKeyHash: hash }),
    });

    // A 429 is "try again in a moment", not "wrong key": keep the two apart so
    // the caller can show a refusal message instead of a wrong-key error.
    if (response.status === 429) {
      addLogEntry("Access key validation rate-limited");
      notifications.show({
        title: "Too many attempts",
        message: "Please wait a few seconds and try again",
        color: "yellow",
        position: "top-right",
      });
      return "rateLimited";
    }

    const data = await response.json();

    if (data.valid) {
      const storedData: StoredAccessKey = {
        hash,
        timestamp: Date.now(),
      };
      safeStorage.setItem(ACCESS_KEY_STORAGE_KEY, JSON.stringify(storedData));
      addLogEntry("Access key hash stored");
      return "valid";
    }

    return "invalid";
  } catch (error) {
    // The server never judged the key (no connection, or a reply that is not
    // the expected JSON), so access stays closed without calling it wrong.
    addLogEntry(`Error validating access key: ${error}`);
    notifications.show({
      title: "Error validating access key",
      message: "Please contact the administrator",
      color: "red",
      position: "top-right",
    });
    return "unreachable";
  }
}

/**
 * Re-validates the stored hash, still usable for `timeoutHours` since it was
 * first validated; 0 means every load asks for the key again.
 */
export async function verifyStoredAccessKey(
  timeoutHours: number,
): Promise<boolean> {
  if (timeoutHours === 0) return false;

  const storedData = safeStorage.getItem(ACCESS_KEY_STORAGE_KEY);
  if (!storedData) return false;

  let hash: string;
  let timestamp: number;
  try {
    ({ hash, timestamp } = JSON.parse(storedData) as StoredAccessKey);
  } catch (error) {
    addLogEntry(`Error reading stored access key: ${error}`);
    safeStorage.removeItem(ACCESS_KEY_STORAGE_KEY);
    return false;
  }

  const expirationTime = timeoutHours * 60 * 60 * 1000;
  if (Date.now() - timestamp > expirationTime) {
    safeStorage.removeItem(ACCESS_KEY_STORAGE_KEY);
    addLogEntry("Stored access key expired");
    return false;
  }

  // Only the server saying the key is invalid may delete the hash. Anything
  // else leaves the server's verdict unknown: an unreachable server, a rate
  // limit, a proxy's error page. The user would have to retype a key that is
  // still good, while keeping the hash costs nothing, because access still
  // needs a fresh `valid: true` on every load.
  try {
    const response = await fetch("/api/validate-access-key", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessKeyHash: hash }),
    });

    if (!response.ok) {
      addLogEntry(
        `Stored access key could not be verified (status ${response.status})`,
      );
      return false;
    }

    const data = await response.json();
    if (data.valid === true) {
      addLogEntry("Using stored access key");
      return true;
    }

    if (data.valid === false) {
      safeStorage.removeItem(ACCESS_KEY_STORAGE_KEY);
      addLogEntry("Stored access key is no longer valid");
      return false;
    }

    addLogEntry("Stored access key could not be verified (unexpected reply)");
    return false;
  } catch (error) {
    addLogEntry(`Error verifying stored access key: ${error}`);
    return false;
  }
}
