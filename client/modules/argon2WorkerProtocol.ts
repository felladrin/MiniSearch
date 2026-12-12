/**
 * Messages exchanged with `argon2Worker`, shared by both sides.
 *
 * Each call gets its own worker, terminated as soon as the answer comes back,
 * so there is no need for the worker to tell requests apart.
 */

export type Argon2Request =
  | { type: "hash"; password: string }
  | { type: "verify"; password: string; hash: string };

export type Argon2Response =
  | { type: "hash"; hash: string }
  | { type: "verify"; isValid: boolean }
  | { type: "error"; message: string };
