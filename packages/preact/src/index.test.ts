import {
  controlledStore,
  loading,
  ready,
  type ItemsSnapshot,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import { Component, h, hydrate, render, type ComponentChild, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from "vitest";
import { useLiveQuery, useLiveSelector, type LiveExternalStore } from "./index.js";

let container: HTMLElement;

beforeEach(() => {
  container = document.createElement("div");
});

afterEach(async () => {
  await act(() => {
    render(null, container);
  });
});

const show = (node: ComponentChild) =>
  act(() => {
    render(node, container);
  });

/** Catches what a commit or a render below it throws. */
class Boundary extends Component<{ readonly children: ComponentChildren }, { caught?: unknown }> {
  override state: { caught?: unknown } = {};
  static override getDerivedStateFromError(caught: unknown) {
    return { caught };
  }
  override render() {
    const { caught } = this.state;
    if (caught === undefined) return this.props.children;
    return (caught as { code?: string }).code ?? (caught as Error).message;
  }
}

describe("useLiveSelector", () => {
  it("selects again when an inline select reads new props or state", async () => {
    const items = controlledStore(ready("a", "b"));
    let setOffset: (offset: number) => void = () => undefined;
    function View(props: { readonly index: number }) {
      const [offset, set] = useState(0);
      setOffset = set;
      return h(
        "p",
        null,
        useLiveSelector(items.store, {
          select: (snapshot) => snapshot.rows[props.index + offset]?.name ?? "none",
        }),
      );
    }
    await show(h(View, { index: 0 }));
    expect(container.textContent).toBe("a");
    await show(h(View, { index: 1 }));
    expect(container.textContent).toBe("b");
    await act(() => {
      setOffset(1);
    });
    expect(container.textContent).toBe("none");
    // The subscription outlives those renders, and a publish uses the newest select.
    await act(() => {
      items.publish(ready("a", "b", "c"));
    });
    expect(container.textContent).toBe("c");
    expect(items.subscriptions()).toBe(1);
  });

  it("renders once per change when an inline select returns a new array each time", async () => {
    const items = controlledStore(ready("a"));
    let renders = 0;
    function View() {
      renders += 1;
      return useLiveSelector(items.store, {
        select: (snapshot) => snapshot.rows.map((row) => row.name),
      }).join();
    }
    await show(h(View, null));
    expect(renders).toBe(1);
    await act(() => {
      items.publish(ready("b"));
    });
    expect(container.textContent).toBe("b");
    expect(renders).toBe(2);
  });

  it("runs a stable select once per snapshot", async () => {
    const items = controlledStore(ready("a"));
    let selects = 0;
    const select = (snapshot: ItemsSnapshot) => {
      selects += 1;
      return snapshot.rows.length;
    };
    const View = () => h("p", null, useLiveSelector(items.store, { select }));
    await show(h(View, null));
    await show(h(View, null));
    expect(selects).toBe(1);
    await act(() => {
      items.publish(ready("a", "b"));
    });
    expect(container.textContent).toBe("2");
    expect(selects).toBe(2);
  });

  it.each([
    ["the commit", useLayoutEffect],
    ["the subscription", useEffect],
  ])("renders a publish that lands between the render and %s", async (_gap, useGap) => {
    const items = controlledStore(ready("a", "b"));
    function Child(props: { readonly publish: ItemsSnapshot | undefined }) {
      // A child's effects run before its parent's.
      useGap(() => {
        if (props.publish !== undefined) items.publish(props.publish);
      }, [props.publish]);
      return null;
    }
    function View(props: { readonly index: number; readonly publish?: ItemsSnapshot }) {
      const name = useLiveSelector(items.store, {
        select: (snapshot) => snapshot.rows[props.index]?.name,
      });
      return h("p", null, name, h(Child, { publish: props.publish }));
    }
    await show(h(View, { index: 0, publish: ready("late", "b") }));
    expect(container.textContent).toBe("late");
    // Already subscribed: the publish must use the select of the render being committed.
    await show(h(View, { index: 1, publish: ready("late", "later") }));
    expect(container.textContent).toBe("later");
  });

  it("keeps an equal selection when the old store publishes during a swap", async () => {
    const first = controlledStore(ready("a"));
    const second = controlledStore(ready("a"));
    const seen = new Set<unknown>();
    function Child(props: { readonly publish: boolean }) {
      useLayoutEffect(() => {
        if (props.publish) first.publish(ready("b"));
      }, [props.publish]);
      useEffect(() => {
        if (props.publish) first.publish(ready("c"));
      }, [props.publish]);
      return null;
    }
    function View(props: { readonly store: ItemsStore }) {
      seen.add(
        useLiveSelector(props.store, {
          select: (snapshot) => snapshot.rows.map((row) => row.name),
          isEqual: (previous, next) => previous.join() === next.join(),
        }),
      );
      return h(Child, { publish: props.store === second.store });
    }
    await show(h(View, { store: first.store }));
    await show(h(View, { store: second.store }));
    expect(seen.size).toBe(1);
  });

  it.each([
    ["an equal result", [ready("b")]],
    ["a cleared result and then an equal one", [ready(), ready("b")]],
  ])("settles when each new selection makes a child publish %s", async (_, snapshots) => {
    const items = controlledStore(ready("a"));
    const options = {
      select: (snapshot: ItemsSnapshot) => snapshot.rows.map((row) => row.name),
      isEqual: (previous: readonly string[], next: readonly string[]) =>
        previous.join() === next.join(),
    };
    let effects = 0;
    function Child(props: { readonly names: readonly string[] }) {
      useLayoutEffect(() => {
        // The limit ends the test when equal selections keep replacing each other.
        if (props.names[0] !== "b" || ++effects > 20) return;
        for (const { status, rows } of snapshots) items.publish({ status, rows });
      }, [props.names]);
      return null;
    }
    const View = () => h(Child, { names: useLiveSelector(items.store, options) });
    await show(h(View, null));
    await act(() => {
      items.publish(ready("b"));
    });
    expect(effects).toBe(1);
  });

  it("sends an error from select to the error boundary, not to the publisher", async () => {
    const items = controlledStore(ready("a"));
    const View = () =>
      h(
        "p",
        null,
        useLiveSelector(items.store, {
          select: ({ rows }) => {
            if (rows.length === 0) throw new Error("no rows");
            return rows.length;
          },
        }),
      );
    await show(h(Boundary, null, h(View, null)));
    await act(() => {
      expect(() => {
        items.publish(ready());
      }).not.toThrow();
    });
    expect(container.textContent).toBe("no rows");
    expect(items.subscribers()).toBe(0);
  });
});

describe("useLiveQuery", () => {
  it("hydrates server markup and then follows the store", async () => {
    container.innerHTML = "<p>loading</p>";
    const paragraph = container.firstChild;
    const items = controlledStore(loading());
    const View = () => h("p", null, useLiveQuery(items.store).status);
    await act(() => {
      hydrate(h(View, null), container);
    });
    await act(() => {
      items.publish(ready("a"));
    });
    expect(container.textContent).toBe("ready");
    expect(container.firstChild).toBe(paragraph);
    expect(items.subscriptions()).toBe(1);
  });

  it("keeps what was shown, not what a discarded render read", async () => {
    const shown = controlledStore(ready("shown"));
    const discarded = controlledStore(ready("discarded"));
    const last = controlledStore(loading());
    const selections = new Set<unknown>();
    function View(props: { readonly store: ItemsStore; readonly keep: boolean }) {
      const [seen, setSeen] = useState(props.store);
      const [store, setStore] = useState(props.store);
      // Setting state while rendering makes Preact drop this render and start again.
      if (seen !== props.store) {
        setSeen(props.store);
        setStore(discarded.store);
      } else if (store === discarded.store) setStore(last.store);
      const selection = useLiveSelector(store, {
        select: ({ rows }) => ({ discarded: rows[0]?.name === "discarded" }),
        isEqual: (previous, next) => previous.discarded === next.discarded,
      });
      if (!selection.discarded) selections.add(selection);
      return h("p", null, useLiveQuery(store, { staleWhileRevalidate: props.keep }).rows[0]?.name);
    }
    await show(h(View, { store: shown.store, keep: true }));
    await show(h(View, { store: last.store, keep: true }));
    expect(container.textContent).toBe("shown");
    expect(selections.size).toBe(1);
    // Turning the option off drops the kept rows in the same render.
    await show(h(View, { store: last.store, keep: false }));
    expect(container.textContent).toBe("");
  });

  it("surfaces a store that is already closed", async () => {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    try {
      await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY)");
      const store = db.liveQuery("SELECT id FROM items");
      await store.close();
      const View = () => h("p", null, useLiveQuery(store).status);
      await show(h(Boundary, null, h(View, null)));
      expect(container.textContent).toBe("MINNOW_CLIENT_CLOSED");
      // With no boundary, it is thrown from the task that runs Preact's effects.
      const bare = document.createElement("div");
      expect(() =>
        act(() => {
          render(h(View, null), bare);
        }),
      ).toThrow(expect.objectContaining({ code: "MINNOW_CLIENT_CLOSED" }));
    } finally {
      await db.close();
    }
  });
});

it("infers the snapshot from the store and the selection from select", () => {
  type Snapshot =
    | { readonly status: "loading"; readonly rows: readonly [] }
    | { readonly status: "ready"; readonly rows: ReadonlyArray<{ readonly id: number }> };
  const Typed = (props: { readonly store: LiveExternalStore<Snapshot> }) => {
    const snapshot = useLiveQuery(props.store, { staleWhileRevalidate: true });
    expectTypeOf(snapshot).toEqualTypeOf<Snapshot>();
    if (snapshot.status === "ready")
      expectTypeOf(snapshot.rows[0]?.id).toEqualTypeOf<number | undefined>();
    const ids = useLiveSelector(props.store, {
      select: ({ rows }) => rows.map((row) => row.id),
      isEqual: (previous, next) => previous.length === next.length,
    });
    expectTypeOf(ids).toEqualTypeOf<number[]>();
    return null;
  };
  expectTypeOf(Typed).parameter(0).toHaveProperty("store");
});
