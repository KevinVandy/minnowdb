/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

/** A store, or a function that returns one. The function runs again when Alpine state it read changes. */
export type LiveSource<TSnapshot> =
  LiveExternalStore<TSnapshot> | (() => LiveExternalStore<TSnapshot>);

/** A value Alpine expressions and effects follow, until `destroy()` ends its subscription. */
export interface LiveValue<out TValue> {
  readonly value: TValue;
  /** Unsubscribes and keeps the last value. Call it from the component's own `destroy()`. */
  readonly destroy: () => void;
}

export interface CreateLiveQueryOptions {
  /** Keep the previous ready snapshot while a different store performs its first load. */
  readonly staleWhileRevalidate?: boolean;
}

export interface CreateLiveSelectorOptions<TSnapshot, TSelected> {
  /**
   * Derives what the component needs from the snapshot. Expressions that read `.value` run again
   * only when the derived value differs, as decided by `isEqual`. Alpine state read here selects
   * again when it changes.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

/** The part of Alpine this package uses, so that `@types/alpinejs` stays optional. */
export interface AlpineReactivity {
  reactive<T>(value: T): T;
  raw<T>(value: T): T;
  effect(run: () => void): () => void;
  release(effect: () => void): void;
}

let pluginAlpine: AlpineReactivity | undefined;

/** Records the page's Alpine. Call `Alpine.plugin(minnowPlugin)` before `Alpine.start()`. */
export function minnowPlugin(alpine: AlpineReactivity): void {
  pluginAlpine = alpine;
}

/** An import here would load a second Alpine beside one from a script tag, with its own reactivity. */
function pageAlpine(): AlpineReactivity {
  const alpine = pluginAlpine ?? (globalThis as { Alpine?: AlpineReactivity }).Alpine;
  if (alpine === undefined)
    throw new Error(
      "Alpine was not found. Call Alpine.plugin(minnowPlugin) before Alpine.start(), or set window.Alpine",
    );
  return alpine;
}

const unsubscribed = () => undefined;

function follow<TSnapshot, TValue>(
  source: LiveSource<TSnapshot>,
  read: (snapshot: TSnapshot) => TValue,
  isEqual: (previous: TValue, next: TValue) => boolean,
): LiveValue<TValue> {
  const alpine = pageAlpine();
  const shown = alpine.reactive({ version: 0 });
  let store: LiveExternalStore<TSnapshot> | undefined;
  let unsubscribe: () => void = unsubscribed;
  let current: { readonly value: TValue } | undefined;
  let version = 0;
  let starting = true;
  let failure: { readonly error: unknown } | undefined;
  let destroyed = false;
  // The source, the stores, `read`, and `isEqual` are other people's code, and any of them may call
  // `destroy()`. A function, because TypeScript would assume that they leave the variable alone.
  const isDestroyed = () => destroyed;

  const stopFollowing = () => {
    const stop = unsubscribe;
    unsubscribe = unsubscribed;
    stop();
  };

  // A throw inside Alpine's update queue stops the queue for the whole page. The first run throws
  // to the caller, and a later one reports its error the way Alpine reports an expression's.
  const effect = (run: () => void) =>
    alpine.effect(() => {
      // Alpine still runs an effect that was queued before its release.
      if (destroyed) return;
      try {
        run();
      } catch (error) {
        if (starting) failure = { error };
        else
          setTimeout(() => {
            throw error;
          });
      }
    });

  const update = effect(() => {
    if (store === undefined) return;
    const next = read(store.getSnapshot());
    if (current !== undefined && isEqual(current.value, next)) return;
    if (isDestroyed()) return;
    current = { value: next };
    // Nothing has read the first value yet.
    if (starting) return;
    version += 1;
    // Alpine's queue drops an effect that already ran in the flush under way, so a reader that ran
    // before this would keep the old value. By the next microtask that flush is over.
    queueMicrotask(() => {
      shown.version = version;
    });
  });

  const subscribe = effect(() => {
    // `x-data` hands out deep proxies, and a store must not run behind one.
    const next = alpine.raw(typeof source === "function" ? source() : source);
    if (next === store) return;
    stopFollowing();
    if (isDestroyed()) return;
    store = next;
    try {
      unsubscribe = next.subscribe(update);
    } finally {
      // Last, so that a closed store's error is the one thrown when `read` fails on it too.
      update();
    }
    if (isDestroyed()) stopFollowing();
  });
  starting = false;

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    alpine.release(subscribe);
    alpine.release(update);
    stopFollowing();
  };
  if (failure !== undefined) {
    destroy();
    throw failure.error;
  }

  const live: LiveValue<TValue> = {
    get value() {
      void shown.version;
      return (current as { readonly value: TValue }).value;
    },
    destroy,
  };
  // Vue's mark for an object it must not proxy. It keeps `.value` the store's own object in `x-data`.
  return Object.defineProperty(live, "__v_skip", { value: true });
}

/**
 * Reads a Minnow live-query snapshot. Put the result in `x-data` and read `.value` in expressions.
 */
export function createLiveQuery<TSnapshot>(
  source: LiveSource<TSnapshot>,
  options?: CreateLiveQueryOptions,
): LiveValue<TSnapshot> {
  const keep = options?.staleWhileRevalidate === true;
  let ready: TSnapshot | undefined;
  return follow(
    source,
    (snapshot) => {
      const status = (snapshot as { readonly status?: unknown } | null)?.status;
      if (keep && status === "ready") ready = snapshot;
      return status === "loading" ? (ready ?? snapshot) : snapshot;
    },
    Object.is,
  );
}

/** Reads one value derived from a live-query snapshot, which changes only when the selection does. */
export function createLiveSelector<TSnapshot, TSelected>(
  source: LiveSource<TSnapshot>,
  options: CreateLiveSelectorOptions<TSnapshot, TSelected>,
): LiveValue<TSelected> {
  const { select, isEqual = Object.is } = options;
  return follow(source, select, isEqual);
}
