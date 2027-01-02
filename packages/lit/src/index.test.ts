import { LitElement, nothing, type PropertyValues, type ReactiveControllerHost } from "lit";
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
import { LiveQueryController, LiveSelectorController, type LiveExternalStore } from "./index.js";

const names = (snapshot: ItemsSnapshot) => snapshot.rows.map((row) => row.name).join();

/** An element whose store and row id are reactive properties. */
abstract class TestElement extends LitElement {
  static override readonly properties = {
    store: { attribute: false },
    rowId: { attribute: false },
  };
  declare store: ItemsStore;
  declare rowId: number;
  readonly renders: unknown[] = [];
  abstract readonly live: { readonly value: unknown };

  override render() {
    this.renders.push(this.live.value);
    return nothing;
  }
}

class QueryElement extends TestElement {
  readonly live = new LiveQueryController(this, () => this.store);
}
customElements.define("test-query", QueryElement);

class SelectorElement extends TestElement {
  readonly live = new LiveSelectorController(this, () => this.store, {
    select: (snapshot) => snapshot.rows.find((row) => row.id === this.rowId)?.name,
  });
}
customElements.define("test-selector", SelectorElement);

function mount<E extends TestElement>(element: E, store: ItemsStore): E {
  element.store = store;
  document.body.append(element);
  return element;
}

