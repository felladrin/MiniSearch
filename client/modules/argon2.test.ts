import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  hashWithArgon2id,
  setArgon2WorkerFactory,
  verifyArgon2,
} from "./argon2";
import { createFakeArgon2Worker } from "./fakeArgon2Worker";

let workers: ReturnType<typeof createFakeArgon2Worker>[];

beforeEach(() => {
  workers = [];
  setArgon2WorkerFactory(() => {
    const worker = createFakeArgon2Worker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
});

describe("argon2 in a worker", () => {
  it("should verify a hash against the password it was made from, and only that one", async () => {
    const hash = await hashWithArgon2id("password");

    await expect(verifyArgon2("password", hash)).resolves.toBe(true);
    await expect(verifyArgon2("another", hash)).resolves.toBe(false);
  });

  it("should terminate each worker once it answers, so its memory is released", async () => {
    await hashWithArgon2id("password");

    expect(workers).toHaveLength(1);
    expect(workers[0].terminated).toBe(true);
  });

  it("should reject a malformed hash instead of calling it invalid", async () => {
    await expect(verifyArgon2("password", "not a hash")).rejects.toThrow();
  });

  it("should reject when the worker cannot start", async () => {
    setArgon2WorkerFactory(() => {
      const worker = createFakeArgon2Worker();
      worker.postMessage = () => worker.onerror?.();
      return worker as unknown as Worker;
    });

    await expect(hashWithArgon2id("password")).rejects.toThrow(
      "The argon2 worker failed to start",
    );
  });
});
