import { handleArgon2Request } from "./argon2Worker";
import type { Argon2Request, Argon2Response } from "./argon2WorkerProtocol";

/**
 * A `Worker` stand-in for the tests, which run under jsdom with no workers. It
 * answers with the real worker's handler, so the hashes are real argon2.
 */
export function createFakeArgon2Worker() {
  const worker = {
    onmessage: null as ((event: MessageEvent<Argon2Response>) => void) | null,
    onerror: null as (() => void) | null,
    terminated: false,
    terminate() {
      worker.terminated = true;
    },
    postMessage(request: Argon2Request) {
      void handleArgon2Request(request).then((data) =>
        worker.onmessage?.({ data } as MessageEvent<Argon2Response>),
      );
    },
  };
  return worker;
}
