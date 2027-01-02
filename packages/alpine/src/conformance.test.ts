import Alpine from "alpinejs";
import {
  describeAdapterContract,
  type AdapterView,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { createLiveQuery, createLiveSelector, minnowPlugin, type LiveValue } from "./index.js";

Alpine.plugin(minnowPlugin);
Alpine.start();

let components = 0;

/** Mounts an `Alpine.data` component whose `store` property the source function reads. */
function mount(
  create: (source: () => ItemsStore) => LiveValue<unknown>,
  store: ItemsStore,
): AdapterView {
  interface Component {
    store: ItemsStore;
    live: LiveValue<unknown> | undefined;
    render(value: unknown): string;
    init(): void;
    destroy(): void;
  }
  const name = `view${String((components += 1))}`;
  let value: unknown;
  let renders = 0;
  Alpine.data(name, (): Component => ({
    store,
    live: undefined,
    init() {
      this.live = create(() => this.store);
    },
    render(next) {
      value = next;
      renders += 1;
      return String(renders);
    },
    destroy() {
      this.live?.destroy();
    },
  }));
  const host = document.createElement("div");
  host.innerHTML = `<div x-data="${name}"><p x-text="render(live.value)"></p></div>`;
  const root = host.firstElementChild as HTMLElement;
  // Inserted unseen, because Alpine 3.13 would initialize it a second time on its own.
  Alpine.mutateDom(() => {
    document.body.append(host);
  });
  Alpine.initTree(host);
  const settle = async () => {
    await Alpine.nextTick();
  };
  return {
    value: () => value,
    renders: () => renders,
    swap: (next) => {
      (Alpine.$data(root) as Component).store = next;
    },
    settle,
    // Alpine notices the removal through its MutationObserver and runs `destroy()`.
    unmount: async () => {
      host.remove();
      await settle();
    },
  };
}

describeAdapterContract({
  query: (store, options) => mount((source) => createLiveQuery(source, options), store),
  selector: (store, options) => mount((source) => createLiveSelector(source, options), store),
});
