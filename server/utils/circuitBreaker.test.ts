import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { CircuitBreaker } from "./circuitBreaker";

describe("CircuitBreaker", () => {
  describe("getState", () => {
    it("should return CLOSED for unknown key", () => {
      const cb = new CircuitBreaker();
      expect(cb.getState("unknown")).toBe("CLOSED");
    });

    it("should return current state after successful execution", async () => {
      const cb = new CircuitBreaker();
      await cb.execute("test-key", async () => "success");
      expect(cb.getState("test-key")).toBe("CLOSED");
    });
  });

  describe("execute", () => {
    it("should return what the wrapped function returned", async () => {
      const cb = new CircuitBreaker();
      expect(await cb.execute("number-key", async () => 42)).toBe(42);
      expect(await cb.execute("string-key", async () => "hello")).toBe("hello");
    });

    it("should propagate error from function", async () => {
      const cb = new CircuitBreaker({ failureThreshold: 10 });
      await expect(
        cb.execute("error-key", async () => {
          throw new Error("function error");
        }),
      ).rejects.toThrow("function error");
    });

    it("resets failure count on success so spaced failures do not open the circuit", async () => {
      const cb = new CircuitBreaker();
      const fail = () =>
        expect(
          cb.execute("key", async () => {
            throw new Error("transient");
          }),
        ).rejects.toThrow("transient");

      for (let attempt = 0; attempt < 4; attempt++) {
        await fail();
      }
      await cb.execute("key", async () => "success");
      for (let attempt = 0; attempt < 4; attempt++) {
        await fail();
      }

      expect(cb.getState("key")).toBe("CLOSED");
      expect(cb.getOpens("key")).toBe(0);
    });
  });
  describe("allows, recordSuccess and recordFailure", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("drive the circuit through the same states execute does", () => {
      vi.useFakeTimers();
      const resetTimeout = 1000;
      const cb = new CircuitBreaker({
        failureThreshold: 2,
        resetTimeout,
        successThreshold: 1,
      });

      expect(cb.allows("host")).toBe(true);
      // A success under a circuit nothing has failed on has nothing to record.
      cb.recordSuccess("host");
      expect(cb.getState("host")).toBe("CLOSED");

      cb.recordFailure("host");
      cb.recordFailure("host");
      expect(cb.getState("host")).toBe("OPEN");
      expect(cb.allows("host")).toBe(false);
      expect(cb.getOpens("host")).toBe(1);

      // The clock moves without the reset timer firing, so the circuit is still
      // open when asked: the caller that asks after the window is the probe.
      vi.setSystemTime(Date.now() + resetTimeout + 1);
      expect(cb.getState("host")).toBe("OPEN");
      expect(cb.allows("host")).toBe(true);
      expect(cb.getState("host")).toBe("HALF_OPEN");

      cb.recordSuccess("host");
      expect(cb.getState("host")).toBe("CLOSED");
      expect(cb.getOpens("host")).toBe(1);
    });
  });

  describe("getOpens", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("returns zero for a circuit that never opened", () => {
      const cb = new CircuitBreaker();
      expect(cb.getOpens("unknown")).toBe(0);
    });

    it("counts one opening per trip and keeps the count after a reset", async () => {
      // Fake timers, because the refusal below only holds while the reset timer
      // has not fired: on real timers the window is whatever the machine takes
      // to reach the next line, which is not a window at all.
      vi.useFakeTimers();
      const resetTimeout = 1000;
      const cb = new CircuitBreaker({
        failureThreshold: 2,
        resetTimeout,
        successThreshold: 1,
      });

      for (let attempt = 0; attempt < 2; attempt++) {
        await expect(
          cb.execute("upstream", async () => {
            throw new Error("down");
          }),
        ).rejects.toThrow("down");
      }

      expect(cb.getState("upstream")).toBe("OPEN");
      expect(cb.getOpens("upstream")).toBe(1);

      // A call while the circuit is open is refused without reaching the
      // upstream, and counts as no new opening.
      await expect(
        cb.execute("upstream", async () => "never runs"),
      ).rejects.toThrow("Circuit breaker is open");
      expect(cb.getOpens("upstream")).toBe(1);

      await vi.advanceTimersByTimeAsync(resetTimeout + 1);
      await cb.execute("upstream", async () => "back");
      expect(cb.getState("upstream")).toBe("CLOSED");
      // The count is since-restart, so closing the circuit does not clear it.
      expect(cb.getOpens("upstream")).toBe(1);
    });
  });
});
