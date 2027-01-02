import Alpine from "alpinejs";
import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import {
  controlledStore,
  failed,
  loading,
  ready,
  type Item,
  type ItemsSnapshot,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createLiveQuery,
  createLiveSelector,
  minnowPlugin,
  type LiveExternalStore,
  type LiveValue,
} from "./index.js";

Alpine.plugin(minnowPlugin);
Alpine.start();

const settle = async () => {
  await Alpine.nextTick();
};

let components = 0;

/** Mounts markup whose `view` component is `data`, and returns its root element. */
function mount<T extends object>(markup: string, data: () => T & ThisType<T & Alpine.Magics<T>>) {
  const name = `component${String((components += 1))}`;
  Alpine.data(name, data);
  const host = document.createElement("div");
  host.innerHTML = markup.replace("view", name);
  const root = host.firstElementChild as HTMLElement;
  // Inserted unseen, because Alpine 3.13 would initialize it a second time on its own.
  Alpine.mutateDom(() => {
    document.body.append(host);
  });
  Alpine.initTree(host);
  return root;
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  await settle();
});

/** A store written as a class, whose methods need their own `this`. */
class ClassStore {
  #snapshot = ready("a");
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

const closed = (): ItemsStore => ({
  getSnapshot: () => loading(),
  subscribe: () => {
    throw Object.assign(new Error("Live store is closed"), { code: "MINNOW_CLIENT_CLOSED" });
  },
});

describe("x-data", () => {
  it("hands out the snapshot, its rows, and a selection without proxies", async () => {
    const snapshot = ready("a", "b");
    const items = controlledStore(snapshot);
    const names = ["a", "b"];
    const root = mount(`<div x-data="view"></div>`, () => ({
      live: createLiveQuery(items.store),
      names: createLiveSelector(items.store, { select: () => names }),
      destroy() {
        this.live.destroy();
        this.names.destroy();
      },
    }));
    const data = Alpine.$data(root) as {
      live: LiveValue<ItemsSnapshot>;
      names: LiveValue<string[]>;
    };
    expect(data.live.value).toBe(snapshot);
    expect(data.live.value.rows[0]).toBe(snapshot.rows[0]);
    expect(data.names.value).toBe(names);
    root.remove();
    await settle();
    expect(items.subscribers()).toBe(0);
  });

  it("reads a store that x-data proxied", async () => {
    const store = new ClassStore();
    const root = mount(`<div x-data="view" x-text="live.value.rows[0].name"></div>`, () => ({
      store,
      live: undefined as LiveValue<ItemsSnapshot> | undefined,
      init() {
        this.live = createLiveQuery(this.store);
      },
      destroy() {
        this.live?.destroy();
      },
    }));
    expect(root.textContent).toBe("a");
    store.publish(ready("b"));
    await settle();
    expect(root.textContent).toBe("b");
  });

  it("can be the component itself, which Alpine then destroys", async () => {
    const items = controlledStore(ready("a"));
    const root = mount(`<div x-data="view"><p x-text="value.rows.length"></p></div>`, () =>
      createLiveQuery(items.store),
    );
    expect(root.textContent).toBe("1");
    items.publish(ready("a", "b"));
    await settle();
    expect(root.textContent).toBe("2");
    root.remove();
    await settle();
    expect(items.subscribers()).toBe(0);
  });

  it("keeps one subscription when its element moves", async () => {
    const items = controlledStore(ready("a"));
    const root = mount(`<div x-data="view"><p x-text="value.rows[0].name"></p></div>`, () =>
      createLiveQuery(items.store),
    );
    const target = document.createElement("section");
    document.body.append(target);
    target.append(root);
    await settle();
    expect(items.subscribers()).toBe(1);
    items.publish(ready("moved"));
    await settle();
    expect(root.textContent).toBe("moved");
  });

  it("calls a $watch callback for each new value", async () => {
    const items = controlledStore(ready("a"));
    const seen: unknown[] = [];
    mount(`<div x-data="view"></div>`, () => ({
      live: createLiveQuery(items.store),
      init() {
        this.$watch("live.value", (next: unknown) => seen.push(next));
        this.$watch("live.value.rows.length", (next: unknown) => seen.push(next));
      },
      destroy() {
        this.live.destroy();
      },
    }));
    await settle();
    expect(seen).toEqual([]);
    const next = ready("a", "b");
    items.publish(next);
    await settle();
    expect(seen).toEqual([next, 2]);
    expect(seen[0]).toBe(next);
  });

  // `x-for` itself proxies a row that is not frozen. Minnow freezes the rows of a keyed query.
  it("lists the rows of a real keyed query without proxies", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
      await db.execute("INSERT INTO items VALUES (1, 'first')");
      const store = db.liveQuery<Item>("SELECT id, name FROM items ORDER BY id", [], {
        key: "id",
      });
      const rows = new Set<unknown>();
      const watched: string[] = [];
      const root = mount(
        `<ul x-data="view"><template x-for="row in live.value.rows" :key="row.id"><li x-text="show(row)"></li></template></ul>`,
        () => ({
          live: createLiveQuery(store),
          init() {
            this.$watch("live.value", (next: ItemsSnapshot) => watched.push(next.status));
          },
          show(row: Item) {
            rows.add(row);
            return row.name;
          },
          destroy() {
            this.live.destroy();
          },
        }),
      );
      const names = () => Array.from(root.querySelectorAll("li"), (item) => item.textContent);
      await vi.waitFor(() => {
        expect(names()).toEqual(["first"]);
      });
      await db.execute("INSERT INTO items VALUES (2, 'second')");
      await vi.waitFor(() => {
        expect(names()).toEqual(["first", "second"]);
      });
      expect(watched).toContain("ready");
      for (const row of store.getSnapshot().rows) expect(rows).toContain(row);
      root.remove();
      await settle();
      await store.close();
    } finally {
      await db.close();
    }
  });
});

