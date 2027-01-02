import { createEffect, createMemo, createSignal, type Accessor } from "solid-js";

/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

/** A store, or a function that returns one. Signals the function reads can change the store. */
export type LiveSource<TSnapshot> =
  LiveExternalStore<TSnapshot> | (() => LiveExternalStore<TSnapshot>);

export interface UseLiveQueryOptions {
  /** Keep the last ready snapshot while the store, or one that replaced it, is loading. */
  readonly staleWhileRevalidate?: boolean;
}

export interface UseLiveSelectorOptions<TSnapshot, TSelected> {
  /**
   * Derives what the component needs from the snapshot. It runs again for each snapshot, and when
   * a signal it reads changes.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

/**
 * A memo that returns any value as it is. Solid awaits a promise and consumes an async iterable that
 * a computation returns, and a Minnow store is async-iterable, so the memo returns an object that
 * holds the value. `isEqual` runs inside the computation, where it may read signals.
 */
function createValueMemo<T>(
  compute: (previous: T | undefined) => T,
  isEqual: (previous: T, next: T) => boolean = Object.is,
): Accessor<T> {
  const held = createMemo<{ readonly value: T }>((previous) => {
    const value = compute(previous?.value);
    return previous !== undefined && isEqual(previous.value, value) ? previous : { value };
  });
  return () => held().value;
}

function followStore<TSnapshot>(source: LiveSource<TSnapshot>): Accessor<TSnapshot> {
  const store = createValueMemo(() => (typeof source === "function" ? source() : source));
  // The store decides when it publishes, and that can be while a component is being created.
  const [publishes, setPublishes] = createSignal(0, { ownedWrite: true });
  const published = () => {
    setPublishes((count) => count + 1);
  };
  createEffect(
    () => ({ current: store() }),
    ({ current }) => {
      const unsubscribe = current.subscribe(published);
      // Read again: the store may have changed between the first read and the subscription.
      published();
      return unsubscribe;
    },
  );
  return createValueMemo(() => {
    publishes();
    return store().getSnapshot();
  });
}

const statusOf = (snapshot: unknown) => (snapshot as { readonly status?: unknown } | null)?.status;

/** Read a Minnow live query. The accessor returns the store's own snapshot object. */
export function useLiveQuery<TSnapshot>(
  source: LiveSource<TSnapshot>,
  options?: UseLiveQueryOptions,
): Accessor<TSnapshot> {
  const snapshot = followStore(source);
  const lastReady = createValueMemo<TSnapshot | undefined>((previous) => {
    if (options?.staleWhileRevalidate !== true) return undefined;
    const next = snapshot();
    return statusOf(next) === "ready" ? next : previous;
  });
  return createValueMemo(() => {
    const next = snapshot();
    return statusOf(next) === "loading" ? (lastReady() ?? next) : next;
  });
}

/**
 * Read one value derived from a live query. The accessor notifies only when `isEqual` says the
 * selection changed, and keeps the previous value otherwise.
 */
export function useLiveSelector<TSnapshot, TSelected>(
  source: LiveSource<TSnapshot>,
  options: UseLiveSelectorOptions<TSnapshot, TSelected>,
): Accessor<TSelected> {
  const snapshot = followStore(source);
  return createValueMemo(
    () => options.select(snapshot()),
    (previous, next) => (options.isEqual ?? Object.is)(previous, next),
  );
}
