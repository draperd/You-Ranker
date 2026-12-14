import { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { ForgeClientProvider, useForgeClient } from "../ForgeClientProvider";
import type { ForgeClient } from "../ForgeClient";

const fakeClient = {
  requestJira: vi.fn(),
  invoke: vi.fn(),
  view: {},
  createModal: vi.fn(),
} as unknown as ForgeClient;

describe("useForgeClient", () => {
  it("returns the client from the nearest ForgeClientProvider", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ForgeClientProvider client={fakeClient}>{children}</ForgeClientProvider>
    );
    const { result } = renderHook(() => useForgeClient(), { wrapper });
    expect(result.current).toBe(fakeClient);
  });

  it("throws outside a ForgeClientProvider", () => {
    // React and jsdom both report the error thrown during render; keep the
    // test output clean.
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const swallow = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener("error", swallow);
    try {
      expect(() => renderHook(() => useForgeClient())).toThrow(
        /ForgeClientProvider/
      );
    } finally {
      window.removeEventListener("error", swallow);
      consoleError.mockRestore();
    }
  });
});