describe("Alpine state", () => {
  it("selects again when state that select reads changes, even in a reader that ran first", async () => {
    const items = controlledStore(loading());
    const root = mount(`<div x-data="view" x-text="id + name?.value"></div>`, () => ({
      id: 1,
      name: undefined as LiveValue<string | undefined> | undefined,
      init() {
        this.name = createLiveSelector(items.store, {
          // `id` is first read once rows arrive, so the expression follows it before this does.
          select: ({ status, rows }) =>
            status === "ready" ? rows.find((row) => row.id === this.id)?.name : "",
        });
      },
      destroy() {
        this.name?.destroy();
      },
    }));
    items.publish(ready("a", "b"));
    await settle();
    expect(root.textContent).toBe("1a");
    (Alpine.$data(root) as { id: number }).id = 2;
    await settle();
    expect(root.textContent).toBe("2b");
  });

  it("runs the source again only when state that it reads changes", async () => {
    const stores = [controlledStore(ready("a")), controlledStore(ready("b"))] as const;
    const state = Alpine.reactive({ page: 0, suffix: "!" });
    const source = vi.fn(() => (state.page < 2 ? stores[0] : stores[1]).store);
    const live = createLiveSelector(source, {
      select: (snapshot) => `${snapshot.rows[0]?.name ?? ""}${state.suffix}`,
    });
    stores[0].publish(ready("c"));
    state.suffix = "?";
    await settle();
    expect(live.value).toBe("c?");
    expect(source).toHaveBeenCalledTimes(1);
    state.page = 1;
    await settle();
    expect(source).toHaveBeenCalledTimes(2);
    expect(stores[0].subscriptions()).toBe(1);
    state.page = 2;
    await settle();
    expect(live.value).toBe("b?");
    live.destroy();
  });

  it("subscribes nothing to an effect that creates a live query", async () => {
    const items = controlledStore(ready("a"));
    const state = Alpine.reactive({ name: "a" });
    const created: Array<LiveValue<unknown>> = [];
    const effect = Alpine.effect(() => {
      const select = () => state.name;
      created.push(createLiveSelector(() => items.store, { select }));
    });
    items.publish(ready("b"));
    state.name = "b";
    await settle();
    expect(created.map((live) => live.value)).toEqual(["b"]);
    Alpine.release(effect);
    created[0]?.destroy();
  });
});

