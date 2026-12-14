// Modals (docs/OFFLINE_MODE.md §3.8). jsdom can't run the app inside the
// modal's iframe, so these drive the host the way a modal frame's proxy host
// does: `callBridge(op, payload, { modalId })`.
import { setGlobalTheme } from "@atlaskit/tokens/set-global-theme";
import {
  OVERLAY_ROOT_ID,
  createOfflineHost,
  installOfflineHost,
  modalBoxSize,
} from "..";
import type { OfflineColorMode, OfflineEnv, OfflineHost } from "..";

vi.mock("@atlaskit/tokens/set-global-theme", () => ({
  setGlobalTheme: vi.fn(),
}));

const mockedSetGlobalTheme = vi.mocked(setGlobalTheme);

type Hooks = { modals?: Array<{ id: string; size: unknown; title: string }> };
type G = typeof globalThis & {
  __forgeOffline?: Hooks;
  __forgeOfflineHost?: OfflineHost;
  __bridge?: { callBridge: OfflineHost["callBridge"] };
};
const g = globalThis as G;

const makeEnv = (overrides: Partial<OfflineEnv> = {}) =>
  ({
    search: () => "?theme=dark",
    hash: () => "#/x",
    setHash: vi.fn(),
    origin: () => "http://localhost",
    href: () => "http://localhost/index.html?theme=dark#/x",
    reload: vi.fn(),
    assign: vi.fn(),
    open: vi.fn(),
    document,
    storage: sessionStorage,
    ...overrides,
  }) as unknown as OfflineEnv;

const context = { extension: { type: "jira:projectPage", project: { id: 1 } } };

const makeHost = () =>
  createOfflineHost({ context, routes: [], resolvers: {} }, makeEnv());

/** Opens a modal on `host` and returns its id. */
async function openModal(
  host: OfflineHost,
  opts: Record<string, unknown> = {}
): Promise<string> {
  await expect(host.callBridge("openModal", opts)).resolves.toBe(true);
  const modals = g.__forgeOffline?.modals ?? [];
  const latest = modals[modals.length - 1];
  if (!latest) throw new Error("openModal did not record a modal");
  return latest.id;
}

const dialogs = () => document.querySelectorAll('[role="dialog"]');
const backdrop = (modalId: string) =>
  document.querySelector<HTMLElement>(
    `[data-forge-offline-modal-id="${modalId}"]`
  )!;
const pressEscape = (target: Document = document) =>
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
  );

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = "";
  delete g.__forgeOffline;
  mockedSetGlobalTheme.mockResolvedValue(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  delete g.__forgeOfflineHost;
});

describe("openModal", () => {
  it("renders a dialog with an iframe of this page in a modal frame", async () => {
    const host = makeHost();
    const id = await openModal(host, { size: "small", title: "Delete data" });

    const root = document.getElementById(OVERLAY_ROOT_ID);
    expect(root?.parentElement).toBe(document.body);
    const dialog = dialogs()[0] as HTMLElement;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.style.width).toBe("400px");
    const labelledBy = dialog.getAttribute("aria-labelledby")!;
    expect(document.getElementById(labelledBy)?.textContent).toBe(
      "Delete data"
    );

    const iframe = dialog.querySelector("iframe")!;
    const src = new URL(iframe.src);
    expect(src.pathname).toBe("/index.html");
    expect(src.hash).toBe("");
    expect(src.searchParams.get("theme")).toBe("dark");
    expect(src.searchParams.get("forgeOfflineFrame")).toBe("modal");
    expect(src.searchParams.get("forgeOfflineModalId")).toBe(id);
    expect(iframe.style.width).toBe("100%");
    expect(iframe.style.height).toBe("100%");

    expect(g.__forgeOffline?.modals).toEqual([
      { id, size: "small", title: "Delete data" },
    ]);
  });

  it("sizes the dialog from opts.size", () => {
    expect(modalBoxSize("medium").width).toBe("600px");
    expect(modalBoxSize("large").width).toBe("800px");
    expect(modalBoxSize("xlarge").width).toBe("968px");
    expect(modalBoxSize("max").width).toMatch(/100vw/);
    expect(modalBoxSize({ width: "50%", height: "300px" })).toEqual({
      width: "50%",
      height: "300px",
    });
  });

  it("labels an untitled dialog and stacks nested modals", async () => {
    const host = makeHost();
    const first = await openModal(host, { size: "xlarge" });
    const second = await openModal(host, { size: "small" });
    expect(first).not.toBe(second);
    expect(dialogs()).toHaveLength(2);
    expect((dialogs()[0] as HTMLElement).style.width).toBe("968px");
    expect(dialogs()[0]?.getAttribute("aria-label")).toBe("Modal");
  });
});

