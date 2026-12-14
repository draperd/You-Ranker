import { setGlobalTheme } from "@atlaskit/tokens/set-global-theme";
import {
  THEME_STORAGE_KEY,
  createOfflineHost,
  createThemeController,
  getTheme,
  installOfflineHost,
  onThemeChange,
  setTheme,
} from "..";
import type { OfflineEnv } from "..";

vi.mock("@atlaskit/tokens/set-global-theme", () => ({
  setGlobalTheme: vi.fn(),
}));

const mockedSetGlobalTheme = vi.mocked(setGlobalTheme);

const makeEnv = (search = "", dark = false): OfflineEnv =>
  ({
    search: () => search,
    storage: sessionStorage,
    matchMedia: () => ({ matches: dark }),
  }) as unknown as OfflineEnv;

const config = { context: {}, routes: [], resolvers: {} };

beforeEach(() => {
  sessionStorage.clear();
  mockedSetGlobalTheme.mockResolvedValue(() => {});
});

describe("createThemeController", () => {
  it("defaults to light", async () => {
    const theme = createThemeController(makeEnv());
    await theme.enable();
    expect(theme.getTheme()).toBe("light");
    expect(mockedSetGlobalTheme).toHaveBeenCalledWith({ colorMode: "light" });
  });

  it("takes ?theme=dark over storage and config", async () => {
    sessionStorage.setItem(THEME_STORAGE_KEY, "light");
    const theme = createThemeController(makeEnv("?theme=dark"), {
      colorMode: "light",
    });
    await theme.enable();
    expect(mockedSetGlobalTheme).toHaveBeenCalledWith({ colorMode: "dark" });
  });

  it("falls back to sessionStorage, then config.colorMode", () => {
    expect(
      createThemeController(makeEnv(), { colorMode: "auto" }).getTheme()
    ).toBe("auto");
    sessionStorage.setItem(THEME_STORAGE_KEY, "dark");
    expect(
      createThemeController(makeEnv(), { colorMode: "auto" }).getTheme()
    ).toBe("dark");
  });

  it("warns about and ignores an unknown ?theme=", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(createThemeController(makeEnv("?theme=pink")).getTheme()).toBe(
      "light"
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^\[forge-offline\]/)
    );
    warn.mockRestore();
  });

  it("resolves auto through matchMedia", () => {
    expect(
      createThemeController(makeEnv("?theme=auto", true)).getColorMode()
    ).toBe("dark");
    expect(
      createThemeController(makeEnv("?theme=auto", false)).getColorMode()
    ).toBe("light");
  });

  it("setTheme persists, re-applies, unbinds the old theme and notifies", async () => {
    const unbind = vi.fn();
    mockedSetGlobalTheme.mockResolvedValueOnce(unbind);
    const theme = createThemeController(makeEnv());
    await theme.enable();
    const listener = vi.fn();
    const stop = theme.onThemeChange(listener);

    await theme.setTheme("dark");
    expect(sessionStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(mockedSetGlobalTheme).toHaveBeenLastCalledWith({
      colorMode: "dark",
    });
    expect(unbind).toHaveBeenCalled();
    expect(listener).toHaveBeenCalledWith("dark");

    stop();
    await theme.setTheme("light");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("setTheme before enable stores the mode without applying it", async () => {
    const theme = createThemeController(makeEnv());
    await theme.setTheme("dark");
    expect(mockedSetGlobalTheme).not.toHaveBeenCalled();
    await theme.enable();
    expect(mockedSetGlobalTheme).toHaveBeenCalledWith({ colorMode: "dark" });
  });

  it("setTheme rejects an unknown mode", async () => {
    const theme = createThemeController(makeEnv());
    await expect(theme.setTheme("pink" as "dark")).rejects.toThrow(
      /\[forge-offline\] Unknown theme/
    );
  });
});

describe("theme on the host", () => {
  it("enableTheming applies ?theme=dark and getContext mirrors it", async () => {
    const host = createOfflineHost(config, makeEnv("?theme=dark"));
    await host.callBridge("enableTheming");
    expect(mockedSetGlobalTheme).toHaveBeenCalledWith({ colorMode: "dark" });
    expect(await host.callBridge("getContext")).toEqual({
      theme: { colorMode: "dark" },
    });
  });

  it("module-level setTheme/getTheme/onThemeChange drive the installed host", async () => {
    const host = createOfflineHost(config, makeEnv());
    installOfflineHost(host);
    await host.callBridge("enableTheming");
    const listener = vi.fn();
    const stop = onThemeChange(listener);

    await setTheme("dark");
    expect(getTheme()).toBe("dark");
    expect(listener).toHaveBeenCalledWith("dark");
    expect(await host.callBridge("getContext")).toEqual({
      theme: { colorMode: "dark" },
    });
    const hooks = (globalThis as { __forgeOffline?: Record<string, unknown> })
      .__forgeOffline;
    expect(hooks?.getTheme).toBe(getTheme);
    expect(hooks?.setTheme).toBe(setTheme);
    stop();
  });

  it("module-level helpers throw without a themed host", () => {
    installOfflineHost({ callBridge: async () => undefined });
    expect(() => getTheme()).toThrow(/\[forge-offline\] No offline host/);
  });
});
