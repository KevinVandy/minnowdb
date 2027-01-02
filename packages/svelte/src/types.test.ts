import { MinnowDatabase } from "@minnowdb/core";
import type { ItemsSnapshot, ItemsStore } from "@minnowdb/adapter-conformance";
import { expectTypeOf, it } from "vitest";
import { useLiveQuery, useLiveSelector, type LiveExternalStore } from "./index.js";

type Snapshot =
  | { readonly status: "loading"; readonly rows: readonly [] }
  | { readonly status: "ready"; readonly rows: ReadonlyArray<{ readonly id: number }> }
  | { readonly status: "error"; readonly error: Error };

// Only the compiler reads this: each call infers its types from the store alone.
function checkTypes(store: LiveExternalStore<Snapshot>, db: MinnowDatabase): void {
  const live = useLiveQuery(store, { staleWhileRevalidate: true });
  expectTypeOf(live).toEqualTypeOf<{ readonly current: Snapshot }>();
  expectTypeOf(useLiveQuery(() => store)).toEqualTypeOf<{ readonly current: Snapshot }>();
  const snapshot = live.current;
  if (snapshot.status === "ready") {
    expectTypeOf(snapshot.rows[0]).toEqualTypeOf<{ readonly id: number } | undefined>();
  }
  if (snapshot.status === "error") expectTypeOf(snapshot.error).toEqualTypeOf<Error>();

  const ids = useLiveSelector(() => store, {
    select: (next) => {
      expectTypeOf(next).toEqualTypeOf<Snapshot>();
      return next.status === "ready" ? next.rows.map((row) => row.id) : [];
    },
    isEqual: (previous, next) => {
      expectTypeOf(previous).toEqualTypeOf<number[]>();
      return previous.length === next.length;
    },
  });
  expectTypeOf(ids).toEqualTypeOf<{ readonly current: number[] }>();

  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  type Row = { id: number; name: string };
  const keyed = useLiveQuery(() => db.liveQuery<Row>("SELECT id, name FROM items")).current;
  if (keyed.status === "ready") expectTypeOf(keyed.rows).toEqualTypeOf<readonly Row[]>();
}

it("infers snapshots and selections from the store", () => {
  expectTypeOf(checkTypes).returns.toBeVoid();
  expectTypeOf<ItemsStore>().toExtend<LiveExternalStore<ItemsSnapshot>>();
});