describe("a modal frame's ops", () => {
  it("getContext adds extension.modal (a copy of opts.context)", async () => {
    const host = makeHost();
    const modalContext = { view: "sprint_modal", state: { a: 1 } };
    const modalId = await openModal(host, { context: modalContext });
    const result = (await host.callBridge("getContext", undefined, {
      modalId,
    })) as { extension: { modal: unknown; project: unknown } };
    expect(result.extension.modal).toEqual(modalContext);
    expect(result.extension.modal).not.toBe(modalContext);
    expect(result.extension.project).toEqual({ id: 1 });
    // The main frame's context has no modal.
    expect(await host.callBridge("getContext")).toEqual({
      ...context,
      theme: { colorMode: "dark" },
    });
  });

  it("getContext from an unknown modal warns and returns the main context", async () => {
    const host = makeHost();
    const result = await host.callBridge("getContext", undefined, {
      modalId: "modal-99",
    });
    expect(result).toEqual({ ...context, theme: { colorMode: "dark" } });
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        '[forge-offline] getContext from unknown modal "modal-99"'
      )
    );
  });

  it("close(payload) removes the overlay, then calls onClose with a copy", async () => {
    const host = makeHost();
    const onClose = vi.fn(() => {
      // The overlay has gone by the time the opener hears about it.
      expect(dialogs()).toHaveLength(0);
    });
    const modalId = await openModal(host, { onClose });
    const payload = { state: { sprint: 1 } };
    await expect(host.callBridge("close", payload, { modalId })).resolves.toBe(
      true
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(payload);
    expect((onClose.mock.calls[0] as unknown[])[0] as unknown).not.toBe(
      payload
    );
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
    expect(g.__forgeOffline?.modals).toEqual([]);
  });

  it("close() with no payload passes undefined; submit closes too", async () => {
    const host = makeHost();
    const onClose = vi.fn();
    const first = await openModal(host, { onClose });
    await host.callBridge("close", undefined, { modalId: first });
    expect(onClose).toHaveBeenLastCalledWith(undefined);
    const second = await openModal(host, { onClose });
    await host.callBridge("submit", { done: true }, { modalId: second });
    expect(onClose).toHaveBeenLastCalledWith({ done: true });
    expect(dialogs()).toHaveLength(0);
  });

  it("a second close (StrictMode effects) is harmless, even mid-close", async () => {
    const host = makeHost();
    const onClose = vi.fn();
    const modalId = await openModal(host, { onClose });
    let release!: () => void;
    await host.callBridge(
      "onClose",
      () => new Promise<void>((resolve) => (release = resolve)),
      { modalId }
    );
    const firstClose = host.callBridge("close", { n: 1 }, { modalId });
    await expect(host.callBridge("close", { n: 2 }, { modalId })).resolves.toBe(
      true
    );
    release();
    await expect(firstClose).resolves.toBe(true);
    await expect(host.callBridge("close", { n: 3 }, { modalId })).resolves.toBe(
      true
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith({ n: 1 });
  });

  it("runs view.onClose hooks before the opener's onClose", async () => {
    const host = makeHost();
    const order: string[] = [];
    const modalId = await openModal(host, {
      onClose: () => order.push("opener"),
    });
    await expect(
      host.callBridge("onClose", () => order.push("hook"), { modalId })
    ).resolves.toBe(true);
    await host.callBridge("close", undefined, { modalId });
    expect(order).toEqual(["hook", "opener"]);
  });

  it("logs a throwing hook or onClose and still closes", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const host = makeHost();
    const modalId = await openModal(host, {
      onClose: () => {
        throw new Error("opener");
      },
    });
    await host.callBridge(
      "onClose",
      () => {
        throw new Error("hook");
      },
      { modalId }
    );
    await expect(
      host.callBridge("close", undefined, { modalId })
    ).resolves.toBe(true);
    expect(dialogs()).toHaveLength(0);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("unsubscribes the modal's event subscriptions when it closes", async () => {
    const host = makeHost();
    const modalId = await openModal(host);
    const seen: unknown[] = [];
    await host.callBridge(
      "on",
      { event: "ping", callback: (p: unknown) => seen.push(p) },
      { modalId }
    );
    await host.callBridge("emit", { event: "ping", payload: 1 });
    await host.callBridge("close", undefined, { modalId });
    await host.callBridge("emit", { event: "ping", payload: 2 });
    expect(seen).toEqual([1]);
  });

  it("changeWindowTitle updates the title bar; getFrameId names the modal", async () => {
    const host = makeHost();
    const modalId = await openModal(host, { title: "Old" });
    await host.callBridge("changeWindowTitle", "New", { modalId });
    const dialog = dialogs()[0];
    const title = document.getElementById(
      dialog?.getAttribute("aria-labelledby") ?? ""
    );
    expect(title?.textContent).toBe("New");
    expect(await host.callBridge("getFrameId", undefined, { modalId })).toBe(
      `forge-offline-${modalId}`
    );
  });

  it("keeps the top frame's close/submit/onClose at false", async () => {
    const host = makeHost();
    await openModal(host);
    expect(await host.callBridge("close")).toBe(false);
    expect(await host.callBridge("submit")).toBe(false);
    expect(await host.callBridge("onClose", () => {})).toBe(false);
    expect(dialogs()).toHaveLength(1);
  });
});

describe("Escape and backdrop clicks", () => {
  it("Escape closes the topmost modal only", async () => {
    const host = makeHost();
    const onClose = vi.fn();
    await openModal(host, { onClose: () => onClose("first") });
    await openModal(host, { onClose: () => onClose("second") });
    pressEscape();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith("second"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialogs()).toHaveLength(1);
  });

  it("Escape is ignored with closeOnEscape: false or when consumed", async () => {
    const host = makeHost();
    await openModal(host, { closeOnEscape: false });
    pressEscape();
    await openModal(host);
    const consumed = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    consumed.preventDefault();
    document.dispatchEvent(consumed);
    await Promise.resolve();
    expect(dialogs()).toHaveLength(2);
  });

  it("a backdrop click closes it unless closeOnOverlayClick is false", async () => {
    const host = makeHost();
    const onClose = vi.fn();
    const locked = await openModal(host, { closeOnOverlayClick: false });
    backdrop(locked).click();
    expect(dialogs()).toHaveLength(1);

    const open = await openModal(host, { onClose });
    // Clicks inside the dialog don't count.
    backdrop(open).querySelector<HTMLElement>('[role="dialog"]')!.click();
    expect(dialogs()).toHaveLength(2);
    backdrop(open).click();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith(undefined));
    expect(dialogs()).toHaveLength(1);
  });
});