async function settle(element: LitElement): Promise<void> {
  while (!(await element.updateComplete));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("the host's lifecycle", () => {
  it("does not call the source until the first update, so properties can be set after connecting", async () => {
    const source = vi.fn();
    class LateElement extends TestElement {
      readonly live = new LiveQueryController(this, () => {
        source();
        return this.store;
      });
    }
    customElements.define("test-late", LateElement);
    const items = controlledStore(ready("a"));
    const element = new LateElement();
    document.body.append(element);
    expect(source).not.toHaveBeenCalled();
    element.store = items.store;
    await settle(element);
    expect(element.renders).toEqual([ready("a")]);
    expect(items.subscribers()).toBe(1);
  });

  it("subscribes again in the same turn when it moves in the DOM, without rendering again", async () => {
    const items = controlledStore(ready("a"));
    const element = mount(new QueryElement(), items.store);
    await settle(element);
    const parent = document.createElement("section");
    document.body.append(parent);
    parent.append(element);
    // In the same turn: a live store stops its query one microtask after its last unsubscribe.
    expect(items.subscribers()).toBe(1);
    await settle(element);
    expect(element.renders).toHaveLength(1);
    items.publish(ready("b"));
    await settle(element);
    expect(element.renders).toEqual([ready("a"), ready("b")]);
  });

  it("does not render a selection again after a move, even when `select` builds a new value", async () => {
    const items = controlledStore(ready("a"));
    class ListElement extends TestElement {
      readonly live = new LiveSelectorController(this, () => this.store, {
        select: (snapshot) => [...snapshot.rows],
      });
    }
    customElements.define("test-list", ListElement);
    const element = mount(new ListElement(), items.store);
    await settle(element);
    element.remove();
    document.body.append(element);
    await settle(element);
    expect(element.renders).toHaveLength(1);
  });

  it("renders what was published while it was disconnected", async () => {
    const items = controlledStore(ready("a"));
    const element = mount(new QueryElement(), items.store);
    await settle(element);
    element.remove();
    expect(items.subscribers()).toBe(0);
    items.publish(ready("b"));
    await settle(element);
    expect(element.renders).toHaveLength(1);
    // Reading in between does not hide the change from the element.
    expect(element.live.value).toEqual(ready("b"));
    document.body.append(element);
    await settle(element);
    expect(element.renders).toEqual([ready("a"), ready("b")]);
  });

  it("does not subscribe when it updates while disconnected, and follows once it is back", async () => {
    const first = controlledStore(ready("first"));
    const second = controlledStore(ready("second"));
    const element = mount(new QueryElement(), first.store);
    await settle(element);
    element.remove();
    element.store = second.store;
    await settle(element);
    expect(element.renders).toEqual([ready("first"), ready("second")]);
    expect([first.subscriptions(), second.subscriptions()]).toEqual([1, 0]);
    document.body.append(element);
    await settle(element);
    expect([first.subscribers(), second.subscribers()]).toEqual([0, 1]);
    expect(element.renders).toHaveLength(2);
  });

  it("subscribes when its first update ran while it was disconnected", async () => {
    const items = controlledStore(ready("a"));
    const element = mount(new QueryElement(), items.store);
    element.remove();
    await settle(element);
    expect(items.subscriptions()).toBe(0);
    document.body.append(element);
    await settle(element);
    expect(items.subscribers()).toBe(1);
  });

  it.each([
    ["removed", false],
    ["moved", true],
  ])("leaves no listener behind when it is %s while it subscribes", async (_, returns) => {
    let acts = false;
    const items = controlledStore(ready("a"), () => {
      if (!acts) return;
      acts = false;
      element.remove();
      if (returns) document.body.append(element);
    });
    const element = mount(new QueryElement(), items.store);
    await settle(element);
    element.remove();
    acts = true;
    document.body.append(element);
    expect(items.subscribers()).toBe(returns ? 1 : 0);
    element.remove();
    expect(items.subscribers()).toBe(0);
  });

  it("leaves no listener behind when unsubscribing puts it back", async () => {
    const items = controlledStore(ready("a"));
    let returned = false;
    const element = mount(new QueryElement(), {
      getSnapshot: items.store.getSnapshot,
      subscribe: (listener) => {
        const stop = items.store.subscribe(listener);
        return () => {
          stop();
          if (!returned) document.body.append(element);
          returned = true;
        };
      },
    });
    await settle(element);
    element.remove();
    expect(items.subscribers()).toBe(1);
    element.remove();
    expect(items.subscribers()).toBe(0);
  });

  it.each(["after the host rendered", "while the host renders"])(
    "follows when it is created %s",
    async (when) => {
      const items = controlledStore(ready("a"));
      class LazyElement extends LitElement {
        live: LiveQueryController<ItemsSnapshot> | undefined;
        rendered: ItemsSnapshot | undefined;
        create() {
          this.live ??= new LiveQueryController(this, items.store);
        }
        override render() {
          if (when === "while the host renders") this.create();
          this.rendered = this.live?.value;
          return nothing;
        }
      }
      customElements.define(`test-lazy-${when.replaceAll(" ", "-")}`, LazyElement);
      const element = new LazyElement();
      document.body.append(element);
      await settle(element);
      element.create();
      await settle(element);
      expect(items.subscribers()).toBe(1);
      items.publish(ready("b"));
      await settle(element);
      expect(element.rendered).toEqual(ready("b"));
    },
  );
});

describe("willUpdate", () => {
  it("can set the state the source reads, and reads the new store's value", async () => {
    const stores = [controlledStore(ready("zero")), controlledStore(ready("one"))] as const;
    const seen: string[] = [];
    class DerivedElement extends TestElement {
      current: ItemsStore = stores[0].store;
      readonly live = new LiveQueryController(this, () => this.current);
      override willUpdate(changed: PropertyValues<this>) {
        if (changed.has("rowId")) this.current = stores[this.rowId === 1 ? 1 : 0].store;
        seen.push(names(this.live.value));
      }
    }
    customElements.define("test-derived", DerivedElement);
    const element = new DerivedElement();
    document.body.append(element);
    await settle(element);
    element.rowId = 1;
    await settle(element);
    expect(seen).toEqual(["zero", "one"]);
    expect(element.renders).toEqual([ready("zero"), ready("one")]);
    expect(stores.map((items) => items.subscribers())).toEqual([0, 1]);
  });

  class SummaryElement extends TestElement {
    summary = "";
    readonly live = new LiveQueryController(this, () => this.store);
    override willUpdate() {
      this.summary = this.live.value.status;
    }
  }
  customElements.define("test-summary", SummaryElement);

  it.each([
    ["tells its new listener", true],
    ["does not tell its new listener", false],
  ])("runs again when a store changes during `subscribe` and %s", async (_, tells) => {
    let snapshot = loading();
    const store: ItemsStore = {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        snapshot = ready("late");
        if (tells) listener();
        return () => undefined;
      },
    };
    const element = mount(new SummaryElement(), store);
    await settle(element);
    expect(element.summary).toBe("ready");
  });
});

