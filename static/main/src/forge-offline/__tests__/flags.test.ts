// Flags (showFlag / closeFlag), the "would navigate" toast, the op log and
// the consolidated window.__forgeOffline hooks (docs/OFFLINE_MODE.md §3.9,
// §3.11).
import {
  FLAG_AUTO_DISMISS_MS,
  OVERLAY_ROOT_ID,
  createFlagHost,
  createOfflineHost,
  createFrameProxyHost,
  createOpLog,
  installOfflineHost,
  offlineError,
  summarizeOp,
} from "..";
import type {
  OfflineEnv,
  OfflineFlagRecord,
  OfflineHost,
  OfflineOpRecord,
} from "..";

vi.mock("@atlaskit/tokens/set-global-theme", () => ({
  setGlobalTheme: vi.fn(),
}));

type Hooks = {
  flags?: OfflineFlagRecord[];
  ops?: OfflineOpRecord[];
  navigations?: unknown[];
  modals?: unknown[];
  ready?: boolean;
  reset?: () => void;
  [key: string]: unknown;
};
type G = typeof globalThis & {
  __forgeOffline?: Hooks;
  __forgeOfflineHost?: OfflineHost;
};
const g = globalThis as G;

const makeEnv = (overrides: Partial<OfflineEnv> = {}) =>
  ({
    search: () => "",
    hash: () => "",
    setHash: vi.fn(),
    origin: () => "http://localhost",
    href: () => "http://localhost/index.html",
    reload: vi.fn(),
    assign: vi.fn(),
    open: vi.fn(),
    document,
    storage: sessionStorage,
    ...overrides,
  }) as unknown as OfflineEnv;

const makeHost = () =>
  createOfflineHost(
    {
      context: { extension: { project: { id: 1 } } },
      routes: [
        { path: "/rest/agile/1.0/board", handler: () => ({ values: [] }) },
        {
          path: "/rest/api/3/broken",
          handler: () => {
            throw offlineError(503);
          },
        },
      ],
      resolvers: {
        loadData: () => "data",
        boom: () => {
          throw new Error("kaput");
        },
      },
    },
    makeEnv()
  );

const toasts = () =>
  document.querySelectorAll<HTMLElement>('[data-forge-offline="flag"]');
const toast = (id: string) =>
  document.querySelector<HTMLElement>(`[data-forge-offline-flag-id="${id}"]`);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  document.body.innerHTML = "";
  delete g.__forgeOffline;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete g.__forgeOfflineHost;
});

