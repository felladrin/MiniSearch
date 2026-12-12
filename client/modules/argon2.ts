import type { Argon2Request, Argon2Response } from "./argon2WorkerProtocol";

let workerFactory = () =>
  new Worker(new URL("./argon2Worker.ts", import.meta.url), {
    type: "module",
  });

/** Lets the tests supply a fake worker; the real one needs a bundler. */
export function setArgon2WorkerFactory(factory: () => Worker) {
  workerFactory = factory;
}

/**
 * Runs one argon2 call in its own worker, terminated right after.
 *
 * hash-wasm's WebAssembly memory must stay off the page's main thread: while
 * it is alive there, Safari on iOS cannot reserve the 4 GiB shared memory the
 * wllama worker asks for, and the in-browser model fails to load with
 * "RangeError: Out of memory". A terminated worker gives its memory back.
 */
async function runInWorker(request: Argon2Request): Promise<Argon2Response> {
  const worker = workerFactory();
  const response = await new Promise<Argon2Response>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Argon2Response>) =>
      resolve(data);
    worker.onerror = () =>
      reject(new Error("The argon2 worker failed to start"));
    worker.postMessage(request);
  }).finally(() => worker.terminate());

  if (response.type === "error") throw new Error(response.message);
  return response;
}

/** Hashes the password with argon2id and a random salt, in the encoded format. */
export async function hashWithArgon2id(password: string): Promise<string> {
  const response = await runInWorker({ type: "hash", password });
  if (response.type !== "hash") {
    throw new Error(`Unexpected argon2 worker reply: ${response.type}`);
  }
  return response.hash;
}

/** Whether the encoded argon2 hash was made from the password. Throws on a malformed hash. */
export async function verifyArgon2(
  password: string,
  hash: string,
): Promise<boolean> {
  const response = await runInWorker({ type: "verify", password, hash });
  if (response.type !== "verify") {
    throw new Error(`Unexpected argon2 worker reply: ${response.type}`);
  }
  return response.isValid;
}
