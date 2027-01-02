import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import { describe, expect, it, vi } from "vitest";
import type { AdapterHarness, AdapterView, ServerHarness } from "./harness.js";
import {
  controlledStore,
  failed,
  loading,
  ready,
  type Item,
  type ItemsSnapshot,
  type ItemsStore,
} from "./store.js";

interface ContractCase {
  readonly name: string;
  readonly run: (harness: AdapterHarness) => Promise<void>;
}

/** Mounts, settles, runs the body, and unmounts even when the body fails. */
async function withView(
  mounting: AdapterView | Promise<AdapterView>,
  body: (view: AdapterView) => Promise<void>,
): Promise<void> {
  const view = await mounting;
  try {
    await view.settle();
    await body(view);
  } finally {
    await view.unmount();
  }
}

const count = (snapshot: ItemsSnapshot) => snapshot.rows.length;
const names = (snapshot: ItemsSnapshot) => snapshot.rows.map((row) => row.name);

/**
 * What every adapter promises, whatever its framework calls it. Each case stands alone, so a
 * broken adapter fails the cases that name its fault.
 */
export const adapterCases: readonly ContractCase[] = [
  {
    name: "renders the store's own snapshot object, and each one that replaces it",
    run: async (harness) => {
      const first = loading();
      const items = controlledStore(first);
      await withView(harness.query(items.store, {}), async (view) => {
        expect(view.value()).toBe(first);
        for (const next of [ready("a"), ready("a", "b"), failed()]) {
          items.publish(next);
          await view.settle();
          expect(view.value()).toBe(next);
        }
      });
    },
  },
  {
    name: "opens one subscription and closes it on unmount",
    run: async (harness) => {
      const items = controlledStore(ready("a"));
      await withView(harness.query(items.store, {}), async (view) => {
        expect(items.subscribers()).toBe(1);
        items.publish(ready("b"));
        await view.settle();
        expect(items.subscriptions()).toBe(1);
      });
      await vi.waitFor(() => {
        expect(items.subscribers()).toBe(0);
      });
    },
  },
  {
    name: "renders a snapshot published while it subscribes",
    run: async (harness) => {
      const late = ready("late");
      const items = controlledStore(loading());
      const store: ItemsStore = {
        getSnapshot: items.store.getSnapshot,
        subscribe: (listener) => {
          // Before the listener is added, so only a second read can see it.
          items.publish(late);
          return items.store.subscribe(listener);
        },
      };
      await withView(harness.query(store, {}), async (view) => {
        expect(view.value()).toBe(late);
      });
    },
  },
  {
    name: "follows a store swap and drops the old store",
    run: async (harness) => {
      const first = controlledStore(ready("first"));
      const second = controlledStore(ready("second"));
      await withView(harness.query(first.store, {}), async (view) => {
        await view.swap(second.store);
        await view.settle();
        expect(view.value()).toBe(second.store.getSnapshot());
        await vi.waitFor(() => {
          expect([first.subscribers(), second.subscribers()]).toEqual([0, 1]);
        });
        first.publish(ready("ignored"));
        await view.settle();
        expect(view.value()).toBe(second.store.getSnapshot());
        second.publish(ready("followed"));
        await view.settle();
        expect(view.value()).toBe(second.store.getSnapshot());
      });
      await vi.waitFor(() => {
        expect(second.subscribers()).toBe(0);
      });
    },
  },
  {
    name: "renders a new store's loading snapshot unless told to keep the old rows",
    run: async (harness) => {
      const first = controlledStore(ready("first"));
      const second = controlledStore(loading());
      await withView(harness.query(first.store, {}), async (view) => {
        await view.swap(second.store);
        await view.settle();
        expect(view.value()).toBe(second.store.getSnapshot());
      });
    },
  },
  {
    name: "staleWhileRevalidate keeps the last ready snapshot while a new store loads",
    run: async (harness) => {
      const first = controlledStore(ready("first"));
      const second = controlledStore(loading());
      await withView(harness.query(first.store, { staleWhileRevalidate: true }), async (view) => {
        const kept = ready("kept");
        first.publish(kept);
        await view.settle();
        await view.swap(second.store);
        await view.settle();
        expect(view.value()).toBe(kept);
        const fresh = ready("fresh");
        second.publish(fresh);
        await view.settle();
        expect(view.value()).toBe(fresh);
      });
    },
  },
  {
    name: "staleWhileRevalidate shows an error and never keeps one",
    run: async (harness) => {
      const first = controlledStore(failed());
      const second = controlledStore(loading());
      await withView(harness.query(first.store, { staleWhileRevalidate: true }), async (view) => {
        expect(view.value()).toBe(first.store.getSnapshot());
        await view.swap(second.store);
        await view.settle();
        expect(view.value()).toBe(second.store.getSnapshot());
        const error = failed();
        second.publish(error);
        await view.settle();
        expect(view.value()).toBe(error);
      });
    },
  },
  {
    name: "a selection renders only when it changes",
    run: async (harness) => {
      const items = controlledStore(ready("a"));
      await withView(harness.selector(items.store, { select: count }), async (view) => {
        expect(view.value()).toBe(1);
        const before = view.renders();
        items.publish(ready("renamed"));
        await view.settle();
        expect(view.renders()).toBe(before);
        items.publish(ready("renamed", "added"));
        await view.settle();
        expect(view.value()).toBe(2);
        expect(view.renders()).toBeGreaterThan(before);
      });
      await vi.waitFor(() => {
        expect(items.subscribers()).toBe(0);
      });
    },
  },
  {
    name: "isEqual decides whether a selection changed, and the previous value stands",
    run: async (harness) => {
      const items = controlledStore(ready("a", "b"));
      const isEqual = (previous: unknown, next: unknown) => String(previous) === String(next);
      await withView(harness.selector(items.store, { select: names, isEqual }), async (view) => {
        const first = view.value();
        const before = view.renders();
        expect(first).toEqual(["a", "b"]);
        items.publish(ready("a", "b"));
        await view.settle();
        expect(view.value()).toBe(first);
        expect(view.renders()).toBe(before);
        // A swap may render, and an equal selection still keeps its identity.
        await view.swap(controlledStore(ready("a", "b")).store);
        await view.settle();
        expect(view.value()).toBe(first);
        await view.swap(items.store);
        items.publish(ready("a", "c"));
        await view.settle();
        expect(view.value()).toEqual(["a", "c"]);
      });
    },
  },
  {
    name: "a selection follows a store swap",
    run: async (harness) => {
      const first = controlledStore(ready("a"));
      const second = controlledStore(ready("a", "b"));
      await withView(harness.selector(first.store, { select: count }), async (view) => {
        await view.swap(second.store);
        await view.settle();
        expect(view.value()).toBe(2);
        await vi.waitFor(() => {
          expect([first.subscribers(), second.subscribers()]).toEqual([0, 1]);
        });
        second.publish(ready());
        await view.settle();
        expect(view.value()).toBe(0);
      });
    },
  },
  {
    name: "renders a real live query, and leaves its store open",
    run: async (harness) => {
      await withItems(async (db, live) => {
        await withView(harness.query(live.store, {}), async (view) => {
          const shown = async () => {
            await view.settle();
            return (view.value() as ItemsSnapshot).rows.map((row) => row.name);
          };
          await vi.waitFor(async () => {
            expect(await shown()).toEqual(["first"]);
          });
          await db.execute("INSERT INTO items VALUES (2, 'second')");
          await vi.waitFor(async () => {
            expect(await shown()).toEqual(["first", "second"]);
          });
        });
        await vi.waitFor(() => {
          expect(live.subscribers()).toBe(0);
        });
        // A closed store refuses a subscriber, so this throws if the adapter closed it.
        live.store.subscribe(() => undefined)();
      });
    },
  },
  {
    name: "unmounts after its store was closed",
    run: async (harness) => {
      await withItems(async (_db, live) => {
        await withView(harness.query(live.store, {}), async () => {
          await live.close();
        });
        await vi.waitFor(() => {
          expect(live.subscribers()).toBe(0);
        });
      });
    },
  },
];

