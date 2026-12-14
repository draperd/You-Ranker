// The §3.2 guardrail (docs/OFFLINE_MODE.md): the real @forge/bridge, running
// on the offline host, must behave as the app expects. If a bridge upgrade
// changes the host protocol, this is the test that should fail.
import { createOfflineHost, installOfflineHost, offlineResponse } from "..";
import type { OfflineAppConfig, OfflineHost } from "..";
import type { FlagOptions } from "@forge/bridge";

const boards = { values: [{ id: 1, name: "Board 1" }] };
const context = { extension: { project: { id: 42 } } };
const loadData = vi.fn((req: { payload: unknown }) => ({
  loaded: req.payload,
}));
const createIssue = vi.fn(({ body }: { body: unknown }) =>
  offlineResponse({ status: 201, body: { created: body } })
);

const config: OfflineAppConfig = {
  context,
  routes: [
    { path: "/rest/agile/1.0/board", handler: () => boards },
    {
      method: "DELETE",
      path: "/rest/api/3/issue/:key",
      handler: () => offlineResponse({ status: 204 }),
    },
    { method: "POST", path: "/rest/api/3/issue", handler: createIssue },
  ],
  resolvers: { loadData },
};

const loadBridge = () => import("@forge/bridge");

// The bridge builds `new Request("", init)` to normalise headers. A browser
// resolves "" against the document URL; Node's Request (used under jsdom)
// rejects it, so resolve relative URLs the way a browser would.
class BrowserLikeRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(
      typeof input === "string" ? new URL(input, location.href).href : input,
      init
    );
  }
}

beforeAll(() => {
  vi.stubGlobal("Request", BrowserLikeRequest);
  // Must happen before the bridge is first evaluated.
  installOfflineHost(createOfflineHost(config));
});