describe("installOfflineHost in a modal frame", () => {
  const frameSearch =
    "?theme=dark&forgeOfflineFrame=modal&forgeOfflineModalId=modal-1";

  const makeParent = (mode: OfflineColorMode = "dark") => {
    const listeners = new Set<(m: OfflineColorMode) => void>();
    const parentHost = {
      callBridge: vi.fn(async (op: string) => `parent:${op}`),
      theme: {
        getTheme: () => mode,
        getColorMode: () => mode,
        enable: vi.fn(),
        setTheme: vi.fn(async (next: OfflineColorMode) => {
          mode = next;
          listeners.forEach((l) => l(next));
        }),
        onThemeChange: (cb: (m: OfflineColorMode) => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
      modals: { requestEscape: vi.fn() },
    } as unknown as OfflineHost & {
      callBridge: ReturnType<typeof vi.fn>;
      modals: { requestEscape: ReturnType<typeof vi.fn> };
    };
    return { parentHost, listeners };
  };

  const childHost = () => ({ callBridge: vi.fn() }) as unknown as OfflineHost;

  const installChild = (parent: unknown, search = frameSearch) => {
    const own = childHost();
    installOfflineHost(
      own,
      makeEnv({ search: () => search, parent: () => parent })
    );
    return own;
  };

  it("forwards ops to the parent's host with the modal id", async () => {
    const { parentHost } = makeParent();
    const own = installChild({ __forgeOfflineHost: parentHost });
    const bridge = g.__bridge!;
    const cases: Array<[string, unknown]> = [
      ["getContext", undefined],
      ["close", { state: 1 }],
      ["invoke", { functionKey: "loadData", payload: {} }],
      ["emit", { event: "ping", payload: 1 }],
    ];
    for (const [op, payload] of cases) {
      await expect(bridge.callBridge(op, payload)).resolves.toBe(
        `parent:${op}`
      );
      expect(parentHost.callBridge).toHaveBeenLastCalledWith(op, payload, {
        modalId: "modal-1",
      });
    }
    expect(own.callBridge).not.toHaveBeenCalled();
    expect(g.__forgeOfflineHost?.theme).toBe(parentHost.theme);
  });

  it("applies the parent's theme locally and follows its changes", async () => {
    const { parentHost, listeners } = makeParent("dark");
    installChild({ __forgeOfflineHost: parentHost });
    await g.__bridge!.callBridge("enableTheming");
    expect(mockedSetGlobalTheme).toHaveBeenCalledWith({ colorMode: "dark" });
    expect(parentHost.callBridge).not.toHaveBeenCalled();

    await parentHost.theme!.setTheme("light");
    await vi.waitFor(() =>
      expect(mockedSetGlobalTheme).toHaveBeenLastCalledWith({
        colorMode: "light",
      })
    );
    // Enabling again doesn't subscribe twice.
    await g.__bridge!.callBridge("enableTheming");
    expect(listeners.size).toBe(1);
    // Leaving the page drops the subscription.
    window.dispatchEvent(new Event("pagehide"));
    expect(listeners.size).toBe(0);
  });

  it("keeps createHistory and refresh local", async () => {
    const { parentHost } = makeParent();
    installChild({ __forgeOfflineHost: parentHost });
    const history = (await g.__bridge!.callBridge("createHistory")) as {
      location: { pathname: string };
    };
    expect(history.location.pathname).toBe("/x");
    await expect(g.__bridge!.callBridge("refresh")).resolves.toBe(true);
    expect(parentHost.callBridge).not.toHaveBeenCalled();
  });

  it("asks the parent to close on an unconsumed Escape in the frame", () => {
    const { parentHost } = makeParent();
    installChild({ __forgeOfflineHost: parentHost });
    pressEscape();
    expect(parentHost.modals.requestEscape).toHaveBeenCalledWith("modal-1");
  });

  it("installs the given host without the params or a reachable parent", () => {
    const { parentHost } = makeParent();
    const plain = installChild(
      { __forgeOfflineHost: parentHost },
      "?theme=dark"
    );
    expect(g.__forgeOfflineHost).toBe(plain);

    const orphan = installChild(null);
    expect(g.__forgeOfflineHost).toBe(orphan);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("no parent offline host is reachable")
    );

    const crossOrigin = {
      get __forgeOfflineHost() {
        throw new DOMException("Blocked", "SecurityError");
      },
    };
    const isolated = installChild(crossOrigin);
    expect(g.__forgeOfflineHost).toBe(isolated);
  });
});

describe("a modal frame against a real parent host", () => {
  it("round-trips getContext and close through the proxy", async () => {
    const parentHost = makeHost();
    const onClose = vi.fn();
    const modalId = await openModal(parentHost, {
      context: { view: "confirm_board_data_deletion" },
      onClose,
    });
    installOfflineHost(
      { callBridge: vi.fn() },
      makeEnv({
        search: () => `?forgeOfflineFrame=modal&forgeOfflineModalId=${modalId}`,
        parent: () => ({ __forgeOfflineHost: parentHost }),
      })
    );
    const bridge = g.__bridge!;
    await expect(bridge.callBridge("getContext")).resolves.toMatchObject({
      extension: { modal: { view: "confirm_board_data_deletion" } },
    });
    await expect(bridge.callBridge("close", { id: 7 })).resolves.toBe(true);
    expect(onClose).toHaveBeenCalledWith({ id: 7 });
    expect(dialogs()).toHaveLength(0);
  });
});