it("reads a snapshot that subscribing replaced without telling the listener", () => {
  let snapshot = loading();
  const live = createLiveQuery({
    getSnapshot: () => snapshot,
    subscribe: () => {
      snapshot = ready("a");
      return () => undefined;
    },
  });
  expect(live.value).toBe(snapshot);
  live.destroy();
});

describe("destroy", () => {
  it("unsubscribes once, keeps the last value, and may be called twice", async () => {
    const stop = vi.fn();
    const snapshot = ready("a");
    let publish: () => void = () => undefined;
    const getSnapshot = vi.fn(() => snapshot);
    const live = createLiveQuery({
      getSnapshot,
      subscribe: (listener) => {
        publish = listener;
        return stop;
      },
    });
    live.destroy();
    live.destroy();
    expect(stop).toHaveBeenCalledOnce();
    getSnapshot.mockClear();
    publish();
    await settle();
    expect(getSnapshot).not.toHaveBeenCalled();
    expect(live.value).toBe(snapshot);
  });

  it.each(["source", "unsubscribe", "select"])(
    "leaves no subscription when a swap's %s calls it",
    async (caller) => {
      const state = Alpine.reactive({ swapped: false });
      const destroyIn = (place: string) => {
        if (caller === place && state.swapped) live.destroy();
      };
      const second = controlledStore(loading(), (self) => {
        self.publish(ready("b", "c"));
      });
      const stop = vi.fn(() => {
        destroyIn("unsubscribe");
      });
      const first: ItemsStore = { getSnapshot: () => ready("a"), subscribe: () => stop };
      const live = createLiveSelector(
        () => {
          const next = state.swapped ? second.store : first;
          destroyIn("source");
          return next;
        },
        {
          select: ({ rows }) => {
            if (rows[0]?.name === "b") destroyIn("select");
            return rows.length;
          },
        },
      );
      state.swapped = true;
      await settle();
      expect(stop).toHaveBeenCalledOnce();
      expect(second.subscriptions()).toBe(caller === "select" ? 1 : 0);
      expect(second.subscribers()).toBe(0);
      expect(live.value).toBe(1);
    },
  );

  it("stops a selection that Alpine had already queued", async () => {
    const state = Alpine.reactive({ id: 1 });
    const select = vi.fn(() => state.id);
    const live = createLiveSelector(controlledStore(ready("a")).store, { select });
    select.mockClear();
    state.id = 2;
    live.destroy();
    await settle();
    expect(select).not.toHaveBeenCalled();
  });
});

describe("errors", () => {
  it("throws to the caller when the store is closed, and leaves no effect behind", async () => {
    const state = Alpine.reactive({ store: closed() });
    const source = vi.fn(() => state.store);
    expect(() => createLiveQuery(source)).toThrow(
      expect.objectContaining({ code: "MINNOW_CLIENT_CLOSED" }),
    );
    const select = () => {
      throw new Error("The closed store has no rows");
    };
    expect(() => createLiveSelector(closed(), { select })).toThrow(
      expect.objectContaining({ code: "MINNOW_CLIENT_CLOSED" }),
    );
    const items = controlledStore(ready("a"));
    state.store = items.store;
    await settle();
    expect(source).toHaveBeenCalledOnce();
    expect(items.subscriptions()).toBe(0);
  });

  it("unsubscribes when the first selection throws", () => {
    const items = controlledStore(ready("a"));
    const select = () => {
      throw new Error("no selection");
    };
    expect(() => createLiveSelector(items.store, { select })).toThrow("no selection");
    expect(items.subscribers()).toBe(0);
  });

  it("gives a component's closed store to Alpine's error handler", () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue(undefined);
    vi.useFakeTimers();
    mount(`<div x-data="view"></div>`, () => ({
      live: undefined as LiveValue<ItemsSnapshot> | undefined,
      init() {
        this.live = createLiveQuery(closed());
      },
    }));
    expect(warn.mock.calls[0]?.[0]).toContain("Live store is closed");
    expect(() => vi.runAllTimers()).toThrow(
      expect.objectContaining({ code: "MINNOW_CLIENT_CLOSED" }),
    );
  });

  it("reports a swap to a closed store, and the page's other effects still run", async () => {
    const items = controlledStore(ready("a"));
    const state = Alpine.reactive({ store: items.store });
    const live = createLiveQuery(() => state.store);
    vi.useFakeTimers();
    state.store = closed();
    await Promise.resolve();
    expect(() => vi.runAllTimers()).toThrow(
      expect.objectContaining({ code: "MINNOW_CLIENT_CLOSED" }),
    );
    vi.useRealTimers();
    expect(live.value.status).toBe("loading");
    expect(items.subscribers()).toBe(0);
    const next = failed();
    items.publish(next);
    state.store = items.store;
    await settle();
    expect(live.value).toBe(next);
    live.destroy();
  });

  it("reports a later selection that throws, and keeps the previous one", () => {
    const items = controlledStore(ready("a"));
    const live = createLiveSelector(items.store, {
      select: ({ rows }) => {
        if (rows.length === 0) throw new Error("no rows");
        return rows.length;
      },
    });
    vi.useFakeTimers();
    items.publish(ready());
    expect(() => vi.runAllTimers()).toThrow("no rows");
    expect(live.value).toBe(1);
    items.publish(ready("a", "b"));
    expect(live.value).toBe(2);
    live.destroy();
  });
});

