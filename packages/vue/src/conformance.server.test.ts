import { createSSRApp, h, onServerPrefetch, ref, shallowRef, type VNode } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  controlledStore,
  describeServerContract,
  loading,
  ready,
  type ItemsSnapshot,
} from "@minnowdb/adapter-conformance";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLiveQuery, useLiveSelector } from "./index.js";

const render = (setup: () => () => VNode) => renderToString(createSSRApp({ setup }));
const firstName = (snapshot: ItemsSnapshot) => snapshot.rows[0]?.name ?? "none";

describeServerContract({
  query: (store) =>
    render(() => {
      const live = useLiveQuery(store);
      return () => h("p", [live.value.status, ...live.value.rows.map((row) => row.name)]);
    }),
  selector: (store, options) =>
    render(() => {
      const selected = useLiveSelector(store, options);
      return () => h("p", selected.value);
    }),
});

describe("server render", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not subscribe on a server that defines window", async () => {
    vi.stubGlobal("window", globalThis);
    const items = controlledStore(ready("first"));
    await render(() => {
      const live = useLiveQuery(items.store);
      const selected = useLiveSelector(items.store, { select: firstName });
      return () => h("p", [live.value.status, selected.value]);
    });
    expect(items.subscriptions()).toBe(0);
  });

  it("renders rows that arrive while the server waits, even after an earlier read", async () => {
    const items = controlledStore(loading());
    const markup = await render(() => {
      const live = useLiveQuery(items.store);
      const selected = useLiveSelector(items.store, { select: firstName });
      expect([live.value.status, selected.value]).toEqual(["loading", "none"]);
      onServerPrefetch(async () => {
        await Promise.resolve();
        items.publish(ready("fetched"));
      });
      return () => h("p", `${live.value.status} ${selected.value}`);
    });
    expect(markup).toBe("<p>ready fetched</p>");
    expect(items.subscriptions()).toBe(0);
  });

  it("follows a source that changes while the server waits", async () => {
    const second = controlledStore(ready("second"));
    const source = shallowRef(controlledStore(ready("first")).store);
    const markup = await render(() => {
      const live = useLiveQuery(source);
      const selected = useLiveSelector(source, { select: firstName });
      onServerPrefetch(async () => {
        await Promise.resolve();
        source.value = second.store;
      });
      return () => h("p", `${firstName(live.value)} ${selected.value}`);
    });
    expect(markup).toBe("<p>second second</p>");
    expect(second.subscriptions()).toBe(0);
  });

  it("asks a source function for its store once", async () => {
    const source = vi.fn(() => controlledStore(ready("first")).store);
    await render(() => {
      const live = useLiveQuery(source);
      // Vue runs a server `computed` again after any write, which would make another store.
      const unrelated = ref(0);
      return () => {
        const { status } = live.value;
        unrelated.value += 1;
        return h("p", [status, live.value.rows.length]);
      };
    });
    expect(source).toHaveBeenCalledTimes(1);
  });
});
