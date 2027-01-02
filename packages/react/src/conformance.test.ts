// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  describeAdapterContract,
  describeServerContract,
  type AdapterView,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { useLiveQuery, useLiveSelector } from "./index.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(useValue: (store: ItemsStore) => unknown, store: ItemsStore): AdapterView {
  let value: unknown;
  let renders = 0;
  function View(props: { readonly store: ItemsStore }): null {
    value = useValue(props.store);
    renders += 1;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (next: ItemsStore) => {
    act(() => {
      root.render(createElement(View, { store: next }));
    });
  };
  render(store);
  return {
    value: () => value,
    renders: () => renders,
    swap: render,
    settle: () => act(async () => Promise.resolve()),
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

describeAdapterContract({
  query: (store, options) => mount((current) => useLiveQuery(current, options), store),
  selector: (store, options) => mount((current) => useLiveSelector(current, options), store),
});

describeServerContract({
  query: (store) => {
    function View(): ReactElement {
      const { status, rows } = useLiveQuery(store);
      return createElement("p", null, status, ...rows.map((row) => row.name));
    }
    return renderToString(createElement(View));
  },
  selector: (store, options) => {
    function View(): ReactElement {
      return createElement("p", null, useLiveSelector(store, options));
    }
    return renderToString(createElement(View));
  },
});