describe("staleWhileRevalidate", () => {
  class StaleElement extends TestElement {
    readonly live = new LiveQueryController(this, () => this.store, {
      staleWhileRevalidate: true,
    });
  }
  customElements.define("test-stale", StaleElement);

  it("keeps the last ready snapshot while the same store loads again", async () => {
    const items = controlledStore(ready("kept"));
    const element = mount(new StaleElement(), items.store);
    await settle(element);
    items.publish(loading());
    await settle(element);
    expect(element.renders).toEqual([ready("kept")]);
    items.publish(failed());
    await settle(element);
    expect(element.renders).toEqual([ready("kept"), failed()]);
  });

  it("does not keep a ready snapshot that the element never rendered", async () => {
    const items = controlledStore(ready("rendered"));
    const element = mount(new StaleElement(), items.store);
    await settle(element);
    items.publish(ready("replaced"));
    items.publish(loading());
    await settle(element);
    expect(element.live.value).toEqual(ready("rendered"));
  });
});

describe("selections", () => {
  it("selects again when a host property that `select` reads changes", async () => {
    const items = controlledStore(ready("a", "b"));
    const element = new SelectorElement();
    element.rowId = 1;
    mount(element, items.store);
    await settle(element);
    element.rowId = 2;
    await settle(element);
    expect(element.renders).toEqual(["a", "b"]);
    items.publish(ready("changed", "b"));
    await settle(element);
    expect(element.renders).toHaveLength(2);
    items.publish(ready("changed", "c"));
    await settle(element);
    expect(element.renders).toEqual(["a", "b", "c"]);
  });

  it("renders a change that other code read before the controller heard of it", async () => {
    const items = controlledStore(ready("a"));
    const element = new SelectorElement();
    element.rowId = 1;
    const stop = items.store.subscribe(() => element.live.value);
    mount(element, items.store);
    await settle(element);
    items.publish(ready("b"));
    await settle(element);
    expect(element.renders).toEqual(["a", "b"]);
    stop();
  });

  it("keeps the rendered selection when it is equal again after another one was read", async () => {
    const items = controlledStore(ready("a"));
    class NamesElement extends TestElement {
      readonly live = new LiveSelectorController(this, () => this.store, {
        select: (snapshot) => snapshot.rows.map((row) => row.name),
        isEqual: (previous, next) => previous.join() === next.join(),
      });
    }
    customElements.define("test-names", NamesElement);
    const element = mount(new NamesElement(), items.store);
    await settle(element);
    element.remove();
    items.publish(ready("b"));
    expect(element.live.value).toEqual(["b"]);
    expect(element.live.value).toBe(element.live.value);
    items.publish(ready("a"));
    document.body.append(element);
    await settle(element);
    expect(element.renders).toHaveLength(1);
    expect(element.live.value).toBe(element.renders[0]);
  });

  it("holds an undefined selection like any other", async () => {
    const items = controlledStore(ready());
    const isEqual = vi.fn(Object.is);
    class OptionalElement extends TestElement {
      readonly live = new LiveSelectorController(this, () => this.store, {
        select: (snapshot) => snapshot.rows[0]?.name,
        isEqual,
      });
    }
    customElements.define("test-optional", OptionalElement);
    const element = mount(new OptionalElement(), items.store);
    await settle(element);
    items.publish(ready());
    await settle(element);
    expect(element.renders).toEqual([undefined]);
    expect(isEqual).toHaveBeenCalledWith(undefined, undefined);
  });
});