describe("the page's Alpine", () => {
  const page = globalThis as { Alpine?: unknown };

  afterEach(() => {
    delete page.Alpine;
  });

  // A fresh copy of the adapter, which no plugin call has reached.
  const load = () => {
    vi.resetModules();
    return import("./index.js");
  };

  it("is the one given to the plugin, before window.Alpine", async () => {
    const adapter = await load();
    page.Alpine = {};
    Alpine.plugin(adapter.minnowPlugin);
    const live = adapter.createLiveQuery(controlledStore(ready("a")).store);
    expect(live.value.rows).toHaveLength(1);
    live.destroy();
  });

  it("holds no effect after destroy", async () => {
    const adapter = await load();
    const running = new Set<() => void>();
    adapter.minnowPlugin({
      reactive: Alpine.reactive,
      raw: Alpine.raw,
      effect: (run) => {
        const runner = Alpine.effect(run);
        running.add(runner);
        return runner;
      },
      release: (runner) => running.delete(runner),
    });
    const live = adapter.createLiveQuery(controlledStore(ready("a")).store);
    expect(running.size).toBeGreaterThan(0);
    live.destroy();
    expect(running.size).toBe(0);
  });

  it("is window.Alpine without the plugin, and an error without either", async () => {
    const adapter = await load();
    const { store } = controlledStore(ready("a"));
    expect(() => adapter.createLiveQuery(store)).toThrow("Alpine.plugin(minnowPlugin)");
    page.Alpine = Alpine;
    const live = adapter.createLiveQuery(store);
    expect(live.value.rows).toHaveLength(1);
    live.destroy();
  });
});

it("infers the snapshot and the selection", () => {
  type Snapshot =
    | { readonly status: "loading"; readonly rows: readonly [] }
    | { readonly status: "ready"; readonly rows: readonly Item[]; readonly version: number };
  const store = {} as LiveExternalStore<Snapshot>;
  const query = () => createLiveQuery(store);
  const followed = () => createLiveQuery(() => store, { staleWhileRevalidate: true });
  const selected = () =>
    createLiveSelector(store, {
      select: (snapshot) => {
        expectTypeOf(snapshot).toEqualTypeOf<Snapshot>();
        return snapshot.status === "ready" ? snapshot.version : null;
      },
      isEqual: (previous, next) => previous === next,
    });
  expectTypeOf(query).returns.toEqualTypeOf<LiveValue<Snapshot>>();
  expectTypeOf(followed).returns.toEqualTypeOf<LiveValue<Snapshot>>();
  expectTypeOf(selected).returns.toEqualTypeOf<LiveValue<number | null>>();
  expectTypeOf(minnowPlugin).toExtend<Alpine.PluginCallback>();
});
