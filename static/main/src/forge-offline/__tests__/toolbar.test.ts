// The offline dev toolbar (docs/OFFLINE_MODE.md §3.7, §3.11).
import { setGlobalTheme } from "@atlaskit/tokens/set-global-theme";
import {
  OVERLAY_ROOT_ID,
  TOOLBAR_OPEN_KEY,
  createOfflineHost,
  installOfflineHost,
  mountOfflineToolbar,
} from "..";
import type { OfflineEnv, OfflineHost } from "..";

vi.mock("@atlaskit/tokens/set-global-theme", () => ({
  setGlobalTheme: vi.fn(),
}));

const mockedSetGlobalTheme = vi.mocked(setGlobalTheme);

type G = typeof globalThis & {
  __forgeOffline?: unknown;
  __forgeOfflineHost?: OfflineHost;
};
const g = globalThis as G;

const makeEnv = (overrides: Partial<OfflineEnv> = {}) =>
  ({
    search: () => "?locale=en-GB",
    hash: () => "",
    setHash: vi.fn(),
    origin: () => "http://localhost",
    href: () => "http://localhost/index.html?locale=en-GB&accountId=abc#/x",
    reload: vi.fn(),
    assign: vi.fn(),
    open: vi.fn(),
    document,
    storage: sessionStorage,
    ...overrides,
  }) as unknown as OfflineEnv & {
    reload: ReturnType<typeof vi.fn>;
    assign: ReturnType<typeof vi.fn>;
  };

const makeHost = (env: OfflineEnv = makeEnv()) =>
  createOfflineHost(
    {
      context: { extension: { project: { id: 1 } } },
      routes: [{ path: "/rest/api/3/myself", handler: () => ({}) }],
      resolvers: {
        loadData: () => "data",
        boom: () => {
          throw new Error("kaput");
        },
      },
    },
    env
  );

const toolbars = () =>
  document.querySelectorAll('[data-forge-offline="toolbar"]');
const toggle = () =>
  document.querySelector<HTMLButtonElement>(
    '[data-forge-offline="toolbar-toggle"]'
  )!;
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent === text
  )!;
const opItems = () => [
  ...document.querySelectorAll<HTMLLIElement>(
    'ol[aria-label="Recent bridge ops"] li'
  ),
];

/** Mounts a toolbar for `host` and expands it. */
const mountExpanded = (
  host: OfflineHost,
  env = makeEnv(),
  resetStorage = vi.fn()
) => {
  const toolbar = mountOfflineToolbar(host, env, { resetStorage });
  toggle().click();
  return { toolbar, env, resetStorage };
};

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