describe("showFlag", () => {
  it("renders the title and description and resolves true", async () => {
    const host = makeHost();
    await expect(
      host.callBridge("showFlag", {
        id: "f1",
        title: "Saved",
        description: "<b>All</b> good",
      })
    ).resolves.toBe(true);
    const el = toast("f1")!;
    expect(el.querySelector("strong")?.textContent).toBe("Saved");
    // Plain text, never markup.
    expect(el.textContent).toContain("<b>All</b> good");
    expect(el.querySelector("b")).toBeNull();
    expect(
      document.querySelector('[data-forge-offline="flags"]')?.parentElement?.id
    ).toBe(OVERLAY_ROOT_ID);
  });

  it.each([
    ["info", "status"],
    ["success", "status"],
    ["warning", "alert"],
    ["error", "alert"],
  ])("a %s flag has role=%s", async (type, role) => {
    await makeHost().callBridge("showFlag", { id: type, title: "t", type });
    expect(toast(type)?.getAttribute("role")).toBe(role);
    expect(toast(type)?.getAttribute("data-flag-type")).toBe(type);
  });

  it("defaults to info and lets appearance override type", async () => {
    const host = makeHost();
    await host.callBridge("showFlag", { id: "a", title: "plain" });
    await host.callBridge("showFlag", {
      id: "b",
      title: "bold",
      type: "info",
      appearance: "error",
    });
    expect(toast("a")?.getAttribute("data-flag-type")).toBe("info");
    expect(toast("b")?.getAttribute("data-flag-type")).toBe("error");
    expect(toast("b")?.getAttribute("role")).toBe("alert");
    expect(toast("b")?.style.background).toContain(
      "--ds-background-danger-bold"
    );
    expect(g.__forgeOffline?.flags?.map((f) => f.type)).toEqual([
      "info",
      "error",
    ]);
  });

  it("the dismiss button removes the toast and then the overlay root", async () => {
    await makeHost().callBridge("showFlag", { id: "f1", title: "Saved" });
    toast("f1")!
      .querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!
      .click();
    expect(toasts()).toHaveLength(0);
    expect(document.querySelector('[data-forge-offline="flags"]')).toBeNull();
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
    expect(g.__forgeOffline?.flags?.[0]?.closedAt).toEqual(expect.any(Number));
  });

  it("action buttons call onClick, and a throwing onClick is caught", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const undo = vi.fn();
    await makeHost().callBridge("showFlag", {
      id: "f1",
      title: "Deleted",
      actions: [
        { text: "Undo", onClick: undo },
        {
          text: "Broken",
          onClick: () => {
            throw new Error("dead realm");
          },
        },
      ],
    });
    const buttons = [...toast("f1")!.querySelectorAll("button")];
    buttons.find((b) => b.textContent === "Undo")!.click();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(() =>
      buttons.find((b) => b.textContent === "Broken")!.click()
    ).not.toThrow();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("[forge-offline]"),
      expect.any(Error)
    );
  });

  it("the same id replaces the toast in place", async () => {
    const host = makeHost();
    await host.callBridge("showFlag", { id: 7, title: "First" });
    await host.callBridge("showFlag", { id: "7", title: "Second" });
    expect(toasts()).toHaveLength(1);
    expect(toast("7")?.textContent).toContain("Second");
    const flags = g.__forgeOffline?.flags ?? [];
    expect(flags).toHaveLength(2);
    expect(flags[0]).toMatchObject({ id: "7", title: "First" });
    expect(flags[0]?.closedAt).toEqual(expect.any(Number));
    expect(flags[1]?.closedAt).toBeUndefined();
  });

  it("isAutoDismiss removes the toast after FLAG_AUTO_DISMISS_MS", async () => {
    vi.useFakeTimers();
    await makeHost().callBridge("showFlag", {
      id: "f1",
      title: "Bye",
      isAutoDismiss: true,
    });
    vi.advanceTimersByTime(FLAG_AUTO_DISMISS_MS - 1);
    expect(toast("f1")).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(toast("f1")).toBeNull();
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it("replacing an auto-dismiss flag clears its timer", async () => {
    vi.useFakeTimers();
    const host = makeHost();
    await host.callBridge("showFlag", { id: 1, isAutoDismiss: true });
    vi.advanceTimersByTime(FLAG_AUTO_DISMISS_MS - 1);
    await host.callBridge("showFlag", { id: 1, title: "Sticky" });
    vi.advanceTimersByTime(FLAG_AUTO_DISMISS_MS);
    expect(toast("1")?.textContent).toContain("Sticky");
  });

  it("closeFlag removes it, numeric ids too, and is false for unknown ids", async () => {
    const host = makeHost();
    await host.callBridge("showFlag", { id: 3, title: "Three" });
    await host.callBridge("showFlag", { id: "x", title: "X" });
    await expect(host.callBridge("closeFlag", { id: 3 })).resolves.toBe(true);
    expect(toast("3")).toBeNull();
    expect(toast("x")).not.toBeNull();
    await expect(host.callBridge("closeFlag", { id: 3 })).resolves.toBe(false);
    await expect(host.callBridge("closeFlag", {})).resolves.toBe(false);
  });

  it("records { id, title, type, shownAt, closedAt } on __forgeOffline.flags", async () => {
    const host = makeHost();
    await host.callBridge("showFlag", {
      id: "f1",
      title: "Saved",
      type: "success",
    });
    await host.callBridge("closeFlag", { id: "f1" });
    expect(g.__forgeOffline?.flags).toEqual([
      {
        id: "f1",
        title: "Saved",
        type: "success",
        shownAt: expect.any(Number),
        closedAt: expect.any(Number),
      },
    ]);
  });

  it("a flag from a modal frame renders in the top document", async () => {
    const host = makeHost();
    await expect(
      host.callBridge(
        "showFlag",
        { id: "m", title: "From modal" },
        { modalId: "modal-1" }
      )
    ).resolves.toBe(true);
    expect(toast("m")?.ownerDocument).toBe(document);
    await expect(
      host.callBridge("closeFlag", { id: "m" }, { modalId: "modal-1" })
    ).resolves.toBe(true);
    expect(toast("m")).toBeNull();
  });
});

