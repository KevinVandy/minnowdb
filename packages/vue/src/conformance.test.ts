import { createApp, defineComponent, h, nextTick, shallowRef, type PropType } from "vue";
import {
  describeAdapterContract,
  type AdapterView,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { useLiveQuery, useLiveSelector } from "./index.js";

type Read = (source: () => ItemsStore) => { readonly value: unknown };

/** A parent passes the store as a prop, so a swap arrives the way it does in an application. */
function mount(read: Read, initial: ItemsStore): AdapterView {
  const store = shallowRef(initial);
  let value: unknown;
  let renders = 0;
  const View = defineComponent({
    props: { store: { type: Object as PropType<ItemsStore>, required: true } },
    setup(props) {
      const live = read(() => props.store);
      return () => {
        value = live.value;
        renders += 1;
        return null;
      };
    },
  });
  const app = createApp(() => h(View, { store: store.value }));
  app.mount(document.createElement("div"));
  return {
    value: () => value,
    renders: () => renders,
    swap: (next) => {
      store.value = next;
    },
    settle: () => nextTick(),
    unmount: () => {
      app.unmount();
    },
  };
}

describeAdapterContract({
  query: (store, options) => mount((source) => useLiveQuery(source, options), store),
  selector: (store, options) => mount((source) => useLiveSelector(source, options), store),
});
