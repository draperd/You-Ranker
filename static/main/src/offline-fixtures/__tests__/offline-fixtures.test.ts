import manifest from "../../../../../manifest.yml?raw";
import { createOfflineHost } from "../../forge-offline";
import type { HostFetchResult, OfflineEnv } from "../../forge-offline";
import app from "..";

// The offline fixtures through the real harness: the module context, the
// mock REST routes (the mock Jira, covered in mock-jira.test.ts) and the
// (absent) resolvers, exactly as `npm run start:offline` serves them.

const host = createOfflineHost(app);

const fetchProduct = (restPath: string) =>
  host.callBridge("fetchProduct", {
    product: "jira",
    restPath,
    fetchRequestInit: { headers: [] },
    isMultipartFormData: false,
  }) as Promise<HostFetchResult>;

/** The scopes listed under manifest.yml `permissions.scopes`. */
function manifestScopes(): string[] {
  const block = manifest.match(/^\s*scopes:\n((?:\s+- .+\n)+)/m)?.[1] ?? "";
  return [...block.matchAll(/- (\S+)/g)].map((match) => match[1] ?? "");
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("getContext", () => {
  it("is the manifest's jira:globalPage module for the offline user", async () => {
    expect(await host.callBridge("getContext")).toMatchObject({
      accountId: "offline-user-1",
      moduleKey: "you-ranker-global-page",
      extension: { type: "jira:globalPage" },
    });
  });

  it("has exactly the manifest's scopes", async () => {
    const context = (await host.callBridge("getContext")) as {
      permissions: { scopes: string[] };
    };
    expect(manifestScopes()).toEqual(["read:jira-work", "write:jira-work"]);
    expect(context.permissions.scopes).toEqual(manifestScopes());
  });

  it("emulates the project page through ?ctx. overrides", async () => {
    sessionStorage.clear();
    const projectHost = createOfflineHost(app, {
      search: () =>
        "?ctx.moduleKey=you-ranker-project-page&ctx.extension.type=jira:projectPage&ctx.extension.project.key=YR&ctx.extension.project.id=10000",
      storage: sessionStorage,
    } as unknown as OfflineEnv);

    expect(await projectHost.callBridge("getContext")).toMatchObject({
      moduleKey: "you-ranker-project-page",
      extension: {
        type: "jira:projectPage",
        project: { key: "YR", id: "10000" },
      },
    });
  });
});

describe("routes", () => {
  it("answers 404 for an unmapped path", async () => {
    const result = await fetchProduct("/rest/api/3/myself");
    expect(result.status).toBe(404);
  });
});

describe("resolvers", () => {
  it("has none, so invoke rejects", async () => {
    await expect(
      host.callBridge("invoke", { functionKey: "anything" })
    ).rejects.toThrow("Resolver has no definition for 'anything'.");
  });
});