describe("createFlagHost", () => {
  it("shows, lists, closes and clears", () => {
    const flags = createFlagHost({ document });
    expect(flags.show({ id: 1, title: "One" })).toBe(true);
    expect(flags.show({ title: "No id" })).toBe(true);
    expect(toasts()).toHaveLength(2);
    expect(flags.list().map((f) => f.title)).toEqual(["One", "No id"]);
    expect(flags.close({ id: 1 })).toBe(true);
    expect(flags.close({ id: 1 })).toBe(false);
    flags.clear();
    expect(toasts()).toHaveLength(0);
    expect(flags.list()).toEqual([]);
    expect(g.__forgeOffline?.flags).toEqual([]);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it("never throws, even when the document can't render", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const flags = createFlagHost({ document: {} as Document });
    expect(flags.show({ id: 1 })).toBe(true);
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe("router.navigate toast", () => {
  it("a relative url shows a 'would navigate' toast", async () => {
    await makeHost().callBridge("navigate", { url: "/x", type: "same-tab" });
    const shown = toasts();
    expect(shown).toHaveLength(1);
    expect(shown[0]?.textContent).toContain(
      "[forge-offline] would navigate to /x"
    );
    expect(shown[0]?.getAttribute("role")).toBe("status");
  });

  it("a NavigationLocation shows its JSON", async () => {
    await makeHost().callBridge("navigate", {
      target: "issue",
      issueKey: "SCA-1",
    });
    expect(toasts()[0]?.textContent).toContain('"issueKey":"SCA-1"');
  });
});

describe("op log", () => {
  it("summarizes ops", () => {
    expect(
      summarizeOp("fetchProduct", { restPath: "/rest/api/3/myself" })
    ).toBe("GET /rest/api/3/myself");
    expect(
      summarizeOp("fetchProduct", {
        product: "confluence",
        restPath: "/wiki/x",
        fetchRequestInit: { method: "post" },
      })
    ).toBe("POST /wiki/x (confluence)");
    expect(summarizeOp("invoke", { functionKey: "loadData" })).toBe("loadData");
    expect(summarizeOp("navigate", { url: "/x" })).toBe("/x");
    expect(summarizeOp("navigate", { target: "issue" })).toBe(
      '{"target":"issue"}'
    );
    expect(summarizeOp("showFlag", { id: 1, title: "Hi" })).toBe("1 Hi");
    expect(summarizeOp("openModal", { title: "T" })).toBe("T");
    expect(summarizeOp("openModal", { resource: "r" })).toBe("r");
    expect(summarizeOp("getContext", undefined)).toBe("");
    expect(
      summarizeOp("invoke", { functionKey: "k".repeat(200) }).length
    ).toBeLessThanOrEqual(120);
  });

  it("is a ring buffer that notifies subscribers", () => {
    const log = createOpLog(2);
    const listener = vi.fn();
    const stop = log.subscribe(listener);
    for (const op of ["a", "b", "c"]) {
      log.record({ op, summary: "", at: 1, ok: true });
    }
    expect(log.list().map((e) => e.op)).toEqual(["b", "c"]);
    expect(g.__forgeOffline?.ops?.map((e) => e.op)).toEqual(["b", "c"]);
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    log.clear();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(log.list()).toEqual([]);
  });

  it("records fetchProduct with its status, flags 4xx/5xx and rejections", async () => {
    const host = makeHost();
    await host.callBridge("fetchProduct", {
      restPath: "/rest/agile/1.0/board",
    });
    await host.callBridge("fetchProduct", { restPath: "/rest/api/3/none" });
    await host.callBridge("fetchProduct", { restPath: "/rest/api/3/broken" });
    await host.callBridge("invoke", { functionKey: "loadData" });
    await expect(
      host.callBridge("invoke", { functionKey: "boom" })
    ).rejects.toThrow("kaput");
    await host.callBridge("getContext", undefined, { modalId: "modal-1" });

    const ops = g.__forgeOffline?.ops ?? [];
    expect(ops).toEqual([
      {
        op: "fetchProduct",
        summary: "GET /rest/agile/1.0/board",
        at: expect.any(Number),
        ok: true,
        status: 200,
      },
      expect.objectContaining({ ok: false, status: 404 }),
      expect.objectContaining({ ok: false, status: 503 }),
      expect.objectContaining({ op: "invoke", summary: "loadData", ok: true }),
      expect.objectContaining({
        op: "invoke",
        summary: "boom",
        ok: false,
        error: "kaput",
      }),
      expect.objectContaining({ op: "getContext", modalId: "modal-1" }),
    ]);
    expect(host.opLog?.list()).toEqual(ops);
  });
});

describe("window.__forgeOffline", () => {
  it("is the consolidated hooks object", () => {
    const host = makeHost();
    installOfflineHost(host, makeEnv(), { toolbar: false });
    expect(g.__forgeOffline).toEqual({
      ready: false,
      navigations: [],
      modals: [],
      flags: [],
      ops: [],
      metrics: host.metrics,
      setTheme: expect.any(Function),
      getTheme: expect.any(Function),
      resetOfflineStorage: expect.any(Function),
      setFailures: expect.any(Function),
      setInvokeFailures: expect.any(Function),
      clearFailures: expect.any(Function),
      reset: expect.any(Function),
    });
  });

  it("keeps values other parts of the harness already published", () => {
    g.__forgeOffline = { ready: true, navigations: [{ url: "/a" }] };
    installOfflineHost(makeHost(), makeEnv(), { toolbar: false });
    expect(g.__forgeOffline).toMatchObject({
      ready: true,
      navigations: [{ url: "/a" }],
    });
  });

  it("reset() clears flags, ops, navigations and the offline KVS", async () => {
    const host = makeHost();
    installOfflineHost(host, makeEnv(), { toolbar: false });
    localStorage.setItem("forge-offline:kvs:k", "1");
    localStorage.setItem("unrelated", "1");
    await host.callBridge("showFlag", { id: "f1", title: "Saved" });
    await host.callBridge("navigate", { url: "/x" });
    await host.callBridge("emitReadyEvent");
    expect(g.__forgeOffline?.navigations).toHaveLength(1);

    g.__forgeOffline!.reset!();

    expect(toasts()).toHaveLength(0);
    expect(g.__forgeOffline).toMatchObject({
      flags: [],
      ops: [],
      navigations: [],
      ready: true,
    });
    expect(localStorage.getItem("forge-offline:kvs:k")).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("1");
  });

  it("setInvokeFailures() / clearFailures() toggle invoke failures at runtime", async () => {
    const host = makeHost();
    installOfflineHost(host, makeEnv(), { toolbar: false });
    const hooks = g.__forgeOffline as Hooks & {
      setInvokeFailures: (keys: string[]) => void;
      clearFailures: () => void;
    };

    hooks.setInvokeFailures(["loadData"]);
    await expect(
      host.callBridge("invoke", { functionKey: "loadData" })
    ).rejects.toThrow("[forge-offline] Injected failure for invoke loadData");

    hooks.clearFailures();
    expect(await host.callBridge("invoke", { functionKey: "loadData" })).toBe(
      "data"
    );
  });

  it("setFailures() changes fetchProduct answers at runtime", async () => {
    const host = makeHost();
    installOfflineHost(host, makeEnv(), { toolbar: false });
    const hooks = g.__forgeOffline as Hooks & {
      setFailures: (rules: string[]) => unknown;
      clearFailures: () => void;
    };
    const status = async () =>
      (
        (await host.callBridge("fetchProduct", {
          restPath: "/rest/agile/1.0/board",
        })) as { status: number }
      ).status;

    expect(await status()).toBe(200);
    expect(hooks.setFailures(["503:/rest/agile/1.0/board"])).toEqual([
      { status: 503, path: "/rest/agile/1.0/board" },
    ]);
    expect(await status()).toBe(503);
    hooks.clearFailures();
    expect(await status()).toBe(200);
  });

  it("reset() keeps injected failures", async () => {
    const host = makeHost();
    installOfflineHost(host, makeEnv(), { toolbar: false });
    const hooks = g.__forgeOffline as Hooks & {
      setInvokeFailures: (keys: string[]) => void;
    };
    hooks.setInvokeFailures(["loadData"]);
    hooks.reset!();
    await expect(
      host.callBridge("invoke", { functionKey: "loadData" })
    ).rejects.toThrow(/Injected failure/);
  });

  it("a modal frame's proxy host shares the parent's knobs", () => {
    const host = makeHost();
    expect(createFrameProxyHost(host, "m1", makeEnv()).knobs).toBe(host.knobs);
  });
});
