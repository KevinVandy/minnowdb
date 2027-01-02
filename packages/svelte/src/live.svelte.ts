import { createSubscriber } from "svelte/reactivity";

/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * A store, or a function that returns one. The function runs again only when reactive state it
 * read changes, so it can create a store: `() => db.liveQuery(sql, [id])`.
 */
export type LiveQuerySource<TSnapshot> =
  LiveExternalStore<TSnapshot> | (() => LiveExternalStore<TSnapshot>);

export interface UseLiveQueryOptions {
  /** Keep the last ready snapshot while the store is loading, such as after a store swap. */
  readonly staleWhileRevalidate?: boolean;
}

export interface UseLiveSelectorOptions<TSnapshot, TSelected> {
  /**
   * Derives what the component needs from the snapshot. Readers update only when the derived value
   * differs, as decided by `isEqual`. Reactive state read here selects again when it changes.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

/**
 * Read a Minnow live-query snapshot. `current` is the store's own snapshot object, never a proxy.
 * Reading it in markup or an effect subscribes, until the last such reader goes away. In an event
 * handler it returns the latest snapshot without subscribing.
 *
 * Call this inside a component. Reading a `$derived` of `current` also subscribes, even from an
 * event handler, and that subscription lasts until the component is destroyed.
 */
export function useLiveQuery<TSnapshot>(
  source: LiveQuerySource<TSnapshot>,
  options?: UseLiveQueryOptions,
): { readonly current: TSnapshot } {
  const store = $derived(typeof source === "function" ? source() : source);
  // Every reader shares the store's one subscription, which opens with the first of them.
  const track = $derived.by(() => {
    const current = store;
    return createSubscriber((update) => current.subscribe(update));
  });
  let lastReady: TSnapshot | undefined;

  return {
    get current() {
      // Subscribe before reading, so a publish in between is not missed.
      track();
      const snapshot = store.getSnapshot();
      if (options?.staleWhileRevalidate !== true) {
        lastReady = undefined;
        return snapshot;
      }
      const status = (snapshot as { readonly status?: unknown } | null)?.status;
      if (status === "ready") lastReady = snapshot;
      return status === "loading" ? (lastReady ?? snapshot) : snapshot;
    },
  };
}

/**
 * Read one derived value from a live-query snapshot: a row count, one row by key, a list of ids.
 * `current` changes only when the selection does, and `isEqual` decides that.
 */
export function useLiveSelector<TSnapshot, TSelected>(
  source: LiveQuerySource<TSnapshot>,
  options: UseLiveSelectorOptions<TSnapshot, TSelected>,
): { readonly current: TSelected } {
  const live = useLiveQuery(source);
  // Selections are boxed, because `$derived` compares with `===` and `isEqual` alone must decide.
  type Selection = { readonly value: TSelected } | undefined;
  // What effects saw last, and what any read saw last. Effects compare with their own first, so a
  // read in an event handler never updates them.
  let tracked: Selection;
  let latest: Selection;

  const choose = (first: Selection, second?: Selection) => {
    const { select, isEqual = Object.is } = options;
    const value = select(live.current);
    if (first !== undefined && isEqual(first.value, value)) return first;
    // Usually the same box, and `isEqual` may compare whole arrays.
    if (second !== undefined && second !== first && isEqual(second.value, value)) return second;
    return { value };
  };
  const selected = $derived.by(() => (latest = tracked = choose(tracked, latest)));

  return {
    get current() {
      // An untracked read opens no subscription, so nothing would mark the `$derived` stale.
      return ($effect.tracking() ? selected : (latest = choose(latest))).value;
    },
  };
}
