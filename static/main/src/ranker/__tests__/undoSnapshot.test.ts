import { createMemoryBackend, type StorageLike } from "../../storage";
import {
  UNDO_SNAPSHOT_KEY,
  createUndoSnapshotStore,
  sameIssueSet,
  sessionBackend,
  type UndoSnapshot,
} from "../undoSnapshot";

const snapshot: UndoSnapshot = {
  version: 1,
  jql: "project = A",
  before: ["A-1", "A-2", "A-3"],
};

function setup(backend: StorageLike = createMemoryBackend()) {
  return {
    store: createUndoSnapshotStore({
      cloudId: "cloud-1",
      accountId: "account-1",
      backend,
    }),
    backend,
  };
}

describe("createUndoSnapshotStore", () => {
  it("starts empty", () => {
    const { store } = setup();
    expect(store.get()).toBeUndefined();
  });

  it("round-trips a snapshot under the namespaced key", () => {
    const { store, backend } = setup();
    store.set(snapshot);
    const key = `you-ranker:v1:cloud-1:account-1:${UNDO_SNAPSHOT_KEY}`;
    expect(backend.getItem(key)).toBe(JSON.stringify(snapshot));
    expect(store.get()).toEqual(snapshot);
  });

  it("namespaces per site and user", () => {
    const backend = createMemoryBackend();
    const a = createUndoSnapshotStore({
      cloudId: "c1",
      accountId: "a1",
      backend,
    });
    const b = createUndoSnapshotStore({
      cloudId: "c2",
      accountId: "a1",
      backend,
    });
    a.set(snapshot);
    expect(b.get()).toBeUndefined();
  });

  it("clear forgets the snapshot", () => {
    const { store } = setup();
    store.set(snapshot);
    store.clear();
    expect(store.get()).toBeUndefined();
    store.clear(); // idempotent
  });

  it("drops a corrupt entry instead of throwing", () => {
    const backend = createMemoryBackend();
    backend.setItem("you-ranker:v1:c:a:" + UNDO_SNAPSHOT_KEY, "{not json");
    const { store } = setup(backend);
    expect(store.get()).toBeUndefined();
  });

  it("drops an invalid shape", () => {
    const backend = createMemoryBackend();
    backend.setItem(
      `you-ranker:v1:cloud-1:account-1:${UNDO_SNAPSHOT_KEY}`,
      JSON.stringify({ version: 2, jql: "x", before: [] })
    );
    const { store } = setup(backend);
    expect(store.get()).toBeUndefined();
  });

  it("keeps everything in memory when the backend is null", () => {
    const store = createUndoSnapshotStore({
      cloudId: "c",
      accountId: "a",
      backend: null,
    });
    store.set(snapshot);
    expect(store.get()).toEqual(snapshot);
  });

  it("uses the page's sessionStorage as the default backend", () => {
    // jsdom provides sessionStorage; the store writes through to it.
    const store = createUndoSnapshotStore({
      cloudId: "c",
      accountId: "a",
      backend: sessionBackend(),
    });
    const key = `you-ranker:v1:c:a:${UNDO_SNAPSHOT_KEY}`;
    window.sessionStorage.removeItem(key);
    store.set(snapshot);
    expect(window.sessionStorage.getItem(key)).toBe(JSON.stringify(snapshot));
    window.sessionStorage.removeItem(key);
  });
});

describe("sameIssueSet", () => {
  it("ignores order", () => {
    expect(sameIssueSet(["A-1", "A-2", "A-3"], ["A-3", "A-1", "A-2"])).toBe(
      true
    );
  });

  it("is false for a different set or size", () => {
    expect(sameIssueSet(["A-1", "A-2"], ["A-1", "A-3"])).toBe(false);
    expect(sameIssueSet(["A-1", "A-2"], ["A-1"])).toBe(false);
    expect(sameIssueSet([], [])).toBe(true);
  });
});
