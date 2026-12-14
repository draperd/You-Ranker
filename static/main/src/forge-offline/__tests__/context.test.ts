import { createContextResolver, createOfflineHost } from "..";
import type { OfflineEnv } from "..";

const base = {
  accountId: "acc-1",
  locale: "en-US",
  timezone: "UTC",
  extension: { type: "jira:projectPage", project: { id: "10000" } },
};

const envWith = (search: string) => ({ search: () => search });

describe("createContextResolver", () => {
  it("returns the base context by default", () => {
    expect(createContextResolver(base, { env: envWith("") })()).toEqual(base);
  });

  it("applies ?ctx.<path>= overrides as strings", () => {
    const resolve = createContextResolver(base, {
      env: envWith("?ctx.extension.project.id=10001&ctx.extension.board.id=7"),
    });
    expect(resolve().extension).toEqual({
      type: "jira:projectPage",
      project: { id: "10001" },
      board: { id: "7" },
    });
  });

  it("applies the locale, timezone and accountId shorthands", () => {
    const resolve = createContextResolver(base, {
      env: envWith("?locale=fr-FR&timezone=Europe/Paris&accountId=acc-2"),
    });
    expect(resolve()).toMatchObject({
      locale: "fr-FR",
      timezone: "Europe/Paris",
      accountId: "acc-2",
    });
  });

  it("reads the query string at each call", () => {
    let search = "";
    const resolve = createContextResolver(base, {
      env: { search: () => search },
    });
    expect(resolve().locale).toBe("en-US");
    search = "?locale=de-DE";
    expect(resolve().locale).toBe("de-DE");
  });

  it("ignores overrides that could reach Object.prototype", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolve = createContextResolver(base, {
      env: envWith("?ctx.__proto__.polluted=yes&ctx.a..b=1"),
    });
    const context = resolve();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(context).toEqual(base);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("[forge-offline]")
    );
  });

  it("mirrors the colour mode into theme", () => {
    const resolve = createContextResolver(base, {
      env: envWith(""),
      getColorMode: () => "dark",
    });
    expect(resolve().theme).toEqual({ colorMode: "dark" });
  });

  it("returns a fresh copy each time", () => {
    const resolve = createContextResolver(base, { env: envWith("") });
    const first = resolve() as typeof base;
    first.extension.project.id = "mutated";
    expect(resolve()).toEqual(base);
    expect(base.extension.project.id).toBe("10000");
  });
});

describe("getContext on the host", () => {
  it("returns the overridden context with the theme", async () => {
    const env = {
      search: () => "?ctx.extension.project.id=10001",
      storage: sessionStorage,
    } as unknown as OfflineEnv;
    sessionStorage.clear();
    const host = createOfflineHost(
      { context: base, routes: [], resolvers: {} },
      env
    );
    expect(await host.callBridge("getContext")).toEqual({
      ...base,
      extension: { ...base.extension, project: { id: "10001" } },
      theme: { colorMode: "light" },
    });
  });
});