beforeEach(() => {
  sessionStorage.clear();
  delete (globalThis as { __forgeOffline?: unknown }).__forgeOffline;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("@forge/bridge on the offline host", () => {
  it("requestJira returns a real Response with the route's data", async () => {
    const { requestJira } = await loadBridge();
    const response = await requestJira(
      "/rest/agile/1.0/board?projectKeyOrId=1"
    );
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(boards);
  });

  it("requestJira answers JSON with a content-type header", async () => {
    const { requestJira } = await loadBridge();
    const response = await requestJira("/rest/agile/1.0/board");
    expect(response.headers.get("content-type")).toMatch(/application\/json/);
  });

  it("requestJira answers an unmatched path with 404 and a warning", async () => {
    const { requestJira } = await loadBridge();
    const response = await requestJira("/rest/api/3/nothing-here");
    expect(response.status).toBe(404);
    expect(response.ok).toBe(false);
    expect(await response.json()).toEqual({
      errorMessages: [
        "[forge-offline] No mock for GET /rest/api/3/nothing-here",
      ],
      errors: {},
    });
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("[forge-offline] No mock for GET")
    );
  });

  it("requestJira gives a 204 with an empty body", async () => {
    const { requestJira } = await loadBridge();
    const response = await requestJira("/rest/api/3/issue/SCA-1", {
      method: "DELETE",
    });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  it("requestJira POSTs a JSON body to a POST route", async () => {
    const { requestJira } = await loadBridge();
    const issue = { fields: { summary: "New" } };
    const response = await requestJira("/rest/api/3/issue", {
      method: "POST",
      body: JSON.stringify(issue),
      headers: { "Content-Type": "application/json" },
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ created: issue });
    expect(createIssue).toHaveBeenCalledWith(
      expect.objectContaining({ method: "POST", body: issue })
    );
  });

  it("invoke reaches the resolver with the payload", async () => {
    const { invoke } = await loadBridge();
    expect(await invoke("loadData", { key: "k" })).toEqual({
      loaded: { key: "k" },
    });
    expect(loadData).toHaveBeenCalledWith({
      payload: { key: "k" },
      context: expect.objectContaining({ extension: context.extension }),
    });
  });

  it("invoke of an unknown function key rejects", async () => {
    const { invoke } = await loadBridge();
    await expect(invoke("noSuchResolver")).rejects.toThrow(
      /Resolver has no definition for 'noSuchResolver'/
    );
  });

  it("view.getContext() returns the resolved context", async () => {
    const { view } = await loadBridge();
    expect(await view.getContext()).toEqual({
      ...context,
      theme: { colorMode: "light" },
    });
  });

  it("view.close() rejects as not closable in the top frame", async () => {
    const { view } = await loadBridge();
    await expect(view.close()).rejects.toThrow(/not closable/);
  });

  it("view.createHistory() returns a working history", async () => {
    const { view } = await loadBridge();
    const history = await view.createHistory();
    history.push("/x");
    expect(history.location.pathname).toBe("/x");
    expect(location.hash).toBe("#/x");
    history.replace("/");
  });

  it("events.on/emit round trip, then unsubscribe", async () => {
    const { events } = await loadBridge();
    const seen: unknown[] = [];
    const subscription = await events.on("ping", (p) => seen.push(p));
    await events.emit("ping", { n: 1 });
    expect(seen).toEqual([{ n: 1 }]);
    subscription.unsubscribe();
    await events.emit("ping", { n: 2 });
    expect(seen).toEqual([{ n: 1 }]);
  });

  it("router.navigate records the navigation", async () => {
    const { router } = await loadBridge();
    await router.navigate({ target: "issue", issueKey: "SCA-1" });
    expect(
      (globalThis as { __forgeOffline?: { navigations?: unknown[] } })
        .__forgeOffline?.navigations
    ).toEqual([{ target: "issue", issueKey: "SCA-1", type: "same-tab" }]);
  });

  it("router.getUrl() returns a URL", async () => {
    const { router } = await loadBridge();
    const url = await router.getUrl({ target: "issue", issueKey: "SCA-1" });
    expect(url).toBeInstanceOf(URL);
    expect(url?.pathname).toBe("/browse/SCA-1");
  });

  it("view.theme.enable() resolves", async () => {
    const { view } = await loadBridge();
    await expect(view.theme.enable()).resolves.not.toThrow();
  });

  it("Modal.open() renders an overlay whose close(payload) reaches onClose", async () => {
    const { Modal } = await loadBridge();
    const onClose = vi.fn();
    await expect(
      new Modal({ context: { view: "x" }, onClose, size: "small" }).open()
    ).resolves.toBeUndefined();

    const dialog = document.querySelector('[role="dialog"]');
    const iframe = dialog?.querySelector("iframe");
    expect(iframe).toBeTruthy();
    const modalId = new URL(iframe!.src).searchParams.get(
      "forgeOfflineModalId"
    )!;
    expect(modalId).toBeTruthy();

    // What the modal frame's proxy host sends (frame.ts).
    const host = (globalThis as { __forgeOfflineHost?: OfflineHost })
      .__forgeOfflineHost!;
    await expect(
      host.callBridge("getContext", undefined, { modalId })
    ).resolves.toMatchObject({
      extension: { project: { id: 42 }, modal: { view: "x" } },
    });
    await expect(
      host.callBridge("close", { ok: 1 }, { modalId })
    ).resolves.toBe(true);
    expect(onClose).toHaveBeenCalledWith({ ok: 1 });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("Modal.open() still rejects an invalid size", async () => {
    const { Modal } = await loadBridge();
    await expect(new Modal({ size: "huge" as never }).open()).rejects.toThrow(
      /Invalid modal size/
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("showFlag() renders a toast that flag.close() removes", async () => {
    const { showFlag } = await loadBridge();
    const flag = showFlag({ id: "f1", title: "Saved" });
    const toast = () =>
      document.querySelector('[data-forge-offline-flag-id="f1"]');
    await vi.waitFor(() => expect(toast()?.textContent).toContain("Saved"));
    await flag.close();
    expect(toast()).toBeNull();
  });

  it("showFlag() without an id throws in the bridge", async () => {
    const { showFlag } = await loadBridge();
    expect(() => showFlag({} as FlagOptions)).toThrow(
      '"id" must be defined in flag options'
    );
  });

  it("rejects ops it doesn't support", async () => {
    const bridge = (
      globalThis as unknown as {
        __bridge: { callBridge: (op: string) => Promise<unknown> };
      }
    ).__bridge;
    await expect(bridge.callBridge("definitelyNotAnOp")).rejects.toThrow(
      /Unsupported bridge op "definitelyNotAnOp"/
    );
  });

  it("swaps behaviour when another host is installed", async () => {
    const { invoke } = await loadBridge();
    installOfflineHost(
      createOfflineHost({
        ...config,
        resolvers: {
          loadData: ({ payload }) =>
            `other ${(payload as { key: string }).key}`,
        },
      })
    );
    try {
      expect(await invoke("loadData", { key: "k" })).toBe("other k");
    } finally {
      installOfflineHost(createOfflineHost(config));
    }
  });
});
