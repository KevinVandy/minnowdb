import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "preact/hooks";

/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface UseLiveQueryOptions {
  /** Keep the last ready snapshot while a different store performs its first load. */
  readonly staleWhileRevalidate?: boolean;
}

export interface UseLiveSelectorOptions<TSnapshot, TSelected> {
  /**
   * Derives what the component needs from the snapshot. It runs synchronously, and may read the
   * component's props and state.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

interface Committed<TSelected> {
  readonly getSelected: () => TSelected;
  readonly value: TSelected;
}

/** `current` is written on commit only. Preact discards a render that suspends or sets its own state. */
type CommittedRef<TSelected> = RefObject<Committed<TSelected> | undefined>;

// The next two are not inline in `useLiveSelector`. Closures of one function share its variables,
// so what outlives a render there would keep that render's selection and `select` in memory.

/** Selects once per snapshot, and returns the committed selection while the new one is equal. */
function createGetSelected<TSnapshot, TSelected>(
  store: LiveExternalStore<TSnapshot>,
  select: (snapshot: TSnapshot) => TSelected,
  isEqual: (previous: TSelected, next: TSelected) => boolean,
  committed: CommittedRef<TSelected>,
): () => TSelected {
  let last: { readonly snapshot: TSnapshot; readonly value: TSelected } | undefined;
  return () => {
    const snapshot = store.getSnapshot();
    const shown = committed.current;
    if (last === undefined || !Object.is(last.snapshot, snapshot))
      last = { snapshot, value: select(snapshot) };
    // Not only for a new snapshot, because a commit may have come since. Two equal selections that
    // keep replacing each other would make a component render without end.
    if (
      shown !== undefined &&
      !Object.is(shown.value, last.value) &&
      isEqual(shown.value, last.value)
    )
      last = { snapshot, value: shown.value };
    return last.value;
  };
}

/** Subscribes, and returns the check that renders again when the committed selection is outdated. */
function useSubscription<TSelected>(
  store: LiveExternalStore<unknown>,
  committed: CommittedRef<TSelected>,
): () => void {
  const [, rerender] = useReducer<number, undefined>((count) => count + 1, 0);
  const check = () => {
    const shown = committed.current;
    // Preact can subscribe a component that suspended while hydrating before it ever commits.
    // Asking for a render then would stop it from resuming, and its commit checks anyway. Only a
    // component whose earlier layout effect threw has no such commit.
    try {
      if (shown === undefined || Object.is(shown.getSelected(), shown.value)) return;
    } catch {
      // The render selects again and throws there, where an error boundary can catch it.
    }
    rerender(undefined);
  };

  // Not a layout effect. When a component suspends on its first render, Preact runs the layout
  // effects of both attempts and cleans up only one.
  useEffect(() => {
    const unsubscribe = store.subscribe(check);
    // The store may have published since the commit.
    check();
    return unsubscribe;
  }, [store]);

  return check;
}

/**
 * Read one derived value from a live-query snapshot. The component renders again only when the
 * selection changes: a row count, one row by key, the ids of a list. An inline `select` is fine.
 * A new function selects again, and `isEqual` decides whether the previous value stands.
 */
export function useLiveSelector<TSnapshot, TSelected>(
  store: LiveExternalStore<TSnapshot>,
  options: UseLiveSelectorOptions<TSnapshot, TSelected>,
): TSelected {
  const { select, isEqual = Object.is } = options;
  const committed: CommittedRef<TSelected> = useRef<Committed<TSelected> | undefined>(undefined);
  const check = useSubscription(store, committed);
  const getSelected = useMemo(
    () => createGetSelected(store, select, isEqual, committed),
    [store, select, isEqual],
  );
  const value = getSelected();

  useLayoutEffect(() => {
    committed.current = { getSelected, value };
    // A publish since the render was compared with the previous commit, or with none.
    check();
  }, [getSelected, value]);

  return value;
}

const wholeSnapshot = { select: <TSnapshot>(snapshot: TSnapshot): TSnapshot => snapshot };

/**
 * Read a live-query snapshot, and render again for each new one. The value is the store's own
 * snapshot object. A server render reads it without subscribing.
 */
export function useLiveQuery<TSnapshot>(
  store: LiveExternalStore<TSnapshot>,
  options?: UseLiveQueryOptions,
): TSnapshot {
  const snapshot = useLiveSelector<TSnapshot, TSnapshot>(store, wholeSnapshot);
  const keepReady = options?.staleWhileRevalidate === true;
  const lastReady = useRef<TSnapshot | undefined>(undefined);
  const status = (snapshot as { readonly status?: unknown } | null | undefined)?.status;

  useLayoutEffect(() => {
    if (!keepReady) lastReady.current = undefined;
    else if (status === "ready") lastReady.current = snapshot;
  }, [keepReady, status, snapshot]);

  return keepReady && status === "loading" ? (lastReady.current ?? snapshot) : snapshot;
}