describe("errors", () => {
  async function openStore() {
    const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
    await db.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
    return { db, store: db.liveQuery<Item>("SELECT id, name FROM items") };
  }
  const clientClosed = expect.objectContaining({
    code: "MINNOW_CLIENT_CLOSED",
  }) as unknown;

  it("rejects the host's update when the store is already closed", async () => {
    const { db, store } = await openStore();
    await store.close();
    const element = mount(new QueryElement(), store);
    await expect(element.updateComplete).rejects.toEqual(clientClosed);
    await db.close();
  });

  it("rejects the host's update when the store closed while the element was disconnected", async () => {
    const { db, store } = await openStore();
    const element = mount(new QueryElement(), store);
    await settle(element);
    element.remove();
    await store.close();
    // Rendering the closed store's snapshot leaves nothing changed for the reconnect to notice.
    element.requestUpdate();
    await settle(element);
    document.body.append(element);
    await expect(element.updateComplete).rejects.toEqual(clientClosed);
    await db.close();
  });

  it("rejects the host's update, not the store's publish, when `select` throws", async () => {
    const items = controlledStore(ready("a"));
    class ThrowingElement extends TestElement {
      readonly live = new LiveSelectorController(this, () => this.store, {
        select: (snapshot) => {
          if (snapshot.status === "error") throw new Error("select failed");
          return snapshot.status;
        },
      });
    }
    customElements.define("test-throwing", ThrowingElement);
    const element = mount(new ThrowingElement(), items.store);
    await settle(element);
    items.publish(failed());
    await expect(element.updateComplete).rejects.toThrow("select failed");
  });

  /** Collects update errors, because Lit reports an unhandled one again on the next update. */
  class RecoveringElement extends TestElement {
    readonly errors: unknown[] = [];
    readonly live = new LiveSelectorController(this, () => this.store, {
      select: (snapshot) => {
        if (snapshot.status === "loading") throw new Error("still loading");
        return names(snapshot);
      },
    });
    override performUpdate() {
      try {
        super.performUpdate();
      } catch (error) {
        this.errors.push(error);
      }
    }
  }
  customElements.define("test-recovering", RecoveringElement);

  it("recovers from a `select` that threw on the first snapshot", async () => {
    const items = controlledStore(loading());
    const element = mount(new RecoveringElement(), items.store);
    await settle(element);
    expect(element.errors).toEqual([new Error("still loading")]);
    items.publish(ready("a"));
    await settle(element);
    expect(element.renders).toEqual(["a"]);
  });

  it("renders a store that refused the first subscription, once a reconnect gets one", async () => {
    const refusal = new Error("no room");
    let refuses = true;
    const items = controlledStore(ready("b"));
    const store: ItemsStore = {
      getSnapshot: items.store.getSnapshot,
      subscribe: (listener) => {
        if (refuses) throw refusal;
        return items.store.subscribe(listener);
      },
    };
    const element = mount(new RecoveringElement(), controlledStore(ready("a")).store);
    await settle(element);
    element.store = store;
    await settle(element);
    expect(element.errors).toEqual([refusal]);
    expect(element.renders).toEqual(["a"]);
    refuses = false;
    element.remove();
    document.body.append(element);
    await settle(element);
    expect(element.renders).toEqual(["a", "b"]);
    expect(items.subscribers()).toBe(1);
  });
});

// Lit's server renderer calls no controller method. Told to run `connectedCallback`, it calls
// `hostConnected` alone.
describe("on a server", () => {
  const host = (): ReactiveControllerHost => ({
    addController: () => undefined,
    removeController: () => undefined,
    requestUpdate: () => undefined,
    updateComplete: Promise.resolve(true),
  });

  it.each(["constructed", "connected"])("reads without subscribing when %s", (state) => {
    const items = controlledStore(ready("a", "b"));
    const query = new LiveQueryController(host(), items.store);
    const selector = new LiveSelectorController(host(), () => items.store, {
      select: names,
    });
    if (state === "connected") {
      query.hostConnected();
      selector.hostConnected();
    }
    expect(query.value).toBe(items.store.getSnapshot());
    expect(selector.value).toBe("a,b");
    expect(items.subscriptions()).toBe(0);
  });
});

describe("types", () => {
  type Snapshot =
    { readonly status: "loading" } | { readonly status: "ready"; readonly rows: readonly number[] };
  const store: LiveExternalStore<Snapshot> = {
    getSnapshot: () => ({ status: "loading" }),
    subscribe: () => () => undefined,
  };
  const host = new QueryElement();

  it("infers the snapshot from a store or a function, and narrows on status", () => {
    const direct = new LiveQueryController(host, store);
    const { value } = new LiveQueryController(host, () => store, {
      staleWhileRevalidate: true,
    });
    expectTypeOf(direct.value).toEqualTypeOf<Snapshot>();
    expectTypeOf(value).toEqualTypeOf<Snapshot>();
    if (value.status === "ready") expectTypeOf(value.rows).toEqualTypeOf<readonly number[]>();
  });

  it("infers the selection from `select`", () => {
    const selector = new LiveSelectorController(host, () => store, {
      select: (snapshot) => (snapshot.status === "ready" ? snapshot.rows.length : null),
      isEqual: (previous, next) => {
        expectTypeOf(previous).toEqualTypeOf<number | null>();
        return previous === next;
      },
    });
    expectTypeOf(selector.value).toEqualTypeOf<number | null>();
    // @ts-expect-error `value` is read-only.
    expect(() => (selector.value = 1)).toThrow(TypeError);
  });
});