describe("installOfflineHost and the toolbar", () => {
  it("mounts exactly one toolbar, even when re-installed", () => {
    installOfflineHost(makeHost(), makeEnv());
    expect(toolbars()).toHaveLength(1);
    installOfflineHost(makeHost(), makeEnv());
    expect(toolbars()).toHaveLength(1);
    const section = toolbars()[0];
    expect(section?.tagName).toBe("SECTION");
    expect(section?.getAttribute("aria-label")).toBe("Forge offline toolbar");
    expect(section?.parentElement?.id).toBe(OVERLAY_ROOT_ID);
  });

  it("is not mounted with ?offlineToolbar=0 or { toolbar: false }", () => {
    installOfflineHost(
      makeHost(),
      makeEnv({ search: () => "?offlineToolbar=0" })
    );
    expect(toolbars()).toHaveLength(0);
    installOfflineHost(makeHost(), makeEnv(), { toolbar: false });
    expect(toolbars()).toHaveLength(0);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it("a re-install without the toolbar removes the previous one", () => {
    installOfflineHost(makeHost(), makeEnv());
    installOfflineHost(makeHost(), makeEnv(), { toolbar: false });
    expect(toolbars()).toHaveLength(0);
  });

  it("is not mounted in a modal frame", () => {
    const parentHost = makeHost();
    installOfflineHost(
      { callBridge: vi.fn() },
      makeEnv({
        search: () => "?forgeOfflineFrame=modal&forgeOfflineModalId=modal-1",
        parent: () => ({ __forgeOfflineHost: parentHost }),
      })
    );
    expect(toolbars()).toHaveLength(0);
    // The frame's hooks reach the parent's op log and reset.
    expect(g.__forgeOfflineHost?.opLog).toBe(parentHost.opLog);
    expect(g.__forgeOfflineHost?.reset).toBe(parentHost.reset);
  });
});

describe("mountOfflineToolbar", () => {
  it("is collapsed by default and remembers when it's expanded", () => {
    const host = makeHost();
    const first = mountOfflineToolbar(host, makeEnv());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('select[aria-label="Theme"]')).toBeNull();
    toggle().click();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('select[aria-label="Theme"]')).not.toBeNull();
    expect(sessionStorage.getItem(TOOLBAR_OPEN_KEY)).toBe("1");
    first.unmount();
    expect(toolbars()).toHaveLength(0);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();

    mountOfflineToolbar(host, makeEnv());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    toggle().click();
    expect(document.querySelector('select[aria-label="Theme"]')).toBeNull();
    expect(sessionStorage.getItem(TOOLBAR_OPEN_KEY)).toBe("0");
  });

  it("the theme select switches the host's theme", async () => {
    const host = makeHost();
    await host.callBridge("enableTheming");
    mountExpanded(host);
    const select = document.querySelector<HTMLSelectElement>(
      'select[aria-label="Theme"]'
    )!;
    expect(select.value).toBe("light");
    select.value = "dark";
    select.dispatchEvent(new Event("change"));
    await vi.waitFor(() =>
      expect(mockedSetGlobalTheme).toHaveBeenLastCalledWith({
        colorMode: "dark",
      })
    );
    expect(host.theme?.getTheme()).toBe("dark");

    // And follows changes made elsewhere (e.g. the console).
    await host.theme?.setTheme("auto");
    expect(select.value).toBe("auto");
  });

  it("'Reset storage' resets and reloads", () => {
    const { env, resetStorage } = mountExpanded(makeHost());
    button("Reset storage").click();
    expect(resetStorage).toHaveBeenCalledTimes(1);
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it("'Apply & reload' writes the context params into the URL", () => {
    const { env } = mountExpanded(makeHost());
    const input = (name: string) =>
      document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    expect(input("locale").value).toBe("en-GB");
    expect(input("ctx.extension.project.id").value).toBe("");
    input("ctx.extension.project.id").value = "10001";
    input("locale").value = "fr-FR";
    input("accountId").value = "";
    button("Apply & reload").click();
    expect(env.assign).toHaveBeenCalledTimes(1);
    const url = String(env.assign.mock.calls[0]?.[0]);
    const params = new URL(url).searchParams;
    expect(params.get("ctx.extension.project.id")).toBe("10001");
    expect(params.get("locale")).toBe("fr-FR");
    expect(params.has("accountId")).toBe(false);
    expect(new URL(url).hash).toBe("#/x");
  });

  it("lists recent ops newest first and flags failures", async () => {
    const host = makeHost();
    mountExpanded(host);
    expect(opItems().map((li) => li.textContent)).toEqual(["No ops yet"]);
    await host.callBridge("invoke", { functionKey: "loadData" });
    await host.callBridge("fetchProduct", { restPath: "/rest/api/3/myself" });
    await expect(
      host.callBridge("invoke", { functionKey: "boom" })
    ).rejects.toThrow("kaput");
    await host.callBridge("fetchProduct", { restPath: "/rest/api/3/nope" });

    const items = opItems();
    expect(items.map((li) => li.textContent)).toEqual([
      "✕ fetchProduct GET /rest/api/3/nope → 404",
      "✕ invoke boom — kaput",
      "fetchProduct GET /rest/api/3/myself → 200",
      "invoke loadData",
    ]);
    expect(items.map((li) => li.getAttribute("data-status"))).toEqual([
      "error",
      "error",
      null,
      null,
    ]);

    button("Clear").click();
    expect(opItems().map((li) => li.textContent)).toEqual(["No ops yet"]);
  });

  it("unmount stops listening to the op log", async () => {
    const host = makeHost();
    const { toolbar } = mountExpanded(host);
    toolbar.unmount();
    await host.callBridge("invoke", { functionKey: "loadData" });
    expect(opItems()).toHaveLength(0);
  });
});
