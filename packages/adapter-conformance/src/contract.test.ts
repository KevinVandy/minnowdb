import { expect, it } from "vitest";
import { adapterCases, describeAdapterContract } from "./contract.js";
import type { AdapterHarness, AdapterView, QueryOptions, SelectorOptions } from "./harness.js";
import type { ItemsSnapshot, ItemsStore } from "./store.js";

type Fault =
  | "copies snapshots"
  | "keeps its subscription"
  | "ignores a swap"
  | "does not read again after subscribing"
  | "keeps stale rows unasked"
  | "never keeps stale rows"
  | "keeps an error as stale rows"
  | "renders equal selections"
  | "ignores isEqual"
  | "replaces an equal selection on a swap";

/** The smallest adapter that keeps the contract, with one fault put in on request. */
function sampleHarness(fault?: Fault): AdapterHarness {
  const mount = (
    first: ItemsStore,
    options: QueryOptions & Partial<SelectorOptions>,
  ): AdapterView => {
    let store = first;
    let stop: () => void = () => undefined;
    let kept: ItemsSnapshot | undefined;
    let value: unknown;
    let renders = 0;
    const keep =
      fault === "keeps stale rows unasked" ||
      (options.staleWhileRevalidate === true && fault !== "never keeps stale rows");
    const isEqual =
      fault === "renders equal selections"
        ? () => false
        : ((fault === "ignores isEqual" ? undefined : options.isEqual) ?? Object.is);
    const read = (swapped = false) => {
      let snapshot = store.getSnapshot();
      if (
        snapshot.status === "ready" ||
        (snapshot.status === "error" && fault === "keeps an error as stale rows")
      )
        kept = snapshot;
      else if (snapshot.status === "loading" && keep) snapshot = kept ?? snapshot;
      const next =
        options.select?.(snapshot) ?? (fault === "copies snapshots" ? { ...snapshot } : snapshot);
      const replace = swapped && fault === "replaces an equal selection on a swap";
      if (renders > 0 && !replace && isEqual(value, next)) return;
      value = next;
      renders += 1;
    };
    const follow = (next: ItemsStore) => {
      store = next;
      read(true);
      stop = next.subscribe(() => {
        read();
      });
      if (fault !== "does not read again after subscribing") read();
    };
    follow(first);
    return {
      value: () => value,
      renders: () => renders,
      swap: (next) => {
        if (fault === "ignores a swap") return;
        stop();
        follow(next);
      },
      settle: () => Promise.resolve(),
      unmount: () => {
        if (fault !== "keeps its subscription") stop();
      },
    };
  };
  return { query: mount, selector: mount };
}

describeAdapterContract(sampleHarness());

it.each<[Fault, string]>([
  ["copies snapshots", "renders the store's own snapshot object, and each one that replaces it"],
  ["keeps its subscription", "opens one subscription and closes it on unmount"],
  ["ignores a swap", "follows a store swap and drops the old store"],
  ["ignores a swap", "a selection follows a store swap"],
  ["does not read again after subscribing", "renders a snapshot published while it subscribes"],
  [
    "keeps stale rows unasked",
    "renders a new store's loading snapshot unless told to keep the old rows",
  ],
  [
    "never keeps stale rows",
    "staleWhileRevalidate keeps the last ready snapshot while a new store loads",
  ],
  ["keeps an error as stale rows", "staleWhileRevalidate shows an error and never keeps one"],
  ["renders equal selections", "a selection renders only when it changes"],
  ["ignores isEqual", "isEqual decides whether a selection changed, and the previous value stands"],
  [
    "replaces an equal selection on a swap",
    "isEqual decides whether a selection changed, and the previous value stands",
  ],
])("an adapter that %s fails: %s", async (fault, name) => {
  const found = adapterCases.find((contractCase) => contractCase.name === name);
  await expect(found?.run(sampleHarness(fault))).rejects.toMatchObject({ name: "AssertionError" });
});