interface LiveItems {
  readonly store: ItemsStore;
  subscribers(): number;
  close(): Promise<void>;
}

/** A database with one row in `items`, and its live query with the open subscriptions counted. */
async function withItems(
  body: (db: MinnowDatabase, live: LiveItems) => Promise<void>,
): Promise<void> {
  const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
  try {
    await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
    await db.execute("INSERT INTO items VALUES (1, 'first')");
    const query = db.liveQuery<Item>("SELECT id, name FROM items ORDER BY id");
    const { subscribe } = query;
    let open = 0;
    // The store itself, not a wrapper: it is also an async iterable, which some frameworks consume.
    const counted: Pick<typeof query, "subscribe"> = {
      subscribe: (listener) => {
        const stop = subscribe(listener);
        open += 1;
        return () => {
          open -= 1;
          stop();
        };
      },
    };
    Object.assign(query, counted);
    await body(db, {
      store: query,
      subscribers: () => open,
      close: () => query.close(),
    });
  } finally {
    await db.close();
  }
}

/** Registers the contract for one adapter. Call it from a test file with a DOM. */
export function describeAdapterContract(harness: AdapterHarness): void {
  describe("adapter contract", () => {
    it.each(adapterCases)("$name", async ({ run }) => {
      await run(harness);
    });
  });
}

/** Registers the server contract. Call it from a `*.server.test.ts` file. */
export function describeServerContract(harness: ServerHarness): void {
  describe("adapter server contract", () => {
    it("renders the snapshot without subscribing", async () => {
      const items = controlledStore(ready("rendered"));
      const markup = await harness.query(items.store);
      expect(markup).toContain("ready");
      expect(markup).toContain("rendered");
      expect(items.subscriptions()).toBe(0);
    });

    it("renders a selection without subscribing", async () => {
      const items = controlledStore(ready("chosen", "other"));
      const markup = await harness.selector(items.store, {
        select: (snapshot) => snapshot.rows[0]?.name ?? "",
      });
      expect(markup).toContain("chosen");
      expect(markup).not.toContain("other");
      expect(items.subscriptions()).toBe(0);
    });
  });
}
