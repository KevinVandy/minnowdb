import type { ReactiveController, ReactiveControllerHost } from "lit";

/** The framework-neutral contract implemented by Minnow live and keyed queries. */
export interface LiveExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * A store, or a function that returns one. The controller calls the function on every read and
 * follows the store it returns, so return the same store until the element needs another one. The
 * function may read the host's properties: its first call is in the host's first update, unless
 * the host reads `value` sooner. The controller subscribes in an update, so `shouldUpdate` must
 * not wait for data.
 */
export type LiveSource<TSnapshot> =
  LiveExternalStore<TSnapshot> | (() => LiveExternalStore<TSnapshot>);

export interface LiveQueryControllerOptions {
  /** Keep the last ready snapshot while the current store is loading. */
  readonly staleWhileRevalidate?: boolean;
}

export interface LiveSelectorControllerOptions<TSnapshot, TSelected> {
  /**
   * Derives what the element needs from the snapshot. It runs on every read of `value` and may
   * read the host's reactive properties. It gets every snapshot, including a loading one.
   */
  readonly select: (snapshot: TSnapshot) => TSelected;
  /** Compares two selections; defaults to `Object.is`. Pass a shallow comparer for derived arrays. */
  readonly isEqual?: (previous: TSelected, next: TSelected) => boolean;
}

/** What a field holds before its first value, because a selection may be `undefined`. */
const unset = Symbol();

abstract class LiveController<TSnapshot, TValue> implements ReactiveController {
  readonly #host: ReactiveControllerHost;
  readonly #source: LiveSource<TSnapshot>;
  readonly #select: (snapshot: TSnapshot) => TValue;
  readonly #isEqual: (previous: TValue, next: TValue) => boolean;
  readonly #onShown: ((value: TValue) => void) | undefined;
  #connected = false;
  #store: LiveExternalStore<TSnapshot> | undefined;
  #unsubscribe: (() => void) | undefined;
  /** The value read last. It stands while the next one equals it, as `#shownValue` does. */
  #value: TValue | typeof unset = unset;
  /**
   * The value of the host's last update, and the last snapshot known to give it. The snapshot is
   * unset until an update gets that far, and the host then needs another update whatever the value.
   */
  #shownSnapshot: TSnapshot | typeof unset = unset;
  #shownValue: TValue | typeof unset = unset;
  /** A request made during an update, which Lit drops, so `hostUpdated` makes it again. */
  #requested = false;

  constructor(
    host: ReactiveControllerHost,
    source: LiveSource<TSnapshot>,
    select: (snapshot: TSnapshot) => TValue,
    isEqual: (previous: TValue, next: TValue) => boolean,
    onShown?: (value: TValue) => void,
  ) {
    this.#host = host;
    this.#source = source;
    this.#select = select;
    this.#isEqual = isEqual;
    this.#onShown = onShown;
    host.addController(this);
  }

  /** The current value. Reading it never subscribes. */
  get value(): TValue {
    return this.#read(this.#currentStore().getSnapshot());
  }

  hostConnected(): void {
    this.#connected = true;
    // The properties `source` reads may not be set yet, so the first subscription waits for
    // `hostUpdate`. Lit's server renderer never calls that one.
    if (this.#shownSnapshot === unset) {
      this.#requestUpdate();
      return;
    }
    // A reconnect subscribes at once: a live store that is left and joined in the same turn, as
    // when an element moves, keeps its query running.
    try {
      this.#follow(this.#currentStore());
    } catch {
      // `hostUpdate` tries again, and its error rejects the host's `updateComplete`.
      this.#requestUpdate();
      return;
    }
    this.#changed();
  }

  hostDisconnected(): void {
    this.#connected = false;
    this.#unfollow();
  }

