import type {
  AdapterView,
  ItemsSnapshot,
  ItemsStore,
  QueryOptions,
  SelectorOptions,
} from "@minnowdb/adapter-conformance";
import { flushSync, mount, settled, unmount, type Component } from "svelte";

export type { ItemsSnapshot };

interface ViewProps<TOptions> {
  readonly source: () => ItemsStore;
  readonly options: TOptions;
  readonly onrender: (value: unknown) => void;
}
export type LiveQueryProps = ViewProps<QueryOptions>;
export type LiveSelectorProps = ViewProps<SelectorOptions>;

/** Mounts a component that reads one store, which `swap` replaces as a parent's state does. */
export function mountView<TOptions>(
  View: Component<ViewProps<TOptions>>,
  first: ItemsStore,
  options: TOptions,
): AdapterView {
  let store = $state.raw(first);
  let value: unknown;
  let renders = 0;
  const view = mount(View, {
    target: document.createElement("div"),
    props: {
      source: () => store,
      options,
      onrender: (next) => {
        value = next;
        renders += 1;
      },
    },
  });
  flushSync();
  return {
    value: () => value,
    renders: () => renders,
    swap: (next) => {
      store = next;
    },
    settle: () => settled(),
    unmount: () => unmount(view),
  };
}
