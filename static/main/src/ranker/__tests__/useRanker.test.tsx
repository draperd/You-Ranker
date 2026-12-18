import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ForgeClientProvider } from "../../forge";
import { JiraApiError, type SearchResult } from "../../jira";
import { createFakeForgeClient } from "../../test-support/fakeForgeClient";
import { DEFAULT_SETTINGS } from "../settings";
import { useJiraApi, useRanker } from "../useRanker";
import { fakeJira, issue, memoryStorage } from "./fakes";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const inOrder = [
  issue({ key: "A-2", category: "done" }),
  issue({ key: "A-1", category: "new" }),
];
const outOfOrder = [
  issue({ key: "A-1", category: "new" }),
  issue({ key: "A-2", category: "done" }),
];

function setup() {
  const jira = fakeJira({ issues: outOfOrder });
  const storage = memoryStorage();
  const hook = renderHook(() => useRanker({ jira, storage }));
  return { jira, ...hook };
}

describe("useRanker", () => {
  it("goes idle → running(phase) → preview", async () => {
    const { jira, result } = setup();
    expect(result.current.state).toEqual({ status: "idle" });

    const search = deferred<SearchResult>();
    jira.searchIssues.mockImplementationOnce(() => search.promise);
    let done!: Promise<void>;
    act(() => {
      done = result.current.run("project = A", DEFAULT_SETTINGS);
    });
    expect(result.current.state).toEqual({
      status: "running",
      phase: "metadata",
    });
    await waitFor(() =>
      expect(result.current.state).toEqual({
        status: "running",
        phase: "search",
      })
    );

    await act(async () => {
      search.resolve({ issues: outOfOrder, truncated: false });
      await done;
    });
    const { state } = result.current;
    expect(state.status).toBe("preview");
    if (state.status !== "preview") throw new Error("no preview");
    expect(state.model.after).toEqual(["A-2", "A-1"]);
    expect(state.model.stats.moved).toBe(1);
    expect(jira.searchIssues).toHaveBeenCalledWith(
      "project = A",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("aborts the previous run when a new one starts", async () => {
    const { jira, result } = setup();
    const first = deferred<SearchResult>();
    jira.searchIssues.mockImplementationOnce(() => first.promise);
    jira.searchIssues.mockImplementationOnce(async () => ({
      issues: inOrder,
      truncated: false,
    }));

    let firstDone!: Promise<void>;
    act(() => {
      firstDone = result.current.run("first", DEFAULT_SETTINGS);
    });
    await waitFor(() => expect(jira.searchIssues).toHaveBeenCalledTimes(1));
    await act(() => result.current.run("second", DEFAULT_SETTINGS));
    expect(result.current.state).toMatchObject({ status: "preview" });

    const firstSignal = jira.searchIssues.mock.calls[0]?.[1]?.signal;
    expect(firstSignal?.aborted).toBe(true);
    await act(async () => {
      first.resolve({ issues: outOfOrder, truncated: false });
      await firstDone;
    });
    // Still the second run's preview: the first never touches the state.
    const { state } = result.current;
    if (state.status !== "preview") throw new Error("no preview");
    expect(state.model.stats.moved).toBe(0);
  });

  it("describes a failed run", async () => {
    const { jira, result } = setup();
    jira.getIssueLinkTypes.mockRejectedValueOnce(
      new JiraApiError("nope", 403, "/rest/api/3/issueLinkType")
    );
    await act(() => result.current.run("project = A", DEFAULT_SETTINGS));
    expect(result.current.state).toEqual({
      status: "error",
      error: expect.objectContaining({ title: "Jira refused access" }),
    });
  });

  it("goes back to idle on an abort it didn't ask for", async () => {
    const { jira, result } = setup();
    jira.searchIssues.mockRejectedValueOnce(
      new DOMException("Aborted", "AbortError")
    );
    await act(() => result.current.run("project = A", DEFAULT_SETTINGS));
    expect(result.current.state).toEqual({ status: "idle" });
  });

  it("cancels the current run", async () => {
    const { jira, result } = setup();
    const search = deferred<SearchResult>();
    jira.searchIssues.mockImplementationOnce(() => search.promise);
    let done!: Promise<void>;
    act(() => {
      done = result.current.run("project = A", DEFAULT_SETTINGS);
    });
    await waitFor(() => expect(jira.searchIssues).toHaveBeenCalled());
    act(() => result.current.cancel());
    expect(result.current.state).toEqual({ status: "idle" });

    await act(async () => {
      search.resolve({ issues: outOfOrder, truncated: false });
      await done;
    });
    expect(result.current.state).toEqual({ status: "idle" });
    expect(jira.searchIssues.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("ignores cancel with no run going", async () => {
    const { result } = setup();
    await act(() => result.current.run("project = A", DEFAULT_SETTINGS));
    act(() => result.current.cancel());
    expect(result.current.state).toMatchObject({ status: "preview" });
  });

  it("aborts the run on unmount", async () => {
    const { jira, result, unmount } = setup();
    const search = deferred<SearchResult>();
    jira.searchIssues.mockImplementationOnce(() => search.promise);
    let done!: Promise<void>;
    act(() => {
      done = result.current.run("project = A", DEFAULT_SETTINGS);
    });
    await waitFor(() => expect(jira.searchIssues).toHaveBeenCalled());
    unmount();
    expect(jira.searchIssues.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    search.resolve({ issues: outOfOrder, truncated: false });
    await done;
  });
});

describe("useJiraApi", () => {
  it("wraps the client's requestJira, memoised", async () => {
    const { client } = createFakeForgeClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <ForgeClientProvider client={client}>{children}</ForgeClientProvider>
    );
    const { result, rerender } = renderHook(() => useJiraApi(), { wrapper });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    // The fake client answers 404 to everything.
    await expect(result.current.getIssueLinkTypes()).rejects.toBeInstanceOf(
      JiraApiError
    );
    expect(client.requestJira).toHaveBeenCalledWith(
      "/rest/api/3/issueLinkType",
      expect.objectContaining({ method: "GET" })
    );
  });
});

describe("useRanker preview retention", () => {
  it("keeps the jql and settings the preview was run with", async () => {
    const { result } = setup();
    await act(() => result.current.run("project = A", DEFAULT_SETTINGS));
    expect(result.current.state).toMatchObject({
      status: "preview",
      model: expect.anything(),
      jql: "project = A",
      settings: DEFAULT_SETTINGS,
    });
  });

  it("adopts a re-run model as the preview", async () => {
    const { result } = setup();
    await act(() => result.current.run("project = A", DEFAULT_SETTINGS));
    const first = result.current.state;
    if (first.status !== "preview") throw new Error("no preview");
    act(() => result.current.adopt(first.model, "other jql", DEFAULT_SETTINGS));
    expect(result.current.state).toMatchObject({
      status: "preview",
      jql: "other jql",
    });
  });
});
