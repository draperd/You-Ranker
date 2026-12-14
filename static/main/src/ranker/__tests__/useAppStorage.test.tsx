import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { ForgeClientProvider, type FullContext } from "../../forge";
import { createFakeForgeClient } from "../../test-support/fakeForgeClient";
import { DEFAULT_SETTINGS } from "../settings";
import { useAppStorage } from "../useAppStorage";

const context = {
  cloudId: "c1",
  accountId: "a1",
  extension: { type: "jira:globalPage" },
} as unknown as FullContext;

describe("useAppStorage", () => {
  it("keeps presets and settings behind the resolver, memoised", async () => {
    const { client } = createFakeForgeClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ForgeClientProvider client={client}>{children}</ForgeClientProvider>
    );
    const { result, rerender } = renderHook(() => useAppStorage(context), {
      wrapper,
    });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);

    expect(await result.current.settings.get()).toEqual(DEFAULT_SETTINGS);
    const presets = await result.current.presets.list();
    expect(presets.map((p) => p.name)).toContain("My open sprints");
    expect(client.invoke).toHaveBeenCalledWith("getUserDocument");
  });
});
