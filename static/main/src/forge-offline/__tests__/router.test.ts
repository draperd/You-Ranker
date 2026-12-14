import { createKnobController } from "../knobs";
import { createRouter, offlineError, offlineResponse } from "../router";
import type { FetchProductPayload } from "../router";
import type { OfflineRequest, OfflineRoute } from "../types";

const context = { extension: { project: { id: 1 } } };

const call = (
  routes: OfflineRoute[],
  restPath: string,
  init: FetchProductPayload["fetchRequestInit"] = { headers: [] },
  product = "jira"
) =>
  createRouter(routes, { context })({
    product,
    restPath,
    fetchRequestInit: init,
  });

// Captures what the matched handler received.
const capture = (path: string, extra: Partial<OfflineRoute> = {}) => {
  const seen: OfflineRequest[] = [];
  const route: OfflineRoute = {
    path,
    handler: (req) => {
      seen.push(req);
      return { ok: true };
    },
    ...extra,
  };
  return { route, seen };
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("route matching", () => {
  it("matches path patterns and captures decoded params", async () => {
    const { route, seen } = capture("/rest/agile/1.0/board/:boardId/sprint");
    const result = await call([route], "/rest/agile/1.0/board/12/sprint");
    expect(result.status).toBe(200);
    expect(seen[0]?.params).toEqual({ boardId: "12" });
    expect(seen[0]?.path).toBe("/rest/agile/1.0/board/12/sprint");
    expect(seen[0]?.context).toEqual(context);

    await call([route], "/rest/agile/1.0/board/a%20b/sprint");
    expect(seen[1]?.params).toEqual({ boardId: "a b" });
  });

  it("needs the same number of segments", async () => {
    const { route } = capture("/rest/agile/1.0/board");
    expect((await call([route], "/rest/agile/1.0/board/1")).status).toBe(404);
    expect((await call([route], "/rest/agile/1.0")).status).toBe(404);
  });

  it("uses the first matching route", async () => {
    const routes: OfflineRoute[] = [
      { path: "/rest/api/3/field/:id", handler: () => "first" },
      { path: "/rest/api/3/field/search", handler: () => "second" },
    ];
    const result = await call(routes, "/rest/api/3/field/search");
    expect(JSON.parse(result.body ?? "")).toBe("first");
  });

  it("treats a method mismatch as no match", async () => {
    const { route, seen } = capture("/rest/api/3/issue", { method: "POST" });
    const result = await call([route], "/rest/api/3/issue");
    expect(result.status).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it("matches the product, defaulting to jira", async () => {
    const { route } = capture("/wiki/api/v2/pages", { product: "confluence" });
    expect((await call([route], "/wiki/api/v2/pages")).status).toBe(404);
    expect(
      (await call([route], "/wiki/api/v2/pages", undefined, "confluence"))
        .status
    ).toBe(200);
  });
});

describe("the request", () => {
  it("parses the query, including repeated keys and a raw query", async () => {
    const { route, seen } = capture("/rest/agile/1.0/board/:id/issue");
    await call(
      [route],
      "/rest/agile/1.0/board/1/issue?fields=a,b&accountId=x&accountId=y&Sprint IS NOT EMPTY AND Sprint in (1,2)"
    );
    const req = seen[0];
    expect(req?.method).toBe("GET");
    expect(req?.query.get("fields")).toBe("a,b");
    expect(req?.query.getAll("accountId")).toEqual(["x", "y"]);
    expect(req?.rawQuery).toBe(
      "fields=a,b&accountId=x&accountId=y&Sprint IS NOT EMPTY AND Sprint in (1,2)"
    );
    expect(req?.body).toBeNull();
  });

  it("parses a JSON body and lower-cases header names", async () => {
    const { route, seen } = capture("/rest/api/3/issue", { method: "POST" });
    await call([route], "/rest/api/3/issue", {
      method: "post",
      body: JSON.stringify({ a: 1 }),
      headers: [
        ["Content-Type", "application/json"],
        ["X-Atlassian-Token", "no-check"],
      ],
    });
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.body).toEqual({ a: 1 });
    expect(seen[0]?.headers).toEqual({
      "content-type": "application/json",
      "x-atlassian-token": "no-check",
    });
  });

  it("passes a non-JSON body through as a string", async () => {
    const { route, seen } = capture("/x", { method: "PUT" });
    await call([route], "/x", {
      method: "PUT",
      body: "plain",
      headers: [["content-type", "text/plain"]],
    });
    expect(seen[0]?.body).toBe("plain");
  });

  it("answers 400 for malformed JSON", async () => {
    const { route, seen } = capture("/x", { method: "PUT" });
    const result = await call([route], "/x", {
      method: "PUT",
      body: "{nope",
      headers: [["content-type", "application/json"]],
    });
    expect(result.status).toBe(400);
    expect(seen).toHaveLength(0);
  });
});

describe("the response", () => {
  it("turns plain data into 200 JSON", async () => {
    const result = await call(
      [{ path: "/a", handler: () => ({ status: "plain data" }) }],
      "/a"
    );
    expect(result).toEqual({
      status: 200,
      statusText: "OK",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "plain data" }),
    });
  });

  it("honours offlineResponse's status and headers", async () => {
    const result = await call(
      [
        {
          path: "/a",
          handler: async () =>
            offlineResponse({
              status: 201,
              body: { id: 1 },
              headers: { "X-Thing": "yes" },
            }),
        },
      ],
      "/a"
    );
    expect(result).toEqual({
      status: 201,
      statusText: "Created",
      headers: { "content-type": "application/json", "x-thing": "yes" },
      body: '{"id":1}',
    });
  });

  it("sends no body for a 204", async () => {
    const result = await call(
      [
        {
          path: "/a",
          handler: () => offlineResponse({ status: 204, body: {} }),
        },
      ],
      "/a"
    );
    expect(result.status).toBe(204);
    expect(result.statusText).toBe("No Content");
    expect(result.body).toBeUndefined();
  });

  it("sends no body for undefined", async () => {
    const result = await call([{ path: "/a", handler: () => undefined }], "/a");
    expect(result.status).toBe(200);
    expect(result.body).toBeUndefined();
  });

  it("turns offlineError into a Jira-style error", async () => {
    const routes: OfflineRoute[] = [
      {
        path: "/a",
        handler: () => {
          throw offlineError(403);
        },
      },
      {
        path: "/b",
        handler: () => {
          throw offlineError(400, { errorMessages: [], errors: { f: "bad" } });
        },
      },
    ];
    const a = await call(routes, "/a");
    expect(a.status).toBe(403);
    expect(a.statusText).toBe("Forbidden");
    expect(JSON.parse(a.body ?? "")).toEqual({
      errorMessages: ["Forbidden"],
      errors: {},
    });
    const b = await call(routes, "/b");
    expect(b.status).toBe(400);
    expect(JSON.parse(b.body ?? "")).toEqual({
      errorMessages: [],
      errors: { f: "bad" },
    });
  });

  it("answers 500 when a handler throws", async () => {
    const result = await call(
      [
        {
          path: "/a",
          handler: () => {
            throw new Error("boom");
          },
        },
      ],
      "/a"
    );
    expect(result.status).toBe(500);
    expect(result.statusText).toBe("Internal Server Error");
    expect(JSON.parse(result.body ?? "")).toEqual({
      errorMessages: ["Error: boom"],
      errors: {},
    });
    expect(console.error).toHaveBeenCalled();
  });
});

