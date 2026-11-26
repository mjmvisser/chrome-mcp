import { expect, test } from "@playwright/test";
import {
  activeClient,
  continues,
  hasPending,
  parseSoakArgs,
  resultCode,
  stopTimes,
  summarize,
  thrownCode,
  verdict,
  type CallRecord,
} from "./soak-stats.js";

// B-092: the pure parts of `npm run soak`. No browser.
test("parseSoakArgs has the B-092 defaults and reads the options", () => {
  expect(parseSoakArgs([])).toEqual({
    real: false,
    minutes: 60,
    switchMinutes: 10,
    stopMinutes: 5,
  });
  expect(
    parseSoakArgs([
      "--real",
      "--minutes",
      "4",
      "--switch-minutes",
      "1",
      "--stop-minutes",
      "2",
      "--log",
      "x.log",
    ]),
  ).toEqual({ real: true, minutes: 4, switchMinutes: 1, stopMinutes: 2, log: "x.log" });
  expect(() => parseSoakArgs(["--minutes", "0"])).toThrow(/greater than 0/);
  expect(() => parseSoakArgs(["--minutes"])).toThrow(/greater than 0/);
  expect(() => parseSoakArgs(["--log"])).toThrow(/needs a file/);
  expect(() => parseSoakArgs(["--port=1"])).toThrow(/Unknown argument "--port=1"/);
});

test("the clients alternate at each switch; stops start at half a period (D-135)", () => {
  const min = 60_000;
  expect([0, 9.9, 10, 19.9, 20].map((m) => activeClient(m * min, 10 * min))).toEqual([
    0, 0, 1, 1, 0,
  ]);
  expect(stopTimes(60 * min, 5 * min).map((t) => t / min)).toEqual([
    2.5, 7.5, 12.5, 17.5, 22.5, 27.5, 32.5, 37.5, 42.5, 47.5, 52.5, 57.5,
  ]);
  expect(stopTimes(4 * min, 2 * min).map((t) => t / min)).toEqual([1, 3]);
});

test("resultCode and thrownCode give the error code", () => {
  expect(resultCode("NOT_CONNECTED: no extension\nhint")).toBe("NOT_CONNECTED");
  expect(resultCode("something else")).toBe("UNKNOWN");
  expect(thrownCode(Object.assign(new Error("t"), { code: "REQUEST_TIMEOUT" }))).toBe(
    "CLIENT_TIMEOUT",
  );
  expect(thrownCode(new Error("closed"))).toBe("CLIENT_ERROR");
});

function call(
  startS: number,
  ok: boolean,
  code?: string,
  client: "A" | "B" = "A",
  durationMs = 5,
): CallRecord {
  return {
    startMs: startS * 1000,
    durationMs,
    client,
    tool: "tabs_context_mcp",
    ok,
    code,
    takeover: false,
  };
}

test("an expected code recovers with a success of either client within 60 s after its end (D-137)", () => {
  const records = [
    call(0, false, "NOT_CONNECTED"),
    call(10, false, "TIMEOUT"),
    call(60, true, undefined, "B"),
  ];
  expect(verdict(records, 0, Infinity)).toBe("recovered");
  expect(verdict(records, 1, Infinity)).toBe("recovered");

  const late = [call(0, false, "NOT_CONNECTED"), call(61, true)];
  expect(verdict(late, 0, Infinity)).toBe("unrecovered");
  expect(verdict(late.slice(0, 1), 0, 59_000)).toBe("pending");
  expect(hasPending(late.slice(0, 1), 59_000)).toBe(true);
  expect(hasPending(late.slice(0, 1), 61_000)).toBe(false);
  expect(verdict([call(0, false, "CLIENT_TIMEOUT"), call(30, true)], 0, Infinity)).toBe(
    "recovered",
  );

  // A 60 s client timeout ends at 60 s. The soak skips the tick at 60 s, so the next call starts
  // at 70 s, 10 s after the end of the failed call.
  const timeout = call(0, false, "CLIENT_TIMEOUT", "A", 60_000);
  expect(verdict([timeout, call(70, true, undefined, "B")], 0, Infinity)).toBe("recovered");
  expect(verdict([timeout], 0, 119_000)).toBe("pending");
  expect(verdict([timeout, call(121, true)], 0, Infinity)).toBe("unrecovered");
});

test("after the planned end, the calls continue while a failure is pending, for 60 s at most (D-137)", () => {
  const total = 120_000;
  expect(continues([], 110_000, total)).toBe(true);
  expect(continues([call(100, true)], 120_000, total)).toBe(false);
  const pending = [call(110, false, "NOT_CONNECTED")];
  expect(continues(pending, 120_000, total)).toBe(true);
  expect(continues([...pending, call(120, true)], 130_000, total)).toBe(false);
  // Each tail call fails with an expected code, so a failure is always pending.
  const failing = [110, 120, 130, 140, 150, 160, 170].map((s) => call(s, false, "TIMEOUT"));
  expect(hasPending(failing, 180_000)).toBe(true);
  expect(continues(failing, 170_000, total)).toBe(true);
  expect(continues(failing, 180_000, total)).toBe(false);
});

test("any other code is unrecovered at once (D-135)", () => {
  for (const code of ["INTERNAL", "PORT_IN_USE", "TAB_NOT_FOUND", "CLIENT_ERROR", "UNKNOWN"]) {
    expect(verdict([call(0, false, code), call(10, true)], 0, 0)).toBe("unrecovered");
  }
});

test("summarize passes only with no unrecovered failure, no socket violation, and clean stdout", () => {
  const good = [call(0, true), call(10, false, "NOT_CONNECTED"), call(20, true, undefined, "B")];
  const pass = summarize(good, 0, [], undefined);
  expect(pass.pass).toBe(true);
  expect(pass.text).toMatch(/^A\s+2\s+1\s+1\s+1\s+0$/m);
  expect(pass.text).toMatch(/^B\s+1\s+1\s+0\s+0\s+0$/m);
  expect(pass.text).toContain("failures by code: NOT_CONNECTED 1");
  expect(pass.text).toContain("outages: 1, longest 10.0 s");
  expect(pass.text).toContain("RESULT: PASS");

  expect(
    summarize([call(0, true), call(10, false, "NOT_CONNECTED")], 0, [], undefined),
  ).toMatchObject({
    unrecovered: 1,
    pass: false,
  });
  expect(
    summarize(good, 0, ["peer address 1.2.3.4:443 is not loopback: tcp ..."], undefined).pass,
  ).toBe(false);
  expect(summarize(good, 0, [], "MS-3: not JSON").pass).toBe(false);
  expect(summarize([], 0, [], undefined).pass).toBe(false);
});
