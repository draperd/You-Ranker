import { createOfflineHost } from "../host";
import {
  createKnobController,
  parseFailureRule,
  readOfflineKnobs,
} from "../knobs";
import type { OfflineKnobs } from "../types";

describe("readOfflineKnobs", () => {
  it("defaults to no latency and no failures", () => {
    expect(readOfflineKnobs("")).toEqual({
      latencyMs: 0,
      failures: [],
      invokeFailures: [],
    });
    expect(readOfflineKnobs("?other=1", { latencyMs: 200 })).toEqual({
      latencyMs: 200,
      failures: [],
      invokeFailures: [],
    });
  });

  it("reads offlineLatency over the default", () => {
    expect(readOfflineKnobs("?offlineLatency=300", { latencyMs: 50 })).toEqual({
      latencyMs: 300,
      failures: [],
      invokeFailures: [],
    });
    expect(readOfflineKnobs("?offlineLatency=abc", { latencyMs: 50 })).toEqual({
      latencyMs: 50,
      failures: [],
      invokeFailures: [],
    });
  });

  it("reads repeated offlineFail rules", () => {
    const search = new URLSearchParams([
      ["offlineFail", "/sprint"],
      ["offlineFail", "503:GET /rest/agile/1.0/board/:boardId/sprint"],
      ["offlineFail", "post /rest/api/3/issue"],
      ["offlineFail", "429:/label"],
      ["offlineFail", ""],
    ]).toString();
    expect(readOfflineKnobs(`?${search}`).failures).toEqual([
      { status: 500, path: "/sprint" },
      {
        status: 503,
        method: "GET",
        path: "/rest/agile/1.0/board/:boardId/sprint",
      },
      { status: 500, method: "POST", path: "/rest/api/3/issue" },
      { status: 429, path: "/label" },
    ]);
  });

  it("keeps the default failures", () => {
    const failures = [{ status: 500, path: "/a" }];
    expect(readOfflineKnobs("?offlineFail=/b", { failures }).failures).toEqual([
      { status: 500, path: "/a" },
      { status: 500, path: "/b" },
    ]);
  });

  it("ignores a malformed rule", () => {
    expect(parseFailureRule("   ")).toBeUndefined();
  });

  it("reads repeated offlineFailInvoke keys after the defaults", () => {
    expect(
      readOfflineKnobs(
        "?offlineFailInvoke=saveData&offlineFailInvoke=loadData&offlineFailInvoke=%20",
        { invokeFailures: ["first"] }
      ).invokeFailures
    ).toEqual(["first", "saveData", "loadData"]);
  });
});

describe("createKnobController", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts from the initial knobs", () => {
    expect(createKnobController().get()).toEqual({
      latencyMs: 0,
      failures: [],
      invokeFailures: [],
    });
    expect(
      createKnobController({ latencyMs: 5, invokeFailures: ["a"] }).get()
    ).toEqual({ latencyMs: 5, failures: [], invokeFailures: ["a"] });
  });

  it("setFailures replaces the REST rules with the parsed ones", () => {
    const knobs = createKnobController({
      failures: [{ status: 500, path: "/old" }],
    });
    const before = knobs.get();
    expect(knobs.setFailures(["503:GET /x", "/y"])).toEqual([
      { status: 503, method: "GET", path: "/x" },
      { status: 500, path: "/y" },
    ]);
    expect(knobs.get().failures).toEqual([
      { status: 503, method: "GET", path: "/x" },
      { status: 500, path: "/y" },
    ]);
    // An earlier snapshot isn't changed under its caller.
    expect(before.failures).toEqual([{ status: 500, path: "/old" }]);
  });

  it("drops a malformed rule with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const knobs = createKnobController();
    expect(knobs.setFailures(["  ", "/ok"])).toEqual([
      { status: 500, path: "/ok" },
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("[forge-offline] Ignoring malformed failure rule")
    );
  });

  it("setInvokeFailures replaces the keys", () => {
    const knobs = createKnobController({ invokeFailures: ["a"] });
    knobs.setInvokeFailures(["b", "c"]);
    expect(knobs.get().invokeFailures).toEqual(["b", "c"]);
  });

  it("clearFailures clears both lists and keeps the latency", () => {
    const knobs = createKnobController({
      latencyMs: 100,
      failures: [{ status: 500, path: "/a" }],
      invokeFailures: ["saveData"],
    });
    knobs.clearFailures();
    expect(knobs.get()).toEqual({
      latencyMs: 100,
      failures: [],
      invokeFailures: [],
    });
  });
});

