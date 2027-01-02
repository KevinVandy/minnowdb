import "@angular/compiler";
import {
  Component,
  ErrorHandler,
  createEnvironmentInjector,
  runInInjectionContext,
  signal,
  type Signal,
} from "@angular/core";
import { bootstrapApplication, createApplication } from "@angular/platform-browser";
import {
  controlledStore,
  failed,
  loading,
  ready,
  type ControlledStore,
  type Item,
  type ItemsSnapshot,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { MinnowDatabase } from "@minnowdb/core";
import { MemoryBackend } from "@minnowdb/core/storage/memory";
import { expect, expectTypeOf, it, vi } from "vitest";
import { injectLiveQuery, injectLiveSelector, type LiveSource } from "./index.js";
import { mount } from "./view.test.fixture.js";

it("selects again when a signal that select reads changes", async () => {
  const items = controlledStore(ready("a", "b"));
  const index = signal(0);
  const view = await mount(
    (source) => injectLiveSelector(source, { select: ({ rows }) => rows[index()]?.name }),
    items.store,
  );
  await view.settle();
  expect(view.value()).toBe("a");
  index.set(1);
  await view.settle();
  expect(view.value()).toBe("b");
  expect(items.subscriptions()).toBe(1);
  await view.unmount();
});

it("staleWhileRevalidate keeps the rows from before an error", async () => {
  const rows = ready("kept");
  const first = controlledStore(rows);
  const view = await mount(
    (source) => injectLiveQuery(source, { staleWhileRevalidate: true }),
    first.store,
  );
  await view.settle();
  const error = failed();
  first.publish(error);
  await view.settle();
  expect(view.value()).toBe(error);
  await view.swap(controlledStore(loading()).store);
  await view.settle();
  expect(view.value()).toBe(rows);
  await view.unmount();
});

it("gives a closed store's error to the ErrorHandler, and follows the next store", async () => {
  const db = await MinnowDatabase.open({ backend: new MemoryBackend() });
  try {
    const closed = db.liveQuery<Item>("SELECT 1 AS id, 'a' AS name");
    await closed.close();
    const view = await mount((source) => injectLiveQuery(source), closed);
    await view.settle();
    expect(view.errors).toEqual([expect.objectContaining({ code: "MINNOW_CLIENT_CLOSED" })]);
    const open = controlledStore(ready("open"));
    await view.swap(open.store);
    await view.settle();
    expect(view.value()).toBe(open.store.getSnapshot());
    expect(open.subscribers()).toBe(1);
    expect(view.errors).toHaveLength(1);
    await view.unmount();
  } finally {
    await db.close();
  }
});

const refusal = new Error("closed");
const refuse = () => {
  throw refusal;
};
const closedStore: ItemsStore = { getSnapshot: loading, subscribe: refuse };

/** Renders a component whose source fails, and after it one with an open store. */
async function renderBesideFailing(
  name: string,
  failing: LiveSource<ItemsSnapshot>,
  template = `<${name}-failing /> <${name}-open />`,
) {
  const open = controlledStore(loading());
  const child = (selector: string, source: LiveSource<ItemsSnapshot>) => {
    class Child {
      readonly value = injectLiveQuery(source);
    }
    Component({ selector, template: "{{ value().status }}" })(Child);
    return Child;
  };
  // eslint-disable-next-line @typescript-eslint/no-extraneous-class -- A component needs a class.
  class Parent {}
  Component({
    selector: `${name}-parent`,
    imports: [child(`${name}-failing`, failing), child(`${name}-open`, open.store)],
    template,
  })(Parent);
  const host = document.body.appendChild(document.createElement(`${name}-parent`));
  const handleError = vi.fn();
  const app = await bootstrapApplication(Parent, {
    providers: [{ provide: ErrorHandler, useValue: { handleError } }],
  });
  await app.whenStable();
  expect(handleError).toHaveBeenCalledWith(refusal);
  // Without a boundary, Angular stops the first pass at the error. The next pass goes on from there,
  // but the second component's store cannot schedule it, because nothing has read its signal yet.
  app.tick();
  open.publish(ready());
  await app.whenStable();
  const shown = host.textContent.trim().split(/\s+/);
  app.destroy();
  return shown;
}

it("lets an error boundary replace a component whose store is closed", async () => {
  const template = "@boundary { <bounded-failing /> } @error { fallback } <bounded-open />";
  const shown = await renderBesideFailing("bounded", closedStore, template);
  expect(shown).toEqual(["fallback", "ready"]);
});

it.each([
  ["store is closed", "closed", closedStore],
  ["function throws", "throwing", refuse],
])("lets the next component recover without a boundary when a %s", async (_, name, source) => {
  expect(await renderBesideFailing(name, source)).toEqual(["ready"]);
});

it("calls a function that creates a store once for each change it reads", async () => {
  const id = signal(1);
  const created: ControlledStore[] = [];
  const view = await mount(
    () =>
      injectLiveQuery(() => {
        const items = controlledStore(ready(`store ${String(id())}`));
        created.push(items);
        return items.store;
      }),
    controlledStore(loading()).store,
  );
  await view.settle();
  id.set(2);
  await view.settle();
  expect(created.map((items) => items.subscribers())).toEqual([0, 1]);
  const rows = ready("published");
  created[1]?.publish(rows);
  await view.settle();
  expect(view.value()).toBe(rows);
  await view.unmount();
});

it("unsubscribes when its context is destroyed while it subscribes", async () => {
  const app = await createApplication();
  const injector = createEnvironmentInjector([], app.injector);
  const items = controlledStore(loading(), () => {
    injector.destroy();
  });
  runInInjectionContext(injector, () => injectLiveQuery(items.store));
  await app.whenStable();
  expect([items.subscriptions(), items.subscribers()]).toEqual([1, 0]);
  app.destroy();
});

it("shows a snapshot published between the first read and the subscription", async () => {
  const first = loading();
  const items = controlledStore(first);
  const app = await createApplication();
  const snapshot = runInInjectionContext(app.injector, () => injectLiveQuery(items.store));
  expect(snapshot()).toBe(first);
  const rows = ready("early");
  items.publish(rows);
  await app.whenStable();
  expect(snapshot()).toBe(rows);
  app.destroy();
});

it("subscribes in a service, and ends with its injector", async () => {
  const items = controlledStore(loading());
  const app = await createApplication();
  const injector = createEnvironmentInjector([], app.injector);
  const snapshot = runInInjectionContext(injector, () => injectLiveQuery(items.store));
  await app.whenStable();
  expect(items.subscribers()).toBe(1);
  const rows = ready("a");
  items.publish(rows);
  expect(snapshot()).toBe(rows);
  injector.destroy();
  expect(items.subscribers()).toBe(0);
  app.destroy();
});

it("does not subscribe again when a signal read during subscribe changes", async () => {
  const unrelated = signal(0);
  const items = controlledStore(ready("a"), () => unrelated());
  const view = await mount((source) => injectLiveQuery(source), items.store);
  await view.settle();
  unrelated.set(1);
  await view.settle();
  expect(items.subscriptions()).toBe(1);
  await view.unmount();
});

it("names the function in Angular's error when there is no injection context", () => {
  const { store } = controlledStore(loading());
  expect(() => injectLiveQuery(store)).toThrow(/NG0203: injectLiveQuery\(\) can only be used/);
  expect(() => injectLiveSelector(store, { select: ({ status }) => status })).toThrow(
    /NG0203: injectLiveSelector\(\) can only be used/,
  );
});

it("infers the snapshot from the store and the selection from select", () => {
  const types = (db: MinnowDatabase) => {
    const live = db.liveQuery<Item>("SELECT id, name FROM items");
    type Snapshot = ReturnType<typeof live.getSnapshot>;
    expectTypeOf(injectLiveQuery(live)).toEqualTypeOf<Signal<Snapshot>>();
    expectTypeOf(injectLiveQuery(() => live)).toEqualTypeOf<Signal<Snapshot>>();
    expectTypeOf(injectLiveQuery(signal(live))).toEqualTypeOf<Signal<Snapshot>>();
    const snapshot = injectLiveQuery(live)();
    if (snapshot.status === "ready") expectTypeOf(snapshot.version).toEqualTypeOf<number>();
    const keyed = injectLiveQuery(
      db.liveQuery<Item>("SELECT id, name FROM items", [], { key: "id" }),
    )();
    expectTypeOf(keyed.rows).toEqualTypeOf<readonly Item[]>();
    const names = injectLiveSelector(() => live, {
      select: ({ rows }) => rows.map((row) => row.name),
      isEqual: (previous, next) => previous.length === next.length,
    });
    expectTypeOf(names).toEqualTypeOf<Signal<string[]>>();
  };
  expectTypeOf(types).returns.toBeVoid();
});
