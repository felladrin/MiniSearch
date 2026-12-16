import {
  type Agent,
  createServer,
  type IncomingMessage,
  request,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

import debug from "debug";
import { afterEach, beforeEach, expect, vi } from "vite-plus/test";

/** The middleware an endpoint hook mounted on `server.middlewares`. */
export type HookHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
) => Promise<void>;

/** A request carrying only the fields the endpoint hooks read. */
export function createRequest(url: string): IncomingMessage {
  return {
    url,
    headers: { host: "localhost:3000" },
  } as unknown as IncomingMessage;
}

/** A request whose `Host` header cannot be parsed. */
function createRequestWithBadHost(url: string): IncomingMessage {
  return { url, headers: { host: "bad host" } } as unknown as IncomingMessage;
}

/** A response that records `setHeader` and `end` instead of writing. */
export function createResponse() {
  return {
    statusCode: 200,
    setHeader: vi.fn(),
    end: vi.fn(),
  } as unknown as ServerResponse & {
    setHeader: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
  };
}

/**
 * Registers `hook` on a fake server and returns the middleware it mounted.
 * The fake only needs `middlewares.use`, so the hook's real server type is
 * cast away here rather than repeated in every hook test file.
 */
export function getRegisteredHookHandler<S>(
  hook: (server: S) => void,
): HookHandler {
  const use = vi.fn();
  hook({ middlewares: { use } } as unknown as S);
  return use.mock.calls[0][0] as HookHandler;
}

/** A `vi.fn()` of whatever shape the caller's mock has. */
type AnyMock = { mockResolvedValue: (value: unknown) => unknown } & ReturnType<
  typeof vi.fn
>;

/**
 * The address a mocked DNS lookup answers with: `example.com`'s, public, so a
 * test that never touched it is not accidentally aimed at private space.
 */
function stubPublicDns(lookup: AnyMock): void {
  lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
}

/** A token that verifies, so a test reaches the endpoint's own behavior. */
function stubVerifiedToken(
  handleTokenVerification: ReturnType<typeof vi.fn>,
): void {
  vi.mocked(handleTokenVerification).mockResolvedValue({
    shouldContinue: true,
  });
}

/**
 * Registers, from the `describe` body, the reset every case of an endpoint hook
 * test starts from: the mocks cleared, the pinned request empty, DNS answering
 * a public address, the token verifying, and `debug.log` recorded instead of
 * printed, so a case can assert what the endpoint said about the request it
 * was given. The cases are wrapped in the undo afterwards.
 */
export function endpointTestCase(mocks: {
  pinnedRequest: ReturnType<typeof vi.fn>;
  dnsLookup: AnyMock;
  handleTokenVerification: ReturnType<typeof vi.fn>;
}): { lines(): string[] } {
  let lines: string[] = [];
  let restoreLog: () => void = () => {};

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pinnedRequest.mockReset();
    stubPublicDns(mocks.dnsLookup);
    stubVerifiedToken(mocks.handleTokenVerification);

    lines = [];
    const originalLog = debug.log;
    debug.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    restoreLog = () => {
      debug.log = originalLog;
      vi.restoreAllMocks();
    };
  });

  afterEach(() => {
    restoreLog();
  });

  return { lines: () => lines };
}

/**
 * Runs `handler` on `path` and hands back the response and the `next` it was
 * given. Registers whatever the caller passed in, so a module-state cache the
 * handler reads is still shared between calls.
 */
export async function sendThroughHook(
  handler: HookHandler,
  path: string,
): Promise<{
  response: ReturnType<typeof createResponse>;
  next: ReturnType<typeof vi.fn>;
}> {
  const response = createResponse();
  const next = vi.fn();
  await handler(createRequest(path), response, next);
  return { response, next };
}

/**
 * Shaped like the `IncomingMessage` a pinned request resolves with: the fields
 * an endpoint hook reads, plus the async iteration `readCappedStream` drives.
 */
export function fakeIncoming(
  bytes: Uint8Array,
  statusCode: number,
  headers: Record<string, string>,
): IncomingMessage {
  return {
    statusCode,
    headers,
    destroy: vi.fn(),
    async *[Symbol.asyncIterator]() {
      if (bytes.byteLength > 0) yield bytes;
    },
  } as unknown as IncomingMessage;
}

/**
 * Runs `hook` on a real HTTP server on an ephemeral port, with a `next` that
 * answers 404. Only a real connection shows what a mid-upload refusal costs a
 * keep-alive caller, which is what the socket tests check.
 */
export async function startHookServer(
  hook: (server: never) => void,
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const middlewares = {
      use: (handler: (req: unknown, res: unknown, next: () => void) => void) =>
        handler(req, res, () => {
          res.statusCode = 404;
          res.end();
        }),
    };
    hook({ middlewares } as never);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * POSTs `payload` to `path` and resolves with `status=<code>`, or
 * `error=<code>` when the socket itself failed, which is how a dropped
 * keep-alive connection reaches the caller.
 */
export function postThroughSocket(
  port: number,
  path: string,
  agent: Agent,
  payload: string | Buffer,
  headers: Record<string, string> = {},
): Promise<string> {
  return new Promise<string>((resolve) => {
    const req = request(
      { port, method: "POST", path, agent, headers },
      (res) => {
        res.resume();
        res.on("end", () => resolve(`status=${res.statusCode}`));
      },
    );
    req.on("error", (error) =>
      resolve(`error=${(error as NodeJS.ErrnoException).code}`),
    );
    req.end(payload);
  });
}

/**
 * Runs `handler` on a request whose `Host` header cannot be parsed, and checks
 * it answered 400 without verifying a token or handing the request to Vite. A
 * host that fails to parse must never reach the token check or the upstream.
 */
export async function expectBadHostRejected(
  handler: HookHandler,
  url: string,
  handleTokenVerification: (...args: never[]) => unknown,
): Promise<void> {
  const response = createResponse();
  const next = vi.fn();

  await expect(
    handler(createRequestWithBadHost(url), response, next),
  ).resolves.toBeUndefined();

  expect(response.statusCode).toBe(400);
  expect(handleTokenVerification).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
}
