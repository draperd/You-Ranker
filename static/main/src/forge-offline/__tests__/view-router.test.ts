import type { History } from "history";
import { createHashHistory, createOfflineHost } from "..";
import type { OfflineEnv } from "..";

type Hooks = { navigations?: unknown[]; ready?: boolean };

const hooks = () =>
  (globalThis as { __forgeOffline?: Hooks }).__forgeOffline ?? {};

const makeEnv = (overrides: Partial<OfflineEnv> = {}) => {
  let hash = "";
  const env = {
    search: () => "",
    hash: () => hash,
    setHash: vi.fn((h: string) => {
      hash = h;
    }),
    origin: () => "http://localhost:3000",
    href: () => "http://localhost:3000/",
    reload: vi.fn(),
    assign: vi.fn(),
    open: vi.fn(),
    document: { title: "" } as Document,
    storage: sessionStorage,
    ...overrides,
  };
  return env;
};

const context = { siteUrl: "https://offline.atlassian.net" };

const makeHost = (env = makeEnv(), ctx: Record<string, unknown> = context) =>
  createOfflineHost({ context: ctx, routes: [], resolvers: {} }, env);

beforeEach(() => {
  sessionStorage.clear();
  delete (globalThis as { __forgeOffline?: unknown }).__forgeOffline;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("view ops in the top frame", () => {
  it.each(["close", "submit", "onClose"])("%s resolves false", async (op) => {
    expect(await makeHost().callBridge(op, {})).toBe(false);
  });

  it("refresh reloads the page", async () => {
    const env = makeEnv();
    expect(await makeHost(env).callBridge("refresh")).toBe(true);
    expect(env.reload).toHaveBeenCalled();
  });

  it("changeWindowTitle sets document.title", async () => {
    const env = makeEnv();
    await makeHost(env).callBridge("changeWindowTitle", "Sprints");
    expect(env.document.title).toBe("Sprints");
  });

  it("emitReadyEvent sets window.__forgeOffline.ready", async () => {
    await makeHost().callBridge("emitReadyEvent");
    expect(hooks().ready).toBe(true);
  });

  it("open resolves true and getFrameDispatch undefined", async () => {
    const host = makeHost();
    expect(await host.callBridge("open")).toBe(true);
    expect(await host.callBridge("getFrameDispatch")).toBeUndefined();
  });
});

describe("createHistory", () => {
  it("starts at the hash route and keeps the hash in sync", async () => {
    const setHash = vi.fn();
    const env = makeEnv({ hash: () => "#/settings?tab=1", setHash });
    const history = (await makeHost(env).callBridge(
      "createHistory"
    )) as History;
    expect(history.location.pathname).toBe("/settings");
    expect(history.location.search).toBe("?tab=1");

    const listener = vi.fn();
    history.listen(listener);
    history.push("/x?y=1#z");
    expect(history.location.pathname).toBe("/x");
    expect(history.action).toBe("PUSH");
    expect(setHash).toHaveBeenLastCalledWith("#/x?y=1#z");
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ action: "PUSH" })
    );

    history.replace("/y");
    expect(setHash).toHaveBeenLastCalledWith("#/y");
    history.back();
    expect(history.location.pathname).toBe("/settings");
    history.forward();
    history.go(0);
    expect(history.createHref("/z")).toBe("/z");
    const unblock = history.block(() => {});
    unblock();
  });

  it("defaults to / and tolerates the bridge assigning location", () => {
    const history = createHashHistory(makeEnv()) as History & {
      location: unknown;
    };
    expect(history.location).toMatchObject({ pathname: "/" });
    history.listen((update) => {
      // What @forge/bridge's createHistory does, in strict mode.
      (history as { location: unknown }).location = update;
    });
    history.push("/next");
    expect(history.location).toMatchObject({ pathname: "/next" });
  });
});

