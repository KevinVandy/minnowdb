import {
  controlledStore,
  loading,
  ready,
  type Item,
  type ItemsSnapshot,
} from "@minnowdb/adapter-conformance";
import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import { flushSync, mount, settled, unmount } from "svelte";
import { describe, expect, it, vi } from "vitest";
import Boundary from "./Boundary.test.svelte";
import QueryView from "./QueryView.test.svelte";
import { useLiveQuery, useLiveSelector } from "./index.js";

const names = (snapshot: ItemsSnapshot) => snapshot.rows.map((row) => row.name);

/** Runs `read` in an effect of its own; returns what it read each time, and how to stop it. */
function reader<T>(read: () => T): { readonly seen: T[]; readonly stop: () => void } {
  const seen: T[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      seen.push(read());
    });
  });
  flushSync();
  return { seen, stop };
}

class ClassStore {
  readonly #listeners = new Set<() => void>();
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  getSnapshot() {
    return this.#value;
  }
  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
}

describe("outside an effect", () => {
  it("reads the latest snapshot and selection without subscribing", () => {
    const items = controlledStore(ready("a"));
    const live = useLiveQuery(items.store);
    const selected = useLiveSelector(items.store, { select: names, isEqual: sameNames });
    for (const next of [ready("a"), ready("a", "b")]) {
      items.publish(next);
      expect(live.current).toBe(next);
      const first = selected.current;
      expect(first).toEqual(names(next));
      // A server render reads this way, and may read more than once.
      expect(selected.current).toBe(first);
    }
    expect(items.subscriptions()).toBe(0);
  });

  it("reads a selection as it is now, without disturbing the effects that read it", () => {
    const items = controlledStore(ready("a"));
    const selected = useLiveSelector(items.store, { select: names, isEqual: sameNames });
    const setup = selected.current;
    const { seen, stop } = reader(() => selected.current);
    expect(seen[0]).toBe(setup);

    items.publish(ready("b"));
    expect(selected.current).toEqual(["b"]);
    items.publish(ready("a"));
    flushSync();
    expect(seen).toHaveLength(1);
    expect(selected.current).toBe(setup);

    items.publish(ready("b"));
    const early = selected.current;
    flushSync();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(early);
    stop();
  });
});

describe("subscriptions", () => {
  it("shares one among the readers of a result, until the last one stops", async () => {
    const items = controlledStore(ready("a"));
    const live = useLiveQuery(items.store);
    const first = reader(() => live.current);
    const second = reader(() => live.current);
    expect(items.subscriptions()).toBe(1);
    first.stop();
    await settled();
    expect(items.subscribers()).toBe(1);
    items.publish(ready("b"));
    flushSync();
    expect(second.seen.at(-1)).toBe(items.store.getSnapshot());
    second.stop();
    await settled();
    expect(items.subscribers()).toBe(0);
  });

  it("stays open when one update removes a reader and adds another", async () => {
    const items = controlledStore(ready("a"));
    const live = useLiveQuery(items.store);
    let shown = $state(0);
    const readers = [0, 1].map((index) => reader(() => shown === index && live.current));
    shown = 1;
    flushSync();
    await settled();
    expect(readers[1]?.seen.at(-1)).toBe(items.store.getSnapshot());
    expect([items.subscribers(), items.subscriptions()]).toEqual([1, 1]);
    for (const { stop } of readers) stop();
  });

  it("opens again for a reader that comes later, and shows what it missed", async () => {
    const items = controlledStore(ready("a"));
    const selected = useLiveSelector(items.store, { select: names });
    reader(() => selected.current).stop();
    await settled();
    expect(items.subscribers()).toBe(0);
    items.publish(ready("b"));
    const { seen, stop } = reader(() => selected.current);
    expect(seen).toEqual([["b"]]);
    expect(items.subscribers()).toBe(1);
    stop();
  });

  it("survives a swap away and back in one turn", async () => {
    const first = controlledStore(ready("first"));
    const second = controlledStore(ready("second"));
    let store = $state.raw(first.store);
    const live = useLiveQuery(() => store);
    const { seen, stop } = reader(() => live.current);
    store = second.store;
    flushSync();
    store = first.store;
    flushSync();
    await settled();
    expect([first.subscribers(), second.subscribers()]).toEqual([1, 0]);
    first.publish(ready("again"));
    flushSync();
    expect(seen.at(-1)).toBe(first.store.getSnapshot());
    stop();
  });
});

