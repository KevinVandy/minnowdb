import {
  describeAdapterContract,
  type AdapterView,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useLiveQuery, useLiveSelector } from "./index.js";

function mount(useValue: (store: ItemsStore) => unknown, store: ItemsStore): AdapterView {
  const container = document.createElement("div");
  let value: unknown;
  let renders = 0;
  function View(props: { readonly store: ItemsStore }): null {
    value = useValue(props.store);
    renders += 1;
    return null;
  }
  const show = (next: ItemsStore) =>
    act(() => {
      render(h(View, { store: next }), container);
    });
  void show(store);
  return {
    value: () => value,
    renders: () => renders,
    swap: show,
    settle: () => act(async () => Promise.resolve()),
    unmount: () =>
      act(() => {
        render(null, container);
      }),
  };
}

describeAdapterContract({
  query: (store, options) => mount((current) => useLiveQuery(current, options), store),
  selector: (store, options) => mount((current) => useLiveSelector(current, options), store),
});
