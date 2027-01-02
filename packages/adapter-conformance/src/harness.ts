import type { ItemsSnapshot, ItemsStore } from "./store.js";

/** A mounted component that reads one live query through the adapter under test. */
export interface AdapterView {
  /** The value the component rendered last. */
  value(): unknown;
  /** How many times the component, or the part of it that reads the value, has rendered. */
  renders(): number;
  /** Gives the mounted component another store, the way its framework changes an input. */
  swap(store: ItemsStore): void | Promise<void>;
  /** Resolves once the framework has rendered everything pending. */
  settle(): Promise<void>;
  unmount(): void | Promise<void>;
}

export interface QueryOptions {
  readonly staleWhileRevalidate?: boolean;
}

export interface SelectorOptions {
  readonly select: (snapshot: ItemsSnapshot) => unknown;
  readonly isEqual?: (previous: unknown, next: unknown) => boolean;
}

/** What an adapter's tests supply: how to mount a component in its framework. */
export interface AdapterHarness {
  /** Mounts a component that renders the whole snapshot. */
  query(store: ItemsStore, options: QueryOptions): AdapterView | Promise<AdapterView>;
  /** Mounts a component that renders a selection. */
  selector(store: ItemsStore, options: SelectorOptions): AdapterView | Promise<AdapterView>;
}

/** How to render the same two components to markup on a server. */
export interface ServerHarness {
  /** Markup that holds the status and every row's name. */
  query(store: ItemsStore): string | Promise<string>;
  /** Markup that holds the selection. */
  selector(
    store: ItemsStore,
    options: { readonly select: (snapshot: ItemsSnapshot) => string },
  ): string | Promise<string>;
}
