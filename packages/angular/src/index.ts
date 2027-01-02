import {
  DestroyRef,
  PLATFORM_ID,
  assertInInjectionContext,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from "@angular/core";

/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * A store, or a signal or other function that returns one. When it returns a different store, the
 * adapter unsubscribes from the old one and follows the new one.
 */
export type LiveSource<TSnapshot> =
  LiveExternalStore<TSnapshot> | (() => LiveExternalStore<TSnapshot>);

export interface InjectLiveQueryOptions {
  /** Keep the last ready snapshot while a different store performs its first load. */
  readonly staleWhileRevalidate?: boolean;
}

export interface InjectLiveSelectorOptions<TSnapshot, TSelected> {
  /**
   * Derives a value from the snapshot. It runs again when the snapshot changes, or when a signal
   * it reads changes.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

interface StatusSnapshot {
  readonly status: "loading" | "ready" | "error";
}

/** The current store's snapshot, by reference, subscribed for the life of the injection context. */
function followSource<TSnapshot>(source: LiveSource<TSnapshot>): Signal<TSnapshot> {
  // Read on demand, because a required input has no value yet while its component is constructed.
  const store = computed(() => (typeof source === "function" ? source() : source));
  const changes = signal(0);
  let refused:
    { readonly store: LiveExternalStore<TSnapshot>; readonly error: unknown } | undefined;
  // An effect also runs during a server render, where the subscription would start a live query.
  // `isPlatformServer` makes this comparison too, but importing `@angular/common` at run time needs
  // the Angular linker or compiler.
  if (inject(PLATFORM_ID) !== "server") {
    const destroyRef = inject(DestroyRef);
    const changed = () => {
      changes.update((count) => count + 1);
    };
    effect((onCleanup) => {
      refused = undefined;
      let current: LiveExternalStore<TSnapshot>;
      // An error thrown from here would keep the effects of later components from running. Reading
      // the signal throws it instead.
      try {
        current = store();
      } catch {
        return;
      }
      // Subscribing can call other listeners, whose signal reads are not this effect's.
      untracked(() => {
        try {
          const unsubscribe = current.subscribe(changed);
          // If one of them destroyed this context, its cleanup has already run.
          if (destroyRef.destroyed) unsubscribe();
          else onCleanup(unsubscribe);
        } catch (error) {
          refused = { store: current, error };
        }
      });
      // The store may have published between the first read and this subscription.
      changed();
    });
  }
  return computed(() => {
    changes();
    const current = store();
    if (refused?.store === current) throw refused.error;
    return current.getSnapshot();
  });
}

/**
 * Reads a Minnow live query as a signal of its snapshot. Call it in an injection context, such as a
 * field initializer. It unsubscribes when that context is destroyed, and never closes the store.
 *
 * A store that is already closed refuses the subscription, and reading the signal throws its error.
 * In a template, Angular gives that error to the `ErrorHandler`, and to the nearest `@boundary` block
 * in versions that have one.
 */
export function injectLiveQuery<TSnapshot>(
  source: LiveSource<TSnapshot>,
  options?: InjectLiveQueryOptions,
): Signal<TSnapshot> {
  assertInInjectionContext(injectLiveQuery);
  const snapshot = followSource(source);
  if (options?.staleWhileRevalidate !== true) return snapshot;
  let lastReady: TSnapshot | undefined;
  return computed(() => {
    const current = snapshot();
    const status = (current as StatusSnapshot | null)?.status;
    if (status === "ready") lastReady = current;
    return status === "loading" && lastReady !== undefined ? lastReady : current;
  });
}

/**
 * Reads one derived value from a live query's snapshot. The signal changes only when `isEqual` says
 * that the selection did, so a template that reads a row count ignores an edit to one row.
 */
export function injectLiveSelector<TSnapshot, TSelected>(
  source: LiveSource<TSnapshot>,
  options: InjectLiveSelectorOptions<TSnapshot, TSelected>,
): Signal<TSelected> {
  assertInInjectionContext(injectLiveSelector);
  const { select, isEqual = Object.is } = options;
  const snapshot = followSource(source);
  return computed(() => select(snapshot()), { equal: isEqual });
}