describe("router ops", () => {
  it("navigate new-tab opens a window and records it", async () => {
    const env = makeEnv();
    await makeHost(env).callBridge("navigate", {
      url: "/somewhere",
      type: "new-tab",
    });
    expect(env.open).toHaveBeenCalledWith("/somewhere", "_blank", "noopener");
    expect(hooks().navigations).toEqual([
      { url: "/somewhere", type: "new-tab" },
    ]);
  });

  it("navigate same-tab to an absolute URL assigns it", async () => {
    const env = makeEnv();
    await makeHost(env).callBridge("navigate", {
      url: "https://example.com/x",
      type: "same-tab",
    });
    expect(env.assign).toHaveBeenCalledWith("https://example.com/x");
  });

  it("navigate to a relative URL or a NavigationLocation only records", async () => {
    const env = makeEnv();
    const host = makeHost(env);
    await host.callBridge("navigate", { url: "/rel", type: "same-tab" });
    await host.callBridge("navigate", {
      target: "issue",
      issueKey: "SCA-1",
      type: "new-tab",
    });
    expect(env.assign).not.toHaveBeenCalled();
    expect(env.open).not.toHaveBeenCalled();
    expect(hooks().navigations).toHaveLength(2);
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/^\[forge-offline\]/),
      expect.anything()
    );
  });

  it.each([
    [
      { target: "issue", issueKey: "SCA-1" },
      "https://offline.atlassian.net/browse/SCA-1",
    ],
    [
      { target: "projectSettingsDetails", projectKey: "SCA" },
      "https://offline.atlassian.net/plugins/servlet/project-config/SCA",
    ],
    [
      { target: "dashboard", dashboardId: "1" },
      "https://offline.atlassian.net/",
    ],
  ])("getUrl(%o) is %s", async (location, expected) => {
    expect(await makeHost().callBridge("getUrl", location)).toBe(expected);
  });

  it("getUrl falls back to the page origin without a siteUrl", async () => {
    expect(
      await makeHost(makeEnv(), {}).callBridge("getUrl", {
        target: "issue",
        issueKey: "A-1",
      })
    ).toBe("http://localhost:3000/browse/A-1");
  });

  it("getUrl honours a ?ctx.siteUrl= override", async () => {
    const env = makeEnv({ search: () => "?ctx.siteUrl=https://x.example" });
    expect(await makeHost(env).callBridge("getUrl", { target: "module" })).toBe(
      "https://x.example/"
    );
  });

  it("reload reloads the page", async () => {
    const env = makeEnv();
    await makeHost(env).callBridge("reload");
    expect(env.reload).toHaveBeenCalled();
  });
});

describe("stub ops", () => {
  it("resolve predictable defaults and log once per op", async () => {
    const host = makeHost();
    expect(await host.callBridge("isRovoEnabled")).toBe(false);
    expect(await host.callBridge("isRovoEnabled")).toBe(false);
    expect(
      (
        console.log as unknown as { mock: { calls: unknown[][] } }
      ).mock.calls.filter(([m]) => String(m).includes("isRovoEnabled"))
    ).toHaveLength(1);
    expect(await host.callBridge("openRovo", {})).toBe(true);
    expect(await host.callBridge("getCookieConsentPreferences")).toBeNull();
    expect(await host.callBridge("initFeatureFlags", {})).toEqual({});
    expect(await host.callBridge("requestTeamworkGraph", {})).toEqual({
      errors: [{ message: "[forge-offline] No offline mock" }],
    });
    expect(await host.callBridge("publishRealtimeChannel", {})).toEqual({
      eventId: expect.any(String),
      eventTimestamp: expect.any(String),
    });
    const sub = (await host.callBridge("subscribeRealtimeChannel", {})) as {
      unsubscribe(): void;
    };
    expect(() => sub.unsubscribe()).not.toThrow();
    expect(await host.callBridge("fetchUserRecommendations", {})).toEqual([]);
    expect(await host.callBridge("getFrameId")).toBe("forge-offline-main");
  });

  it("use configured values and count metrics", async () => {
    const host = createOfflineHost(
      {
        context,
        routes: [],
        resolvers: {},
        stubs: {
          isRovoEnabled: true,
          cookieConsentPreferences: { analytics: false },
          featureFlags: { feature_flags: {} },
        },
      },
      makeEnv()
    );
    expect(await host.callBridge("isRovoEnabled")).toBe(true);
    expect(await host.callBridge("getCookieConsentPreferences")).toEqual({
      analytics: false,
    });
    expect(await host.callBridge("initFeatureFlags", {})).toEqual({
      feature_flags: {},
    });
    await host.callBridge("emitFrontendCustomMetric", {
      customMetricName: "clicks",
      value: 2,
    });
    await host.callBridge("emitFrontendCustomMetric", {
      customMetricName: "clicks",
    });
    expect(host.metrics?.get("clicks")).toBe(3);
  });

  it.each(["definitelyNotAnOp", "openPanel", "fetchRemote"])(
    "%s still rejects as unsupported",
    async (op) => {
      await expect(makeHost().callBridge(op)).rejects.toThrow(
        `[forge-offline] Unsupported bridge op "${op}"`
      );
    }
  );
});
