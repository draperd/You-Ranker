import {
  createKnobController,
  createOfflineHost,
  createOfflineInvoke,
} from "..";
import type { OfflineResolver } from "..";

const context = {
  extension: { project: { id: 42 } },
  accountId: "user-1",
  cloudId: "cloud-1",
};

const makeInvoke = (
  resolvers: Record<string, OfflineResolver>,
  resolverContext?: Record<string, unknown>
) =>
  createOfflineInvoke({
    resolvers,
    getContext: () => context,
    resolverContext,
  });

describe("createOfflineInvoke", () => {
  it("passes { payload, context } to the handler", async () => {
    const handler = vi.fn(() => "ok");
    const invoke = makeInvoke({ fn: handler });
    expect(await invoke({ functionKey: "fn", payload: { a: 1 } })).toBe("ok");
    expect(handler).toHaveBeenCalledWith({
      payload: { a: 1 },
      context: expect.objectContaining({ extension: { project: { id: 42 } } }),
    });
  });

  it("defaults the payload to {}", async () => {
    const handler = vi.fn(() => null);
    const invoke = makeInvoke({ fn: handler });
    await invoke({ functionKey: "fn" });
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ payload: {} })
    );
  });

  it("adds the fields @forge/resolver adds to the context", async () => {
    const handler = vi.fn(
      (req: { context: Record<string, unknown> }) => req.context
    );
    const invoke = makeInvoke({ fn: handler });
    expect(await invoke({ functionKey: "fn" })).toEqual({
      ...context,
      accountId: "user-1",
      installContext: "ari:cloud:jira::site/cloud-1",
    });
  });

  it("lets resolverContext add and override context fields", async () => {
    const invoke = makeInvoke(
      { fn: ({ context }) => context },
      { accountId: "other", license: { isActive: true } }
    );
    expect(await invoke({ functionKey: "fn" })).toMatchObject({
      accountId: "other",
      license: { isActive: true },
      extension: { project: { id: 42 } },
    });
  });

  it("reads the context at call time", async () => {
    const config = {
      context: { accountId: "a" } as Record<string, unknown>,
      routes: [],
      resolvers: {
        fn: ({ context }: { context: Record<string, unknown> }) =>
          context.accountId,
      },
    };
    const host = createOfflineHost(config);
    config.context = { accountId: "b" };
    expect(await host.callBridge("invoke", { functionKey: "fn" })).toBe("b");
  });

  it("passes a copy of the payload", async () => {
    const invoke = makeInvoke({
      fn: ({ payload }) => {
        (payload as { list: number[] }).list.push(2);
        return payload;
      },
    });
    const payload = { list: [1] };
    expect(await invoke({ functionKey: "fn", payload })).toEqual({
      list: [1, 2],
    });
    expect(payload).toEqual({ list: [1] });
  });

  it("JSON-sanitises object results", async () => {
    const date = new Date("2024-01-02T03:04:05.000Z");
    const invoke = makeInvoke({
      date: () => ({ date, skip: undefined }),
      none: () => undefined,
      text: () => "plain",
      nul: () => null,
    });
    expect(await invoke({ functionKey: "date" })).toEqual({
      date: "2024-01-02T03:04:05.000Z",
    });
    expect(await invoke({ functionKey: "none" })).toBeUndefined();
    expect(await invoke({ functionKey: "text" })).toBe("plain");
    expect(await invoke({ functionKey: "nul" })).toBeNull();
  });

  it("rejects an unknown function key like @forge/resolver", async () => {
    const invoke = makeInvoke({});
    await expect(invoke({ functionKey: "x" })).rejects.toThrow(
      "Resolver has no definition for 'x'."
    );
    await expect(invoke({ functionKey: "toString" })).rejects.toThrow(
      /Resolver has no definition/
    );
  });

  it("propagates a handler's error", async () => {
    const invoke = makeInvoke({
      fn: async () => {
        throw new Error("Invalid storage key: nope");
      },
    });
    await expect(invoke({ functionKey: "fn" })).rejects.toThrow(
      /Invalid storage key/
    );
  });
});

describe("invoke failure injection", () => {
  it("rejects an injected key without calling its resolver", async () => {
    const knobs = createKnobController({ invokeFailures: ["saveData"] });
    const saveData = vi.fn(() => "saved");
    const loadData = vi.fn(() => "data");
    const invoke = createOfflineInvoke({
      resolvers: { saveData, loadData },
      getContext: () => context,
      isFailing: (key) => knobs.get().invokeFailures.includes(key),
    });
    await expect(invoke({ functionKey: "saveData" })).rejects.toThrow(
      "[forge-offline] Injected failure for invoke saveData"
    );
    expect(saveData).not.toHaveBeenCalled();
    expect(await invoke({ functionKey: "loadData" })).toBe("data");

    knobs.clearFailures();
    expect(await invoke({ functionKey: "saveData" })).toBe("saved");
    expect(saveData).toHaveBeenCalledTimes(1);
  });

  it("is unchanged without isFailing", async () => {
    const invoke = makeInvoke({ saveData: () => "saved" });
    expect(await invoke({ functionKey: "saveData" })).toBe("saved");
    await expect(invoke({ functionKey: "nope" })).rejects.toThrow(
      "Resolver has no definition for 'nope'."
    );
  });
});
