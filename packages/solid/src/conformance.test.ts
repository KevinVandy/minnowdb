import { createComponent, render } from "@solidjs/web";
import { createRenderEffect, createSignal, flush, type Accessor } from "solid-js";
import {
  describeAdapterContract,
  type AdapterView,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { useLiveQuery, useLiveSelector } from "./index.js";
import { failOnConsole } from "./testing.test.fixture.js";

failOnConsole();

function mount(
  useValue: (source: () => ItemsStore) => Accessor<unknown>,
  first: ItemsStore,
): AdapterView {
  const [store, setStore] = createSignal(first);
  let shown: unknown;
  let renders = 0;
  // A Solid component runs once. What renders again is the effect that reads the value.
  function View(props: { readonly store: ItemsStore }): undefined {
    createRenderEffect(
      useValue(() => props.store),
      (value) => {
        shown = value;
        renders += 1;
      },
    );
  }
  const dispose = render(
    () =>
      createComponent(View, {
        get store() {
          return store();
        },
      }),
    document.createElement("div"),
  );
  return {
    value: () => shown,
    renders: () => renders,
    swap: (next) => {
      setStore(() => next);
    },
    settle: async () => {
      flush();
      await Promise.resolve();
      flush();
    },
    unmount: dispose,
  };
}

describeAdapterContract({
  query: (store, options) => mount((source) => useLiveQuery(source, options), store),
  selector: (store, options) => mount((source) => useLiveSelector(source, options), store),
});