describe("unknown routes", () => {
  it("answer 404 and warn once per method and path", async () => {
    const router = createRouter([], { context });
    const get = (restPath: string) =>
      router({ product: "jira", restPath, fetchRequestInit: { headers: [] } });

    const first = await get("/rest/api/3/xyz?a=1");
    await get("/rest/api/3/xyz?a=2");
    expect(first.status).toBe(404);
    expect(JSON.parse(first.body ?? "")).toEqual({
      errorMessages: ["[forge-offline] No mock for GET /rest/api/3/xyz"],
      errors: {},
    });
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      "[forge-offline] No mock for GET /rest/api/3/xyz"
    );

    await get("/rest/api/3/other");
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it("keep their warnings per router", async () => {
    const payload = { restPath: "/nope", fetchRequestInit: { headers: [] } };
    await createRouter([])(payload);
    await createRouter([])(payload);
    expect(console.warn).toHaveBeenCalledTimes(2);
  });
});

describe("runtime knobs", () => {
  const payload = { product: "jira", restPath: "/x", fetchRequestInit: {} };
  const routes: OfflineRoute[] = [{ path: "/x", handler: () => ({ ok: 1 }) }];

  it("reads getKnobs on every request", async () => {
    const knobs = createKnobController();
    const router = createRouter(routes, {
      context,
      getKnobs: () => knobs.get(),
    });
    expect((await router(payload)).status).toBe(200);
    knobs.setFailures(["503:/x"]);
    expect((await router(payload)).status).toBe(503);
    knobs.clearFailures();
    expect((await router(payload)).status).toBe(200);
  });

  it("still accepts fixed knobs", async () => {
    const router = createRouter(routes, {
      context,
      knobs: { failures: [{ status: 429, path: "/x" }] },
    });
    expect((await router(payload)).status).toBe(429);
  });
});
