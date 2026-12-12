/// <reference lib="webworker" />
import { ARGON2_PARAMETERS } from "@shared/argon2Parameters";
import { argon2id, argon2Verify } from "hash-wasm";

import type { Argon2Request, Argon2Response } from "./argon2WorkerProtocol";

/**
 * Exported as a plain function so the handler can be tested directly under
 * jsdom, with no bundler and no live worker.
 */
export async function handleArgon2Request(
  data: Argon2Request,
): Promise<Argon2Response> {
  try {
    if (data.type === "verify") {
      return {
        type: "verify",
        isValid: await argon2Verify({
          password: data.password,
          hash: data.hash,
        }),
      };
    }

    return {
      type: "hash",
      hash: await argon2id({
        password: data.password,
        salt: crypto.getRandomValues(new Uint8Array(16)),
        ...ARGON2_PARAMETERS,
        outputType: "encoded",
      }),
    };
  } catch (error) {
    return {
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

self.onmessage = async ({ data }: MessageEvent<Argon2Request>) => {
  self.postMessage(await handleArgon2Request(data));
};
