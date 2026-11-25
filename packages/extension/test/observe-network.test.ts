import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NetworkReadParams } from "@local-chrome-mcp/shared";
import { onAttached, onDetached, send } from "../src/debugger.js";
import {
  bodyText,
  handleFrameNavigated,
  handleLoadingFailed,
  handleLoadingFinished,
  handleRequestWillBeSent,
  handleResponseReceived,
  inFlightCount,
  initObserve,
  MAX_NETWORK_ENTRIES,
  networkRead,
  resetObserveForTests,
  whenNetworkIdle,
} from "../src/observe.js";
import { GateError } from "../src/permissions.js";
import { RouterError } from "../src/router.js";

vi.mock("../src/debugger.js", () => ({
  on: vi.fn(() => () => undefined),
  onAttached: vi.fn(() => () => undefined),
  onDetached: vi.fn(() => () => undefined),
  send: vi.fn(),
}));

const TAB = 7;
/** Wall time of the first request, in s since epoch. */
const WALL = 1_700_000_000;

function request(
  requestId: string,
  url: string,
  extra: Partial<{
    method: string;
    type: string;
    timestamp: number;
    hasPostData: boolean;
    redirectStatus: number;
    initiator: unknown;
    loaderId: string;
    frameId: string;
  }> = {},
): void {
  handleRequestWillBeSent(TAB, {
    requestId,
    loaderId: extra.loaderId ?? "L1",
    frameId: extra.frameId,
    request: { url, method: extra.method ?? "GET", hasPostData: extra.hasPostData },
    timestamp: extra.timestamp ?? 10,
    wallTime: WALL,
    type: extra.type ?? "Fetch",
    initiator: extra.initiator ?? { type: "script" },
    ...(extra.redirectStatus === undefined
      ? {}
      : {
          redirectResponse: {
            status: extra.redirectStatus,
            mimeType: "text/html",
            encodedDataLength: 120,
          },
        }),
  });
}

function respond(requestId: string, status = 200, mimeType = "application/json"): void {
  handleResponseReceived(TAB, {
    requestId,
    response: { status, mimeType, encodedDataLength: 100, fromDiskCache: false },
  });
}

function finish(requestId: string, timestamp = 10.25, encodedDataLength = 3120): void {
  handleLoadingFinished(TAB, { requestId, timestamp, encodedDataLength });
}

function params(p: Partial<NetworkReadParams> = {}): NetworkReadParams {
  return {
    tabId: TAB,
    limit: 100,
    clear: false,
    includeBodies: false,
    maxBodyBytes: 10000,
    ...p,
  };
}