  /** Runs after the host's `willUpdate`, which may have changed what `source` and `select` read. */
  hostUpdate(): void {
    const store = this.#currentStore();
    const snapshot = store.getSnapshot();
    this.#shownSnapshot = unset;
    // Before `select`, which may throw on this snapshot but not on the next one.
    const follows = this.#connected && store !== this.#store;
    if (follows) this.#follow(store);
    this.#shownValue = this.#read(snapshot);
    this.#shownSnapshot = snapshot;
    this.#onShown?.(this.#shownValue);
    this.#requested = false;
    // The render that follows reads a snapshot published meanwhile, but `willUpdate` is over.
    if (follows) this.#changed();
  }

  hostUpdated(): void {
    if (this.#requested) this.#host.requestUpdate();
  }

  #currentStore(): LiveExternalStore<TSnapshot> {
    return typeof this.#source === "function" ? this.#source() : this.#source;
  }

  #read(snapshot: TSnapshot): TValue {
    const next = this.#select(snapshot);
    if (this.#shownValue !== unset && this.#isEqual(this.#shownValue, next)) {
      this.#value = this.#shownValue;
    } else if (this.#value === unset || !this.#isEqual(this.#value, next)) {
      this.#value = next;
    }
    return this.#value;
  }

  #follow(store: LiveExternalStore<TSnapshot>): void {
    this.#unfollow();
    const unsubscribe = store.subscribe(() => {
      this.#changed();
    });
    // Other code that ran meanwhile may have removed the element, or moved it and so subscribed.
    if (!this.#connected || this.#store !== undefined) {
      unsubscribe();
      return;
    }
    this.#unsubscribe = unsubscribe;
    this.#store = store;
  }

  #unfollow(): void {
    const unsubscribe = this.#unsubscribe;
    this.#unsubscribe = undefined;
    this.#store = undefined;
    unsubscribe?.();
  }

  /** Requests an update if the value differs from the one the host last rendered. */
  #changed(): void {
    try {
      const snapshot = this.#currentStore().getSnapshot();
      if (Object.is(snapshot, this.#shownSnapshot)) return;
      const value = this.#read(snapshot);
      if (this.#shownSnapshot !== unset && Object.is(value, this.#shownValue)) {
        // Lets go of the older snapshot, and the rows only it holds.
        this.#shownSnapshot = snapshot;
        return;
      }
    } catch {
      // `source` or `select` threw. The update runs them again, and reports the error.
    }
    this.#requestUpdate();
  }

  #requestUpdate(): void {
    this.#requested = true;
    this.#host.requestUpdate();
  }
}

/**
 * Reads a live query's snapshot in a Lit element. `value` is the store's own snapshot object, and
 * the element updates when the store replaces it.
 *
 * ```ts
 * readonly #items = new LiveQueryController(this, () => this.store);
 * ```
 */
export class LiveQueryController<TSnapshot> extends LiveController<TSnapshot, TSnapshot> {
  constructor(
    host: ReactiveControllerHost,
    source: LiveSource<TSnapshot>,
    options?: LiveQueryControllerOptions,
  ) {
    const keep = options?.staleWhileRevalidate === true;
    let ready: TSnapshot | undefined;
    super(
      host,
      source,
      (snapshot) => (statusOf(snapshot) === "loading" ? (ready ?? snapshot) : snapshot),
      Object.is,
      (shown) => {
        if (keep && statusOf(shown) === "ready") ready = shown;
      },
    );
  }
}

/**
 * Reads one derived value from a live query's snapshot. The element updates only when `isEqual`
 * says the selection changed, and `value` keeps the previous selection otherwise.
 *
 * ```ts
 * readonly #count = new LiveSelectorController(this, () => this.store, {
 *   select: (snapshot) => snapshot.rows.length,
 * });
 * ```
 */
export class LiveSelectorController<TSnapshot, TSelected> extends LiveController<
  TSnapshot,
  TSelected
> {
  constructor(
    host: ReactiveControllerHost,
    source: LiveSource<TSnapshot>,
    options: LiveSelectorControllerOptions<TSnapshot, TSelected>,
  ) {
    super(host, source, options.select, options.isEqual ?? Object.is);
  }
}

function statusOf(snapshot: unknown): unknown {
  return (snapshot as { readonly status?: unknown } | null)?.status;
}
