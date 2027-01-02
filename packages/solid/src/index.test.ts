import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import {
  controlledStore,
  failed,
  loading,
  ready,
  type Item,
  type ItemsSnapshot,
} from "@minnowdb/adapter-conformance";
import { createComponent, getNextElement, hydrate, insert, render, template } from "@solidjs/web";
import {
  createMemo,
  createRenderEffect,
  createSignal,
  Errored,
  flush,
  onCleanup,
  type Accessor,
} from "solid-js";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { useLiveQuery, useLiveSelector } from "./index.js";
import { failOnConsole, served, servedMarkup } from "./testing.test.fixture.js";

failOnConsole();

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.unstubAllGlobals();
});

const names = (snapshot: ItemsSnapshot) => snapshot.rows.map((row) => row.name).join();

/** Mounts a component that shows `setup`'s text, and returns its element. */
function mount(setup: () => Accessor<string>): HTMLElement {
  const root = document.createElement("div");
  disposers.push(
    render(() => createComponent(() => createMemo(setup()) as unknown as string, {}), root),
  );
  flush();
  return root;
}

describe("the source", () => {
  it("reads a live query made from a signal, and closes it when the signal makes another", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
      await db.execute("INSERT INTO items VALUES (1, 'first'), (2, 'second')");
      const [id, setId] = createSignal(1);
      const root = mount(() => {
        const items = useLiveQuery(
          () => {
            const store = db.liveQuery<Item>("SELECT id, name FROM items WHERE id = ?", [id()]);
            onCleanup(() => void store.close());
            return store;
          },
          { staleWhileRevalidate: true },
        );
        return () =>
          items()
            .rows.map((row) => row.name)
            .join();
      });
      await vi.waitFor(() => {
        expect(root.textContent).toBe("first");
      });
      setId(2);
      flush();
      expect(root.textContent).toBe("first");
      await vi.waitFor(() => {
        expect(root.textContent).toBe("second");
      });
      await db.execute("UPDATE items SET name = 'renamed' WHERE id = 2");
      await vi.waitFor(() => {
        expect(root.textContent).toBe("renamed");
      });
    } finally {
      await db.close();
    }
  });

  it("keeps one subscription to an async-iterable store, and never iterates it", () => {
    const items = controlledStore(ready("a"));
    const iterate = vi.fn();
    const store = { ...items.store, [Symbol.asyncIterator]: iterate };
    const root = mount(() => {
      const snapshot = useLiveQuery(store);
      return () => names(snapshot());
    });
    expect(root.textContent).toBe("a");
    expect(iterate).not.toHaveBeenCalled();
    expect(items.subscriptions()).toBe(1);
  });

  it("keeps its subscription when the function returns the same store again", () => {
    const items = controlledStore(ready("a"));
    const [version, setVersion] = createSignal(0);
    mount(() => {
      const snapshot = useLiveQuery(() => {
        version();
        return items.store;
      });
      return () => names(snapshot());
    });
    setVersion(1);
    flush();
    expect(items.subscriptions()).toBe(1);
  });
});

