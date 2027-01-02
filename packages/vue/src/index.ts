import {
  computed,
  getCurrentScope,
  hasInjectionContext,
  inject,
  shallowRef,
  ssrContextKey,
  toRaw,
  toRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type ShallowRef,
} from "vue";

/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface UseLiveQueryOptions {
  /** Keep the last ready snapshot while the current store loads. An error is always shown. */
  readonly staleWhileRevalidate?: boolean;
}

export interface UseLiveSelectorOptions<TSnapshot, TSelected> {
  /**
   * Derives what the component needs from the snapshot. The component renders again only when the
   * derived value differs, as decided by `isEqual`. Reactive state read here is tracked: when it
   * changes, the selection is made again.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

/**
 * Read a Minnow live-query snapshot. `source` is a store, or a ref or getter that gives one; when
 * it gives another store, the result follows that one on the next flush. Call this in `setup` or in
 * an effect scope, which ends the subscription when it stops. It never closes the store.
 *
 * A server render reads the snapshot without subscribing. Code that runs on a server outside a
 * render does subscribe, and must stop its scope. Do not return the result from a Pinia store that
 * is rendered on a server: Pinia takes it for state there, and serializes every row.
 */
export function useLiveQuery<TSnapshot>(
  source: MaybeRefOrGetter<LiveExternalStore<TSnapshot>>,
  options?: UseLiveQueryOptions,
): Readonly<ShallowRef<TSnapshot>> {
  if (isServerRender()) return serverRef(source, (snapshot) => snapshot);
  const snapshot = followSnapshot(source, options?.staleWhileRevalidate === true);
  // A computed rather than a read-only ref: Pinia takes a ref for state, and would watch every row
  // deeply.
  return computed(() => snapshot.value);
}

/**
 * Read one derived value from a live-query snapshot. Where `useLiveQuery` changes on every new
 * snapshot, this changes only when the selection does: a row count, one row by key, the ids of a
 * list.
 */
export function useLiveSelector<TSnapshot, TSelected>(
  source: MaybeRefOrGetter<LiveExternalStore<TSnapshot>>,
  options: UseLiveSelectorOptions<TSnapshot, TSelected>,
): Readonly<ShallowRef<TSelected>> {
  const { select, isEqual = Object.is } = options;
  if (isServerRender()) return serverRef(source, select);
  const snapshot = followSnapshot(source, false);
  let previous: { readonly value: TSelected } | undefined;
  return computed(() => {
    const next = select(snapshot.value);
    if (previous === undefined || !isEqual(previous.value, next)) previous = { value: next };
    return previous.value;
  });
}

/**
 * The renderer provides this context to the app it renders. `typeof window` would be wrong both
 * ways: some servers define it, and a worker that runs Vue does not.
 */
function isServerRender(): boolean {
  return hasInjectionContext() && inject<unknown>(ssrContextKey, null) !== null;
}

/**
 * Reads the store each time, because nothing tells a server render that rows have arrived. It
 * renders once, so there is no earlier value for `staleWhileRevalidate` or `isEqual` to keep.
 */
function serverRef<TSnapshot, TValue>(
  source: MaybeRefOrGetter<LiveExternalStore<TSnapshot>>,
  read: (snapshot: TSnapshot) => TValue,
): Readonly<ShallowRef<TValue>> {
  const store = shallowRef() as ShallowRef<LiveExternalStore<TSnapshot>>;
  // A `sync` watcher is the one kind Vue keeps through a server render, and it stops it after.
  // Before 3.5.30 it does not stop one made after an `await` in `setup`. A computed would run the
  // source again after any write, and so make stores nobody asked for.
  watch(
    () => resolveStore(source),
    (next) => {
      store.value = next;
    },
    { immediate: true, flush: "sync" },
  );
  return toRef(() => read(store.value.getSnapshot()));
}

/** A store held in `ref()` or `reactive()` arrives as a deep proxy, which would proxy its rows. */
function resolveStore<TSnapshot>(
  source: MaybeRefOrGetter<LiveExternalStore<TSnapshot>>,
): LiveExternalStore<TSnapshot> {
  return toRaw(toValue(source));
}

/** The current store's snapshot, kept up to date until the surrounding scope stops. */
function followSnapshot<TSnapshot>(
  source: MaybeRefOrGetter<LiveExternalStore<TSnapshot>>,
  keepReady: boolean,
): ShallowRef<TSnapshot> {
  const shown = shallowRef() as ShallowRef<TSnapshot>;
  const scope = getCurrentScope();
  let lastReady: TSnapshot | undefined;
  // The default `pre` flush runs before the component renders, and once however many of the
  // source's inputs changed. A `sync` watcher would make and start a store for each of them.
  watch(
    () => resolveStore(source),
    (store, _previous, onCleanup) => {
      const show = () => {
        const snapshot = store.getSnapshot();
        const status = (snapshot as { readonly status?: unknown } | null)?.status;
        if (keepReady && status === "ready") lastReady = snapshot;
        shown.value = status === "loading" && lastReady !== undefined ? lastReady : snapshot;
      };
      // `show` runs the caller's sync watchers, and one may stop this scope. Vue would then never
      // run a cleanup added later.
      const ended = () => scope?.active === false;
      // Before subscribing, which a closed store refuses, and which makes an idle one load again
      // and so hides the rows it still holds.
      show();
      if (ended()) return;
      const unsubscribe = store.subscribe(show);
      if (ended()) {
        unsubscribe();
        return;
      }
      onCleanup(unsubscribe);
      // After it, for a snapshot published in between.
      show();
    },
    { immediate: true },
  );
  return shown;
}