describe("knobs on the host", () => {
  const fetchProduct = (knobs: Partial<OfflineKnobs>, restPath: string) =>
    createOfflineHost({
      context: {},
      resolvers: {},
      routes: [
        { path: "/rest/agile/1.0/board/:boardId/sprint", handler: () => [] },
        { path: "/rest/api/3/label", handler: () => [] },
      ],
      knobs,
    }).callBridge("fetchProduct", {
      product: "jira",
      restPath,
      fetchRequestInit: { headers: [] },
    }) as Promise<{ status: number; body?: string }>;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("injects a failure for a matching pattern", async () => {
    const knobs = readOfflineKnobs(
      "?offlineFail=503:GET%20/rest/agile/1.0/board/:boardId/sprint"
    );
    const failed = await fetchProduct(
      knobs,
      "/rest/agile/1.0/board/7/sprint?startAt=0"
    );
    expect(failed.status).toBe(503);
    expect(JSON.parse(failed.body ?? "")).toEqual({
      errorMessages: [
        "[forge-offline] Injected failure for GET /rest/agile/1.0/board/7/sprint",
      ],
      errors: {},
    });
    expect((await fetchProduct(knobs, "/rest/api/3/label")).status).toBe(200);
  });

  it("injects a failure for a substring, and only for its method", async () => {
    expect(
      (
        await fetchProduct(
          readOfflineKnobs("?offlineFail=/label"),
          "/rest/api/3/label"
        )
      ).status
    ).toBe(500);
    expect(
      (
        await fetchProduct(
          readOfflineKnobs("?offlineFail=POST /label"),
          "/rest/api/3/label"
        )
      ).status
    ).toBe(200);
  });

  it("delays the answer by the latency", async () => {
    vi.useFakeTimers();
    let settled = false;
    const answer = fetchProduct({ latencyMs: 300 }, "/rest/api/3/label").then(
      (r) => {
        settled = true;
        return r;
      }
    );
    await vi.advanceTimersByTimeAsync(299);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect((await answer).status).toBe(200);
  });
});

describe("invoke failures on the host", () => {
  const makeHost = (knobs: Partial<OfflineKnobs>) =>
    createOfflineHost({
      context: {},
      routes: [],
      resolvers: { saveData: () => "saved", loadData: () => "data" },
      knobs,
    });

  it("rejects invoke for an injected key and records it in the op log", async () => {
    const host = makeHost(readOfflineKnobs("?offlineFailInvoke=saveData"));
    await expect(
      host.callBridge("invoke", { functionKey: "saveData" })
    ).rejects.toThrow("[forge-offline] Injected failure for invoke saveData");
    expect(host.opLog?.list().at(-1)).toEqual(
      expect.objectContaining({
        op: "invoke",
        summary: "saveData",
        ok: false,
        error: "[forge-offline] Injected failure for invoke saveData",
      })
    );
    expect(await host.callBridge("invoke", { functionKey: "loadData" })).toBe(
      "data"
    );
  });

  it("succeeds again after clearFailures(), and reset() keeps failures", async () => {
    const host = makeHost(readOfflineKnobs("?offlineFailInvoke=saveData"));
    host.reset?.();
    await expect(
      host.callBridge("invoke", { functionKey: "saveData" })
    ).rejects.toThrow(/Injected failure/);
    host.knobs?.clearFailures();
    expect(await host.callBridge("invoke", { functionKey: "saveData" })).toBe(
      "saved"
    );
  });
});