describe("updates", () => {
  it("shows a snapshot that arrived before the subscription, and notified nobody", () => {
    let snapshot = loading();
    const root = mount(() => {
      const items = useLiveQuery({
        getSnapshot: () => snapshot,
        subscribe: () => {
          snapshot = ready("early");
          return () => undefined;
        },
      });
      return () => names(items());
    });
    expect(root.textContent).toBe("early");
  });

  it("renders once for several publishes before a flush", () => {
    const items = controlledStore(ready("a"));
    const shown: string[] = [];
    mount(() => {
      const snapshot = useLiveQuery(items.store);
      createRenderEffect(
        () => names(snapshot()),
        (text) => {
          shown.push(text);
        },
      );
      return () => "";
    });
    items.publish(ready("b"));
    items.publish(ready("c"));
    expect(shown).toEqual(["a"]);
    flush();
    expect(shown).toEqual(["a", "c"]);
  });

  it("accepts a publish from a component that is being created", () => {
    const items = controlledStore(ready("a"));
    const [open, setOpen] = createSignal(false);
    const root = mount(() => {
      const snapshot = useLiveQuery(items.store);
      const child = createMemo(() => {
        if (open()) items.publish(ready("b"));
      });
      return () => {
        child();
        return names(snapshot());
      };
    });
    setOpen(true);
    flush();
    expect(root.textContent).toBe("b");
  });

  it("keeps the last ready rows when an error comes before the next load", () => {
    const items = controlledStore(ready("a"));
    const [keep, setKeep] = createSignal(true);
    const root = mount(() => {
      const snapshot = useLiveQuery(items.store, {
        get staleWhileRevalidate() {
          return keep();
        },
      });
      return () => `${snapshot().status}: ${names(snapshot())}`;
    });
    items.publish(failed());
    flush();
    expect(root.textContent).toBe("error: ");
    items.publish(loading());
    flush();
    expect(root.textContent).toBe("ready: a");
    setKeep(false);
    flush();
    expect(root.textContent).toBe("loading: ");
  });

  it("selects again when a signal the selector reads changes", () => {
    const items = controlledStore(ready("a", "b"));
    const [id, setId] = createSignal(1);
    const root = mount(() => {
      const name = useLiveSelector(items.store, {
        select: ({ rows }) => rows.find((row) => row.id === id())?.name,
      });
      return () => name() ?? "none";
    });
    expect(root.textContent).toBe("a");
    setId(2);
    flush();
    expect(root.textContent).toBe("b");
    expect(items.subscriptions()).toBe(1);
  });

  it("compares again when a signal the comparer reads changes", () => {
    const items = controlledStore(ready("a"));
    const [loose, setLoose] = createSignal(true);
    const root = mount(() => {
      const text = useLiveSelector(items.store, {
        select: names,
        get isEqual() {
          return loose() ? () => true : Object.is;
        },
      });
      return text;
    });
    items.publish(ready("b"));
    flush();
    expect(root.textContent).toBe("a");
    setLoose(false);
    flush();
    expect(root.textContent).toBe("b");
  });

  it("returns an async value as it is, and never iterates or awaits it", () => {
    const iterate = vi.fn();
    const then = vi.fn();
    const snapshot = { [Symbol.asyncIterator]: iterate };
    const selection = { then };
    const store = { getSnapshot: () => snapshot, subscribe: () => () => undefined };
    const root = mount(() => {
      const whole = useLiveQuery(store, { staleWhileRevalidate: true });
      const part = useLiveSelector(store, { select: () => selection });
      return () => String(whole() === snapshot && part() === selection);
    });
    expect(root.textContent).toBe("true");
    expect(iterate).not.toHaveBeenCalled();
    expect(then).not.toHaveBeenCalled();
  });
});

describe("a store that is already closed", () => {
  it("shows ClientClosedError in the nearest <Errored>", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      const store = db.liveQuery("SELECT 1 AS one");
      await store.close();
      const root = mount(
        () =>
          createComponent(Errored, {
            fallback: (error: Accessor<unknown>) => (error() as { code: string }).code,
            get children() {
              const snapshot = useLiveQuery(store);
              return createMemo(() => snapshot().status) as unknown as string;
            },
          }) as unknown as Accessor<string>,
      );
      expect(root.textContent).toBe("MINNOW_CLIENT_CLOSED");
    } finally {
      await db.close();
    }
  });
});

describe("hydration", () => {
  it("claims the server's markup, then follows the store", () => {
    const items = controlledStore(served);
    const root = document.createElement("div");
    root.innerHTML = servedMarkup;
    const element = root.firstElementChild;
    // What Solid's hydration script leaves on the page.
    vi.stubGlobal("_$HY", { events: [], completed: new WeakSet(), r: {}, fe: () => undefined });
    const paragraph = template("<p>");
    function View() {
      const snapshot = useLiveQuery(items.store);
      const p = getNextElement(paragraph);
      insert(p, () => `${snapshot().status}: ${names(snapshot())}`);
      return p;
    }
    disposers.push(hydrate(() => createComponent(View, {}), root));
    flush();
    expect(root.firstElementChild).toBe(element);
    expect(root.textContent).toBe("ready: served");
    expect(items.subscriptions()).toBe(1);
    items.publish(ready("live"));
    flush();
    expect(root.firstElementChild).toBe(element);
    expect(root.textContent).toBe("ready: live");
  });
});

it("infers the snapshot from the store, and the selection from the selector", () => {
  const typecheck = (db: MinnowDatabase) => {
    const live = db.liveQuery<Item>("SELECT id, name FROM items");
    const snapshot = useLiveQuery(live)();
    expectTypeOf(snapshot).toEqualTypeOf<ReturnType<typeof live.getSnapshot>>();
    if (snapshot.status === "ready") expectTypeOf(snapshot.rows).toEqualTypeOf<readonly Item[]>();
    if (snapshot.status === "error") expectTypeOf(snapshot.error).not.toBeAny();
    expectTypeOf(useLiveQuery(() => live)).toEqualTypeOf(useLiveQuery(live));
    const count = useLiveSelector(() => live, {
      select: ({ rows }) => rows.length,
      isEqual: (previous, next) => previous === next,
    });
    expectTypeOf(count).toEqualTypeOf<Accessor<number>>();
  };
  expectTypeOf(typecheck).toBeFunction();
});