describe("a source function", () => {
  it("runs once for each change of what it reads, however many readers and publishes", async () => {
    const one = controlledStore(ready("one"));
    const two = controlledStore(ready("two"));
    let items = $state.raw(one);
    let runs = 0;
    const live = useLiveQuery(() => {
      runs += 1;
      // A new object each time, as `db.liveQuery()` returns.
      return { ...items.store };
    });
    expect(live.current).toBe(one.store.getSnapshot());
    expect(live.current).toBe(one.store.getSnapshot());
    const readers = [reader(() => live.current), reader(() => live.current)];
    one.publish(ready("one", "more"));
    flushSync();
    expect([runs, one.subscriptions()]).toEqual([1, 1]);
    items = two;
    flushSync();
    await settled();
    for (const { seen } of readers) expect(seen.at(-1)).toBe(two.store.getSnapshot());
    expect([runs, one.subscribers(), two.subscribers()]).toEqual([2, 0, 1]);
    for (const { stop } of readers) stop();
  });

  it("keeps the subscription when it returns the same store again", async () => {
    let tick = $state(0);
    const items = controlledStore(ready("a"));
    const live = useLiveQuery(() => {
      void tick;
      return items.store;
    });
    const { seen, stop } = reader(() => live.current);
    tick = 1;
    flushSync();
    await settled();
    expect(seen).toHaveLength(1);
    expect(items.subscriptions()).toBe(1);
    stop();
  });
});

describe("options", () => {
  it.each([
    { name: "NaN has not changed", values: [NaN, NaN], updates: 1 },
    { name: "-0 differs from 0", values: [0, -0], updates: 2 },
    { name: "isEqual can refuse the same value", values: [1, 1], isEqual: () => false, updates: 2 },
  ])("only `isEqual` decides: $name", ({ values, updates, isEqual }) => {
    let turn = 0;
    const items = controlledStore(ready("a"));
    const selected = useLiveSelector(items.store, {
      select: () => values[turn],
      ...(isEqual === undefined ? {} : { isEqual }),
    });
    const { seen, stop } = reader(() => selected.current);
    turn = 1;
    items.publish(ready("b"));
    flushSync();
    expect(seen).toEqual(values.slice(0, updates));
    stop();
  });

  it("selects again when reactive state read by `select` changes", () => {
    let index = $state(0);
    const items = controlledStore(ready("a", "b"));
    const selected = useLiveSelector(items.store, {
      select: (snapshot) => snapshot.rows[index]?.name,
    });
    const { seen, stop } = reader(() => selected.current);
    index = 1;
    flushSync();
    expect(seen).toEqual(["a", "b"]);
    expect(items.subscriptions()).toBe(1);
    stop();
  });

  it("follows a reactive `staleWhileRevalidate`, and forgets the rows once it is off", () => {
    const first = controlledStore(ready("first"));
    let store = $state.raw(first.store);
    let keep = $state(true);
    const live = useLiveQuery(() => store, {
      get staleWhileRevalidate() {
        return keep;
      },
    });
    const { seen, stop } = reader(() => live.current);
    const second = controlledStore(loading());
    store = second.store;
    flushSync();
    expect(seen.at(-1)).toBe(first.store.getSnapshot());
    for (const next of [false, true]) {
      keep = next;
      flushSync();
      expect(seen.at(-1)).toBe(second.store.getSnapshot());
    }
    stop();
  });
});

describe("a store instance", () => {
  it("is subscribed to and read as an object, not through loose functions", () => {
    const live = useLiveQuery(new ClassStore("a"));
    const { seen, stop } = reader(() => live.current);
    expect(seen).toEqual(["a"]);
    stop();
  });

  it("from `db.liveQuery()` throws to the error boundary or `mount` once closed", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
      const query = db.liveQuery<Item>("SELECT id, name FROM items");
      const target = document.createElement("div");
      const view = (source: typeof query) => ({
        source: () => source,
        options: {},
        onrender: () => undefined,
      });
      await query.close();

      const closed = { code: "MINNOW_CLIENT_CLOSED" };
      expect(() => {
        mount(QueryView, { target, props: view(query) });
        flushSync();
      }).toThrow(expect.objectContaining(closed));

      const onerror = vi.fn();
      const caught = mount(Boundary, { target, props: { ...view(query), onerror } });
      flushSync();
      expect(onerror.mock.calls[0]?.[0]).toMatchObject(closed);
      expect(target.textContent).toContain("failed");
      await unmount(caught);
    } finally {
      await db.close();
    }
  });
});

function sameNames(previous: readonly string[], next: readonly string[]): boolean {
  return previous.join() === next.join();
}
