import { createEventBus } from "..";
import type { OfflineSubscription } from "..";

type Callback = (payload: unknown) => unknown;

describe("createEventBus", () => {
  const subscribe = async (
    bus: ReturnType<typeof createEventBus>,
    op: "on" | "onPublic",
    event: string,
    callback: Callback
  ) => (await bus[op]({ event, callback })) as OfflineSubscription;

  it("calls every subscriber of the emitted event", async () => {
    const bus = createEventBus();
    const a = vi.fn();
    const b = vi.fn();
    const other = vi.fn();
    await subscribe(bus, "on", "ping", a);
    await subscribe(bus, "on", "ping", b);
    await subscribe(bus, "on", "pong", other);

    await bus.emit({ event: "ping", payload: { n: 1 } });
    expect(a).toHaveBeenCalledWith({ n: 1 });
    expect(b).toHaveBeenCalledWith({ n: 1 });
    expect(other).not.toHaveBeenCalled();
  });

  it("stops calling a subscriber after unsubscribe", async () => {
    const bus = createEventBus();
    const callback = vi.fn();
    const subscription = await subscribe(bus, "on", "ping", callback);
    subscription.unsubscribe();
    await bus.emit({ event: "ping", payload: 1 });
    expect(callback).not.toHaveBeenCalled();
  });

  it("emitting an event nobody listens to resolves", async () => {
    await expect(
      createEventBus().emit({ event: "nobody" })
    ).resolves.toBeUndefined();
  });

  it("keeps public events in a separate namespace", async () => {
    const bus = createEventBus();
    const app = vi.fn();
    const pub = vi.fn();
    await subscribe(bus, "on", "ping", app);
    await subscribe(bus, "onPublic", "ping", pub);

    await bus.emitPublic({ event: "ping", payload: "public" });
    expect(pub).toHaveBeenCalledWith("public");
    expect(app).not.toHaveBeenCalled();

    await bus.emit({ event: "ping", payload: "app" });
    expect(app).toHaveBeenCalledWith("app");
    expect(pub).toHaveBeenCalledTimes(1);
  });

  it("logs a throwing subscriber and still calls the others", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const bus = createEventBus();
    const ok = vi.fn();
    await subscribe(bus, "on", "ping", () => {
      throw new Error("boom");
    });
    await subscribe(bus, "on", "ping", ok);
    await bus.emit({ event: "ping" });
    expect(ok).toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/^\[forge-offline\]/),
      expect.any(Error)
    );
    error.mockRestore();
  });
});