/** A promise and the function that resolves it. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetObserveForTests();
  vi.mocked(send).mockReset();
  vi.stubGlobal("chrome", {
    tabs: { get: vi.fn(() => Promise.resolve({ url: "http://a.test/start" })) },
    debugger: { getTargets: vi.fn(() => Promise.resolve([])) },
  });
});

describe("network events", () => {
  it("records a finished request with status, duration, size, and the page URL", async () => {
    request("1", "http://a.test/api/data");
    respond("1");
    finish("1");
    const result = await networkRead(params());
    expect(result.dropped).toBe(0);
    expect(result.requests).toEqual([
      {
        requestId: "1",
        url: "http://a.test/api/data",
        method: "GET",
        resourceType: "Fetch",
        status: 200,
        mimeType: "application/json",
        fromCache: false,
        startTime: WALL * 1000,
        durationMs: 250,
        encodedBytes: 3120,
        pageUrl: "http://a.test/start",
      },
    ]);
  });

  it("OB-7: a redirect closes the entry with the redirect status and opens a new one", async () => {
    request("9", "http://a.test/redirect", { timestamp: 10 });
    request("9", "http://a.test/api/data", { timestamp: 10.1, redirectStatus: 302 });
    respond("9");
    finish("9", 10.3);
    const { requests } = await networkRead(params());
    expect(requests.map((r) => [r.url, r.status, r.durationMs, r.encodedBytes])).toEqual([
      ["http://a.test/redirect", 302, 100, 120],
      ["http://a.test/api/data", 200, 200, 3120],
    ]);
  });

  it("records a failed request with the error text", async () => {
    request("2", "http://127.0.0.1:1/x");
    handleLoadingFailed(TAB, {
      requestId: "2",
      timestamp: 10.004,
      errorText: "net::ERR_CONNECTION_REFUSED",
    });
    const [entry] = (await networkRead(params())).requests;
    expect(entry).toMatchObject({
      failed: true,
      errorText: "net::ERR_CONNECTION_REFUSED",
      durationMs: 4,
    });
    expect(entry?.status).toBeUndefined();
  });

  it("ignores data URLs and requests from extensions, and their later events", async () => {
    request("3", "data:text/plain,hi");
    request("4", "chrome-extension://abc/x.json");
    request("5", "http://a.test/a", {
      initiator: { type: "script", url: "chrome-extension://abc/" },
    });
    request("6", "http://a.test/b", {
      initiator: {
        type: "script",
        stack: {
          callFrames: [{ url: "chrome-extension://abc/cs.js", lineNumber: 0, columnNumber: 0 }],
        },
      },
    });
    for (const id of ["3", "4", "5", "6"]) finish(id);
    request("7", "http://a.test/kept");
    expect((await networkRead(params())).requests.map((r) => r.url)).toEqual([
      "http://a.test/kept",
    ]);
  });

  it("OB-15: drops a request whose initiator stack has only extension frames; a page fetch through an extension wrapper stays (D-134)", async () => {
    const frame = (url: string) => ({ url, lineNumber: 0, columnNumber: 0 });
    const stack = (...urls: string[]) => ({
      type: "script",
      stack: { callFrames: urls.map(frame) },
    });
    request("only-ext", "http://a.test/only-ext", {
      initiator: stack("chrome-extension://abc/inject.js", "chrome-extension://abc/inject.js"),
    });
    request("wrapper", "http://a.test/wrapper", {
      initiator: stack("chrome-extension://abc/inject.js", "http://a.test/app.js"),
    });
    request("called-by-ext", "http://a.test/called-by-ext", {
      initiator: stack("http://a.test/app.js", "chrome-extension://abc/inject.js"),
    });
    // With stack frames, the initiator URL does not decide.
    request("stack-wins", "http://a.test/stack-wins", {
      initiator: { ...stack("http://a.test/app.js"), url: "chrome-extension://abc/" },
    });
    request("parser", "http://a.test/parser", { initiator: { type: "parser" } });
    expect((await networkRead(params())).requests.map((r) => r.requestId)).toEqual([
      "wrapper",
      "called-by-ext",
      "stack-wins",
      "parser",
    ]);
  });

  it("keeps 1000 entries and counts the overflow in dropped; clear resets both", async () => {
    for (let i = 0; i < 1500; i++) request(`r${i}`, `http://a.test/${i}`);
    // r0 to r499 are dropped from the buffer: their events have no effect.
    for (let i = 0; i < 1500; i++) finish(`r${i}`);
    const result = await networkRead(params({ limit: 1000, clear: true }));
    expect(MAX_NETWORK_ENTRIES).toBe(1000);
    expect(result.dropped).toBe(500);
    expect(result.requests).toHaveLength(1000);
    expect(result.requests[0]?.url).toBe("http://a.test/500");
    const after = await networkRead(params());
    expect(after).toMatchObject({ requests: [], dropped: 0 });
  });

  it("clears the buffer of a tab whose session ends", async () => {
    initObserve();
    request("1", "http://a.test/a");
    vi.mocked(onDetached).mock.calls[0]?.[0](TAB, "target_closed");
    expect((await networkRead(params())).requests).toEqual([]);
  });

  it("filters by urlPattern without case, then keeps the last limit entries", async () => {
    for (const path of ["api/a", "img/b", "API/c", "api/d"]) request(path, `http://a.test/${path}`);
    const { requests } = await networkRead(params({ urlPattern: "/api/", limit: 2 }));
    expect(requests.map((r) => r.url)).toEqual(["http://a.test/API/c", "http://a.test/api/d"]);
    await expect(networkRead(params({ urlPattern: "(" }))).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    } satisfies Partial<GateError>);
  });

  it("gives each entry the page URL at the time of the request", async () => {
    await networkRead(params());
    request("1", "http://a.test/one");
    handleFrameNavigated(TAB, { frame: { url: "http://a.test/next" } });
    request("2", "http://a.test/two");
    const { requests } = await networkRead(params());
    expect(requests.map((r) => r.pageUrl)).toEqual(["http://a.test/start", "http://a.test/next"]);
  });
});

describe("bodies", () => {
  it("fetches the request and response bodies of the last hop only", async () => {
    vi.mocked(send).mockImplementation((_tab, method) =>
      Promise.resolve(
        method === "Network.getRequestPostData"
          ? { postData: "q=1" }
          : { body: '{"ok":true}', base64Encoded: false },
      ),
    );
    request("9", "http://a.test/redirect", { method: "POST", hasPostData: true });
    request("9", "http://a.test/api/data", {
      method: "POST",
      hasPostData: true,
      redirectStatus: 307,
    });
    respond("9");
    finish("9");
    const { requests } = await networkRead(params({ includeBodies: true }));
    expect(requests.map((r) => [r.requestBody, r.responseBody])).toEqual([
      ["<body not available>", undefined],
      ["q=1", '{"ok":true}'],
    ]);
    expect(vi.mocked(send).mock.calls).toEqual([
      [TAB, "Network.getRequestPostData", { requestId: "9" }],
      [TAB, "Network.getResponseBody", { requestId: "9" }],
    ]);
  });

  it("asks for no response body for a pending request, a failed request, or an image", async () => {
    request("1", "http://a.test/pending");
    request("2", "http://a.test/failed");
    handleLoadingFailed(TAB, { requestId: "2", timestamp: 11, errorText: "net::ERR_FAILED" });
    request("3", "http://a.test/i.png", { type: "Image" });
    finish("3");
    const { requests } = await networkRead(params({ includeBodies: true }));
    expect(requests.map((r) => r.responseBody)).toEqual([undefined, undefined, undefined]);
    expect(send).not.toHaveBeenCalled();
  });

  it("shows a body that Chrome no longer has as <body not available>", async () => {
    vi.mocked(send).mockRejectedValue(new Error("No resource with given identifier found"));
    request("1", "http://a.test/a");
    finish("1");
    const { requests } = await networkRead(params({ includeBodies: true }));
    expect(requests[0]?.responseBody).toBe("<body not available>");
  });

  it("keeps gate and session errors as errors", async () => {
    request("1", "http://a.test/a");
    finish("1");
    const detached = new RouterError(-32000, "ended", "DEBUGGER_DETACHED");
    vi.mocked(send).mockRejectedValue(detached);
    await expect(networkRead(params({ includeBodies: true }))).rejects.toBe(detached);
  });

  it("does not ask for bodies without includeBodies", async () => {
    request("1", "http://a.test/a", { hasPostData: true });
    finish("1");
    const { requests } = await networkRead(params());
    expect(requests[0]).not.toHaveProperty("responseBody");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("clear (TSD-07 section 3.3, D-105)", () => {
  const fail = (requestId: string): void =>
    handleLoadingFailed(TAB, { requestId, timestamp: 11, errorText: "net::ERR_FAILED" });

  it("keeps a pending request; the next read shows it with its result", async () => {
    request("done", "http://a.test/done");
    finish("done");
    request("bad", "http://a.test/bad");
    fail("bad");
    request("go", "http://a.test/go");
    request("go", "http://a.test/home", { redirectStatus: 302 });
    request("slow", "http://a.test/slow");
    const first = await networkRead(params({ clear: true }));
    expect(first.requests.map((r) => [r.url, r.status])).toEqual([
      ["http://a.test/done", undefined],
      ["http://a.test/bad", undefined],
      ["http://a.test/go", 302],
      ["http://a.test/home", undefined],
      ["http://a.test/slow", undefined],
    ]);
    respond("go");
    finish("go");
    respond("slow", 201);
    finish("slow");
    const second = await networkRead(params({ clear: true }));
    expect(second.requests.map((r) => [r.url, r.status])).toEqual([
      ["http://a.test/home", 200],
      ["http://a.test/slow", 201],
    ]);
    expect((await networkRead(params())).requests).toEqual([]);
  });

  it("removes the ended entries outside the urlPattern and the limit too", async () => {
    for (const id of ["a", "b", "c"]) {
      request(id, `http://a.test/${id}`);
      finish(id);
    }
    await networkRead(params({ clear: true, urlPattern: "/c$", limit: 1 }));
    expect((await networkRead(params())).requests).toEqual([]);
  });

  it("keeps the entries of events that arrive while a body command runs", async () => {
    const body = deferred<{ body: string; base64Encoded: boolean }>();
    vi.mocked(send).mockReturnValue(body.promise);
    request("1", "http://a.test/old");
    finish("1");
    const read = networkRead(params({ clear: true, includeBodies: true }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    request("2", "http://a.test/new");
    finish("2");
    body.resolve({ body: "old", base64Encoded: false });
    expect((await read).requests.map((r) => r.url)).toEqual(["http://a.test/old"]);
    expect((await networkRead(params())).requests.map((r) => r.url)).toEqual(["http://a.test/new"]);
  });

  it("subtracts the dropped value of the read; drops during the body commands stay", async () => {
    for (let i = 0; i < 1001; i++) {
      request(`r${i}`, `http://a.test/${i}`);
      finish(`r${i}`);
    }
    const body = deferred<{ body: string; base64Encoded: boolean }>();
    vi.mocked(send).mockReturnValueOnce(body.promise);
    vi.mocked(send).mockResolvedValue({ body: "", base64Encoded: false });
    const read = networkRead(params({ clear: true, includeBodies: true, limit: 1 }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    request("late", "http://a.test/late");
    body.resolve({ body: "x", base64Encoded: false });
    expect((await read).dropped).toBe(1);
    const after = await networkRead(params());
    expect(after.dropped).toBe(1);
    expect(after.requests.map((r) => r.url)).toEqual(["http://a.test/late"]);
  });

  it("keeps all entries when a body command gives a session error", async () => {
    request("1", "http://a.test/a");
    finish("1");
    const detached = new RouterError(-32000, "ended", "DEBUGGER_DETACHED");
    vi.mocked(send).mockRejectedValue(detached);
    await expect(networkRead(params({ clear: true, includeBodies: true }))).rejects.toBe(detached);
    expect((await networkRead(params())).requests.map((r) => r.url)).toEqual(["http://a.test/a"]);
  });
});

describe("iframe document requests (D-108)", () => {
  const MAIN = "MAIN";
  const mainFrame = (): void =>
    handleFrameNavigated(TAB, { frame: { id: MAIN, url: "http://a.test/start", loaderId: "L1" } });
  const doc = (requestId: string, frameId: string, loaderId = requestId): void =>
    request(requestId, `http://a.test/${requestId}.html`, { type: "Document", frameId, loaderId });
  const stubTargets = (): void => {
    vi.stubGlobal("chrome", {
      tabs: { get: vi.fn(() => Promise.resolve({ url: "http://a.test/start" })) },
      debugger: {
        getTargets: vi.fn(() =>
          Promise.resolve([
            { tabId: 99, type: "page", id: "OTHER" },
            { tabId: TAB, type: "page", id: MAIN },
          ]),
        ),
      },
    });
  };

  it("an iframe document request counts until its response; the other iframe requests count until they end", () => {
    mainFrame();
    doc("frame", "F2");
    expect(inFlightCount(TAB)).toBe(1);
    respond("frame", 200, "text/html");
    expect(inFlightCount(TAB)).toBe(0);
    request("img", "http://a.test/i.png", { type: "Image", frameId: "F2" });
    respond("img", 200, "image/png");
    expect(inFlightCount(TAB)).toBe(1);
    doc("next", MAIN, "L1");
    respond("next", 200, "text/html");
    expect(inFlightCount(TAB)).toBe(2);
  });

  for (const [name, finishes] of [
    ["a same-site iframe added after the load holds networkidle until its response", true],
    ["a cross-site iframe (a response, no loadingFinished) lets networkidle end", false],
  ] as const) {
    it(name, () => {
      vi.useFakeTimers();
      try {
        mainFrame();
        const onIdle = vi.fn();
        const stop = whenNetworkIdle(TAB, 500, onIdle);
        vi.advanceTimersByTime(400);
        doc("frame", "F2");
        vi.advanceTimersByTime(1000);
        expect(onIdle).not.toHaveBeenCalled();
        respond("frame", 200, "text/html");
        vi.advanceTimersByTime(499);
        expect(onIdle).not.toHaveBeenCalled();
        if (finishes) finish("frame");
        vi.advanceTimersByTime(1);
        expect(onIdle).toHaveBeenCalledTimes(1);
        stop();
      } finally {
        vi.useRealTimers();
      }
    });
  }

  it("counts the request while the main frame is unknown, and learns it from the debugger target at the end of the attach", async () => {
    stubTargets();
    initObserve();
    doc("frame", "F2");
    respond("frame", 200, "text/html");
    expect(inFlightCount(TAB)).toBe(1);
    const onIdle = vi.fn();
    const stop = whenNetworkIdle(TAB, 0, onIdle);
    vi.mocked(onAttached).mock.calls.at(-1)?.[0](TAB);
    await vi.waitFor(() => expect(onIdle).toHaveBeenCalledTimes(1));
    expect(inFlightCount(TAB)).toBe(0);
    stop();
  });

  it("a re-adopted session (no attach) looks up the main frame at the first read", async () => {
    stubTargets();
    doc("frame", "F2");
    respond("frame", 200, "text/html");
    expect(inFlightCount(TAB)).toBe(1);
    const first = await networkRead(params({ clear: true }));
    expect(chrome.debugger.getTargets).toHaveBeenCalledTimes(1);
    expect(first.requests.map((r) => r.requestId)).toEqual(["frame"]);
    expect(inFlightCount(TAB)).toBe(0);
    expect((await networkRead(params())).requests).toEqual([]);
    expect(chrome.debugger.getTargets).toHaveBeenCalledTimes(1);
  });

  it("the entry ends at its response: the read shows the status, clear removes it", async () => {
    mainFrame();
    doc("frame", "F2");
    const pending = await networkRead(params({ clear: true }));
    expect(pending.requests.map((r) => r.status)).toEqual([undefined]);
    respond("frame", 200, "text/html");
    const ended = await networkRead(params({ clear: true }));
    expect(ended.requests.map((r) => [r.status, r.durationMs, r.encodedBytes])).toEqual([
      [200, undefined, undefined],
    ]);
    // A loadingFinished after the clear does not bring the entry back.
    finish("frame");
    expect((await networkRead(params())).requests).toEqual([]);
  });

  it("a later loadingFinished fills the duration and size; a main-frame document still waits for it", async () => {
    mainFrame();
    doc("frame", "F2");
    respond("frame", 200, "text/html");
    finish("frame", 10.5, 900);
    doc("next", MAIN, "L1");
    respond("next", 200, "text/html");
    const first = await networkRead(params({ clear: true }));
    expect(
      first.requests.map((r) => [r.requestId, r.status, r.durationMs, r.encodedBytes]),
    ).toEqual([
      ["frame", 200, 500, 900],
      ["next", 200, undefined, undefined],
    ]);
    expect((await networkRead(params())).requests.map((r) => r.requestId)).toEqual(["next"]);
  });
});

describe("body commands run one after the other", () => {
  it("sends the next body command only after the one before it answered", async () => {
    const first = deferred<{ body: string; base64Encoded: boolean }>();
    vi.mocked(send).mockReturnValueOnce(first.promise);
    vi.mocked(send).mockResolvedValue({ body: "b", base64Encoded: false });
    request("1", "http://a.test/a");
    finish("1");
    request("2", "http://a.test/b");
    finish("2");
    const read = networkRead(params({ includeBodies: true }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(send).toHaveBeenCalledTimes(1);
    first.resolve({ body: "a", base64Encoded: false });
    expect((await read).requests.map((r) => r.responseBody)).toEqual(["a", "b"]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("stops at the first gate or session error and sends no more commands", async () => {
    for (const id of ["1", "2", "3"]) {
      request(id, `http://a.test/${id}`, { hasPostData: true, method: "POST" });
      finish(id);
    }
    const detached = new RouterError(-32000, "ended", "DEBUGGER_DETACHED");
    vi.mocked(send).mockResolvedValueOnce({ postData: "q=1" });
    vi.mocked(send).mockRejectedValueOnce(detached);
    vi.mocked(send).mockResolvedValue({ body: "x", base64Encoded: false });
    await expect(networkRead(params({ includeBodies: true }))).rejects.toBe(detached);
    expect(vi.mocked(send).mock.calls.map((c) => c[1])).toEqual([
      "Network.getRequestPostData",
      "Network.getResponseBody",
    ]);
    const gate = new GateError("DEBUGGER_DETACHED", "declined");
    vi.mocked(send).mockReset();
    vi.mocked(send).mockRejectedValueOnce(gate);
    await expect(networkRead(params({ includeBodies: true }))).rejects.toBe(gate);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("bodyText", () => {
  it("keeps a body within maxBodyBytes", () => {
    expect(bodyText("héllo", false, 6)).toBe("héllo");
  });

  it("cuts in UTF-8 bytes without splitting a character, then adds the marker", () => {
    // "é" is 2 bytes and "€" is 3 bytes: 1 + 2 + 3 + 1 = 7 bytes.
    expect(bodyText("aé€b", false, 4)).toBe(
      "aé\n[truncated: 4 more bytes; use a larger maxBodyBytes]",
    );
    expect(bodyText("aé€b", false, 6)).toBe(
      "aé€\n[truncated: 1 more bytes; use a larger maxBodyBytes]",
    );
    expect(bodyText("€", false, 1)).toBe("\n[truncated: 3 more bytes; use a larger maxBodyBytes]");
  });

  it("D-098: maxBodyBytes 0 gives only the marker with the full size", () => {
    expect(bodyText("aé€b", false, 0)).toBe("<body omitted, 7 bytes>");
  });

  it("gives the decoded size of a base64 body", () => {
    expect(bodyText(btoa("abcd"), true, 10000)).toBe("<binary, 4 bytes>");
    expect(bodyText(btoa("abcde"), true, 0)).toBe("<binary, 5 bytes>");
    expect(bodyText(btoa("abc"), true, 1)).toBe("<binary, 3 bytes>");
  });
});

describe("in-flight count (TSD-07 section 3.4)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const fail = (requestId: string): void =>
    handleLoadingFailed(TAB, { requestId, timestamp: 11, errorText: "net::ERR_FAILED" });

  it("adds on requestWillBeSent and removes on loadingFinished or loadingFailed", () => {
    request("1", "http://a.test/a");
    request("2", "http://a.test/b");
    expect(inFlightCount(TAB)).toBe(2);
    finish("1");
    expect(inFlightCount(TAB)).toBe(1);
    fail("2");
    expect(inFlightCount(TAB)).toBe(0);
    finish("unknown");
    expect(inFlightCount(TAB)).toBe(0);
  });

  it("does not add a redirect hop, and the end of the last hop removes the request", () => {
    request("1", "http://a.test/go");
    request("1", "http://a.test/home", { redirectStatus: 302 });
    expect(inFlightCount(TAB)).toBe(1);
    finish("1");
    expect(inFlightCount(TAB)).toBe(0);
  });

  it("excludes WebSocket and EventSource, and counts the requests that the buffer ignores", async () => {
    request("ws", "ws://a.test/socket", { type: "WebSocket" });
    request("es", "http://a.test/events", { type: "EventSource" });
    expect(inFlightCount(TAB)).toBe(0);
    request("data", "data:image/png;base64,AA==", { type: "Image" });
    request("ext", "http://a.test/x", { initiator: { url: "chrome-extension://abc/c.js" } });
    expect(inFlightCount(TAB)).toBe(2);
    expect((await networkRead(params())).requests.map((r) => r.requestId)).toEqual(["ws", "es"]);
    finish("data");
    finish("ext");
    expect(inFlightCount(TAB)).toBe(0);
  });

  it("does not use the buffer: a clear and a dropped entry keep the count", async () => {
    for (let i = 0; i < 1001; i++) request(`r${i}`, `http://a.test/${i}`);
    await networkRead(params({ clear: true }));
    expect(inFlightCount(TAB)).toBe(1001);
    finish("r0");
    expect(inFlightCount(TAB)).toBe(1000);
  });

  it("a main-frame navigation removes the requests of other loaders; a frame navigation does not", () => {
    request("old", "http://a.test/poll", { loaderId: "L1" });
    request("doc", "http://a.test/next", { loaderId: "L2", type: "Document" });
    handleFrameNavigated(TAB, { frame: { parentId: "F", url: "http://a.test/f", loaderId: "L9" } });
    expect(inFlightCount(TAB)).toBe(2);
    handleFrameNavigated(TAB, { frame: { url: "http://a.test/next", loaderId: "L2" } });
    expect(inFlightCount(TAB)).toBe(1);
    finish("doc");
    expect(inFlightCount(TAB)).toBe(0);
  });

  it("the end of the session resets the count", () => {
    initObserve();
    request("1", "http://a.test/a");
    vi.mocked(onDetached).mock.calls[0]?.[0](TAB, "target_closed");
    expect(inFlightCount(TAB)).toBe(0);
  });

  it("whenNetworkIdle calls back after quietMs with zero in flight; a new request restarts it", async () => {
    vi.useFakeTimers();
    request("1", "http://a.test/a");
    const onIdle = vi.fn();
    const stop = whenNetworkIdle(TAB, 500, onIdle);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onIdle).not.toHaveBeenCalled();
    finish("1");
    await vi.advanceTimersByTimeAsync(400);
    request("2", "http://a.test/b");
    finish("2");
    await vi.advanceTimersByTimeAsync(499);
    expect(onIdle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
    stop();
  });

  it("whenNetworkIdle starts at once with zero in flight, and the stop function cancels it", async () => {
    vi.useFakeTimers();
    const onIdle = vi.fn();
    whenNetworkIdle(TAB, 500, onIdle);
    await vi.advanceTimersByTimeAsync(500);
    expect(onIdle).toHaveBeenCalledTimes(1);
    const cancelled = vi.fn();
    const stop = whenNetworkIdle(TAB, 500, cancelled);
    stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(cancelled).not.toHaveBeenCalled();
  });
});
