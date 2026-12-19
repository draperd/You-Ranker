import manifest from "../../../../../manifest.yml?raw";
import { createOfflineHost, resetOfflineStorage } from "../../forge-offline";
import type { HostFetchResult, OfflineEnv } from "../../forge-offline";
import app from "..";

// The offline fixtures through the real harness: the module context, the
// mock REST routes (the mock Jira, covered in mock-jira.test.ts) and the
// resolvers (the real src/userDocuments.ts on the localStorage KVS), exactly
// as `npm run start:offline` serves them.

const host = createOfflineHost(app);

const fetchProduct = (restPath: string) =>
  host.callBridge("fetchProduct", {
    product: "jira",
    restPath,
    fetchRequestInit: { headers: [] },
    isMultipartFormData: false,
  }) as Promise<HostFetchResult>;

const invoke = (functionKey: string, payload?: unknown) =>
  host.callBridge("invoke", { functionKey, payload });

const kvsKey = (accountId: string) =>
  `forge-offline:kvs:you-ranker:v1:user:${accountId}`;

const userDocument = {
  version: 1,
  presets: [],
  lastUsedId: null,
  seededDefaults: ["mine"],
  settings: { maxIssues: 10 },
};

/** The scopes listed under manifest.yml `permissions.scopes`. */
function manifestScopes(): string[] {
  const block = manifest.match(/^\s*scopes:\n((?:\s+- .+\n)+)/m)?.[1] ?? "";
  return [...block.matchAll(/- (\S+)/g)].map((match) => match[1] ?? "");
}

beforeEach(() => {
  localStorage.clear();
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
    expect(manifestScopes()).toEqual([
      "read:jira-work",
      "write:jira-work",
      "write:issue:jira-software",
      "storage:app",
      "read:board-scope.admin:jira-software",
      "read:sprint:jira-software",
      "manage:jira-configuration",
    ]);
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
  it("answers a null document before anything is stored", async () => {
    expect(await invoke("getUserDocument")).toEqual({ document: null });
  });

  it("stores the user document in the localStorage KVS and reads it back", async () => {
    expect(await invoke("putUserDocument", { document: userDocument })).toEqual(
      { ok: true }
    );
    expect(await invoke("getUserDocument")).toEqual({
      document: userDocument,
    });
    expect(localStorage.getItem(kvsKey("offline-user-1"))).not.toBeNull();
  });

  it("keeps the document across a reload", async () => {
    await invoke("putUserDocument", { document: userDocument });
    const reloaded = createOfflineHost(app);
    expect(
      await reloaded.callBridge("invoke", { functionKey: "getUserDocument" })
    ).toEqual({ document: userDocument });
  });

  it("keeps each ?accountId= document separate", async () => {
    sessionStorage.clear();
    const other = createOfflineHost(app, {
      search: () => "?accountId=someone-else",
      storage: sessionStorage,
    } as unknown as OfflineEnv);
    await invoke("putUserDocument", { document: userDocument });
    expect(
      await other.callBridge("invoke", { functionKey: "getUserDocument" })
    ).toEqual({ document: null });
  });

  it("rejects an invalid document", async () => {
    await expect(
      invoke("putUserDocument", { document: { version: 2 } })
    ).rejects.toThrow("Invalid user document");
    expect(await invoke("getUserDocument")).toEqual({ document: null });
  });

  it("rejects an unknown function key", async () => {
    await expect(invoke("nope")).rejects.toThrow(
      "Resolver has no definition for 'nope'."
    );
  });

  it("forgets the document on resetOfflineStorage", async () => {
    await invoke("putUserDocument", { document: userDocument });
    localStorage.setItem("unrelated", "keep me");

    resetOfflineStorage();

    expect(localStorage.getItem(kvsKey("offline-user-1"))).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("keep me");
    expect(await invoke("getUserDocument")).toEqual({ document: null });
  });
});
