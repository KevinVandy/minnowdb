import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import {
  controlledStore,
  loading,
  ready,
  type ControlledStore,
  type ItemsSnapshot,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import {
  KeepAlive,
  computed,
  createApp,
  createSSRApp,
  effectScope,
  h,
  isReactive,
  isReadonly,
  nextTick,
  onErrorCaptured,
  reactive,
  readonly,
  ref,
  shallowRef,
  watch,
  type MaybeRefOrGetter,
  type ShallowRef,
} from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { useLiveQuery, useLiveSelector, type LiveExternalStore } from "./index.js";

const names = (snapshot: ItemsSnapshot) => snapshot.rows.map((row) => row.name);

/** Runs a composable in a scope of its own, as code outside a component does. */
function inScope<T>(run: () => T): { readonly result: T; readonly stop: () => void } {
  const scope = effectScope();
  const result = scope.run(run) as T;
  return {
    result,
    stop: () => {
      scope.stop();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("types", () => {
  type Snapshot =
    { readonly status: "loading" } | { readonly status: "ready"; readonly rows: readonly string[] };
  const store = (): LiveExternalStore<Snapshot> => ({
    getSnapshot: () => ({ status: "ready", rows: ["a"] }),
    subscribe: () => () => undefined,
  });

  it("infers the snapshot from every kind of source, and narrows it", () => {
    const { stop } = inScope(() => {
      expectTypeOf(useLiveQuery(store())).toEqualTypeOf<Readonly<ShallowRef<Snapshot>>>();
      expectTypeOf(useLiveQuery(() => store())).toEqualTypeOf<Readonly<ShallowRef<Snapshot>>>();
      expectTypeOf(useLiveQuery(shallowRef(store())).value).toEqualTypeOf<Snapshot>();
      expectTypeOf(useLiveQuery(ref(store())).value).toEqualTypeOf<Snapshot>();
      expectTypeOf(useLiveQuery(computed(store)).value).toEqualTypeOf<Snapshot>();
      const live = useLiveQuery(store());
      if (live.value.status === "ready") {
        expectTypeOf(live.value.rows).toEqualTypeOf<readonly string[]>();
      }
    });
    stop();
  });

  it("infers a selection from select", () => {
    const { stop } = inScope(() => {
      const selected = useLiveSelector(store, {
        select: (snapshot) => (snapshot.status === "ready" ? snapshot.rows.length : null),
        isEqual: (previous, next) => {
          expectTypeOf(previous).toEqualTypeOf<number | null>();
          return previous === next;
        },
      });
      expectTypeOf(selected).toEqualTypeOf<Readonly<ShallowRef<number | null>>>();
    });
    stop();
  });

  it("accepts a real live query, also from a deep ref", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY)");
      await db.execute("INSERT INTO items VALUES (1)");
      // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
      type Row = { readonly id: number };
      const query = db.liveQuery<Row>("SELECT id FROM items");
      const { result, stop } = inScope(() => ({
        direct: useLiveQuery(query),
        deep: useLiveQuery(ref(query)),
      }));
      expectTypeOf(result.direct.value.rows).toEqualTypeOf<readonly Row[]>();
      expectTypeOf(result.deep.value.rows).toEqualTypeOf<readonly Row[]>();
      await vi.waitFor(() => {
        expect(result.direct.value.rows).toEqual([{ id: 1 }]);
      });
      expect(result.deep.value).toBe(query.getSnapshot());
      stop();
      await query.close();
    } finally {
      await db.close();
    }
  });
});

describe("source", () => {
  /** A store whose methods need their real `this`, which a deep proxy is not. */
  class PrivateStore implements ItemsStore {
    #snapshot = ready("first");
    readonly #listeners = new Set<() => void>();
    getSnapshot(): ItemsSnapshot {
      return this.#snapshot;
    }
    subscribe(listener: () => void): () => void {
      this.#listeners.add(listener);
      return () => this.#listeners.delete(listener);
    }
    publish(snapshot: ItemsSnapshot): void {
      this.#snapshot = snapshot;
      for (const listener of this.#listeners) listener();
    }
  }

  it.each<[string, (store: PrivateStore) => MaybeRefOrGetter<ItemsStore>]>([
    ["ref()", (store) => ref(store)],
    ["reactive()", (store) => reactive(store)],
    [
      "a reactive() object",
      (store) => {
        const state = reactive({ store });
        return () => state.store;
      },
    ],
    [
      "a readonly() object",
      (store) => {
        const state = readonly(reactive({ store }));
        return () => state.store;
      },
    ],
  ])("returns the store's own snapshot from a store held in %s", (_name, hold) => {
    const store = new PrivateStore();
    const { result, stop } = inScope(() => useLiveQuery(hold(store)));
    expect(result.value).toBe(store.getSnapshot());
    const next = ready("second");
    store.publish(next);
    expect(result.value).toBe(next);
    expect(isReactive(result.value.rows) || isReadonly(result.value.rows)).toBe(false);
    stop();
  });

  it("asks a source function for one store when several of its inputs change together", async () => {
    const first = ref(1);
    const second = ref(1);
    const made: ControlledStore[] = [];
    const { result, stop } = inScope(() =>
      useLiveQuery(() => {
        const items = controlledStore(ready(`${String(first.value)}-${String(second.value)}`));
        made.push(items);
        return items.store;
      }),
    );
    expect(made).toHaveLength(1);
    first.value = 2;
    second.value = 2;
    await nextTick();
    expect(made).toHaveLength(2);
    expect(names(result.value)).toEqual(["2-2"]);
    expect(made.map((items) => items.subscribers())).toEqual([0, 1]);
    stop();
  });
});

describe("staleWhileRevalidate", () => {
  it("keeps the returning store's own rows, not the other's, when subscribing makes it load", async () => {
    const rows = ready("first");
    const first = controlledStore(loading(), (self) => {
      // A Minnow store that lost its last subscriber holds its rows, and loads again on the next.
      if (self.subscriptions() > 1) self.publish(loading());
    });
    const second = controlledStore(ready("second"));
    const source = shallowRef(first.store);
    const { result, stop } = inScope(() => useLiveQuery(source, { staleWhileRevalidate: true }));
    first.publish(rows);
    source.value = second.store;
    await nextTick();
    source.value = first.store;
    await nextTick();
    expect(first.store.getSnapshot().status).toBe("loading");
    expect(result.value).toBe(rows);
    stop();
  });
});

describe("result", () => {
  it("refuses a write", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const items = controlledStore(ready("a"));
    const { result, stop } = inScope(() => useLiveQuery(items.store));
    (result as { value: ItemsSnapshot }).value = ready("written");
    expect(result.value).toBe(items.store.getSnapshot());
    expect(warn).toHaveBeenCalled();
    // How Pinia tells a getter from state, which it would watch deeply.
    expect(result).toHaveProperty("effect");
    stop();
  });
});

describe("useLiveSelector", () => {
  it("selects again when reactive state that select reads changes", () => {
    const items = controlledStore(ready("a", "b"));
    const index = ref(0);
    const { result, stop } = inScope(() =>
      useLiveSelector(items.store, { select: (snapshot) => snapshot.rows[index.value]?.name }),
    );
    expect(result.value).toBe("a");
    index.value = 1;
    expect(result.value).toBe("b");
    expect(items.subscriptions()).toBe(1);
    stop();
  });

  it("asks isEqual about a selection of undefined too", () => {
    const items = controlledStore(ready());
    const { result, stop } = inScope(() =>
      useLiveSelector(items.store, {
        select: (snapshot) => snapshot.rows[0]?.name,
        isEqual: () => true,
      }),
    );
    expect(result.value).toBeUndefined();
    items.publish(ready("a"));
    expect(result.value).toBeUndefined();
    stop();
  });
});

describe("lifetime", () => {
  it("follows its store in a bare effect scope until the scope stops", () => {
    const items = controlledStore(ready("a"));
    const { result, stop } = inScope(() => useLiveQuery(items.store));
    items.publish(ready("b"));
    expect(names(result.value)).toEqual(["b"]);
    expect(items.subscribers()).toBe(1);
    stop();
    expect(items.subscribers()).toBe(0);
  });

  it("stays live in a component that KeepAlive holds, and stops when it is dropped", async () => {
    const items = controlledStore(ready("a"));
    const shown = ref(true);
    const kept = ref(true);
    const Live = {
      setup() {
        const live = useLiveQuery(items.store);
        return () => h("p", names(live.value));
      },
    };
    const root = document.createElement("div");
    const app = createApp(() =>
      kept.value ? h(KeepAlive, () => (shown.value ? h(Live) : h("i"))) : null,
    );
    app.mount(root);
    shown.value = false;
    await nextTick();
    items.publish(ready("b"));
    await nextTick();
    expect(items.subscribers()).toBe(1);
    shown.value = true;
    await nextTick();
    expect(root.textContent).toBe("b");
    expect(items.subscriptions()).toBe(1);
    shown.value = false;
    await nextTick();
    kept.value = false;
    await nextTick();
    expect(items.subscribers()).toBe(0);
    app.unmount();
  });

  it.each<[string, string, number, ((self: ControlledStore) => void)?]>([
    ["when it first reads the new store", "second", 0],
    [
      "when the new store publishes while it is subscribed to",
      "late",
      1,
      (self) => {
        self.publish(ready("late"));
      },
    ],
  ])(
    "leaves nothing open if a sync watcher stops the scope %s",
    async (_when, last, opened, onSubscribe) => {
      const first = controlledStore(ready("first"));
      const second = controlledStore(ready("second"), onSubscribe);
      const source = shallowRef(first.store);
      const { result, stop } = inScope(() => useLiveQuery(source));
      watch(
        result,
        (snapshot) => {
          if (names(snapshot)[0] === last) stop();
        },
        { flush: "sync" },
      );
      source.value = second.store;
      await nextTick();
      expect(names(result.value)).toEqual([last]);
      expect([first.subscribers(), second.subscribers()]).toEqual([0, 0]);
      expect(second.subscriptions()).toBe(opened);
    },
  );
});

describe("a closed store", () => {
  const closedError = Object.assign(new Error("Live store is closed"), {
    code: "MINNOW_CLIENT_CLOSED",
  });
  const closed: ItemsStore = {
    getSnapshot: () => loading(),
    subscribe: () => {
      throw closedError;
    },
  };

  it("reports a closed live query to onErrorCaptured of a parent, and shows its snapshot", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      const query = db.liveQuery<{ one: number }>("SELECT 1 AS one");
      await query.close();
      const captured: unknown[] = [];
      const Live = {
        setup() {
          const live = useLiveQuery(query);
          return () => h("p", live.value.status);
        },
      };
      const root = document.createElement("div");
      const app = createApp({
        setup() {
          onErrorCaptured((error) => {
            captured.push(error);
            return false;
          });
          return () => h(Live);
        },
      });
      app.mount(root);
      expect(captured).toMatchObject([{ code: "MINNOW_CLIENT_CLOSED" }]);
      expect(root.textContent).toBe(query.getSnapshot().status);
      app.unmount();
    } finally {
      await db.close();
    }
  });

  it("reports to app.config.errorHandler when a swap brings it, and a later store recovers", async () => {
    const first = controlledStore(ready("first"));
    const source = shallowRef<ItemsStore>(first.store);
    const errors: unknown[] = [];
    const root = document.createElement("div");
    const app = createApp({
      setup() {
        const live = useLiveQuery(source);
        return () => h("p", [live.value.status, ...names(live.value)]);
      },
    });
    app.config.errorHandler = (error) => errors.push(error);
    app.mount(root);
    source.value = closed;
    await nextTick();
    expect(errors).toEqual([closedError]);
    expect(root.textContent).toBe("loading");
    expect(first.subscribers()).toBe(0);
    const second = controlledStore(ready("second"));
    source.value = second.store;
    await nextTick();
    expect(root.textContent).toBe("readysecond");
    app.unmount();
    expect(second.subscribers()).toBe(0);
  });
});

describe("hydration", () => {
  it("adopts server markup without a mismatch, then follows the store", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const items = controlledStore(ready("a"));
    const Live = {
      setup() {
        const live = useLiveQuery(items.store);
        return () => h("p", names(live.value).join(" "));
      },
    };
    const root = document.createElement("div");
    // This renders where `window` exists, and must still not subscribe.
    root.innerHTML = await renderToString(createSSRApp(Live));
    expect(items.subscriptions()).toBe(0);
    const paragraph = root.firstChild;
    const app = createSSRApp(Live);
    app.mount(root);
    expect(root.firstChild).toBe(paragraph);
    expect(items.subscribers()).toBe(1);
    items.publish(ready("a", "b"));
    await nextTick();
    expect(paragraph?.textContent).toBe("a b");
    app.unmount();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
