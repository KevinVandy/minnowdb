/** The structural contract every adapter accepts, as each adapter package declares it. */
export interface ExternalStore<out TSnapshot> {
  readonly getSnapshot: () => TSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
}

/** A type, not an interface, so that it satisfies the row types `db.liveQuery()` accepts. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type Item = { readonly id: number; readonly name: string };

/** The part of a live query's snapshot an adapter may depend on. */
export interface ItemsSnapshot {
  readonly status: "loading" | "ready" | "error";
  readonly rows: readonly Item[];
}

export type ItemsStore = ExternalStore<ItemsSnapshot>;

/** A store the test drives by hand, and what the adapter under test did with it. */
export interface ControlledStore {
  readonly store: ItemsStore;
  /** Replaces the snapshot and tells every subscriber. */
  publish(snapshot: ItemsSnapshot): void;
  /** Subscriptions open now. */
  subscribers(): number;
  /** Subscriptions ever opened. */
  subscriptions(): number;
}

export function controlledStore(
  initial: ItemsSnapshot,
  onSubscribe?: (self: ControlledStore) => void,
): ControlledStore {
  let snapshot = initial;
  let opened = 0;
  const listeners = new Set<() => void>();
  const self: ControlledStore = {
    store: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        // One entry per subscription, even if an adapter passes the same function twice.
        const entry = () => {
          listener();
        };
        listeners.add(entry);
        opened += 1;
        onSubscribe?.(self);
        return () => {
          listeners.delete(entry);
        };
      },
    },
    publish: (next) => {
      snapshot = next;
      for (const listener of [...listeners]) listener();
    },
    subscribers: () => listeners.size,
    subscriptions: () => opened,
  };
  return self;
}

export const loading = (): ItemsSnapshot => ({ status: "loading", rows: [] });
export const ready = (...names: readonly string[]): ItemsSnapshot => ({
  status: "ready",
  rows: names.map((name, index) => ({ id: index + 1, name })),
});
export const failed = (): ItemsSnapshot => ({ status: "error", rows: [] });
