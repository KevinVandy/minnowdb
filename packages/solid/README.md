# @minnowdb/solid

Solid bindings for Minnow live queries. `useLiveQuery` returns an accessor for the whole snapshot.
`useLiveSelector` returns an accessor for a value derived from it, and notifies only when that value
changes. Both unsubscribe with the component and never close the store.

```bash
npm install @minnowdb/core @minnowdb/solid solid-js
```

```tsx
import type { MinnowDatabase } from "@minnowdb/core";
import { useLiveQuery } from "@minnowdb/solid";
import { For, onCleanup, Show } from "solid-js";

export function Products(props: { db: MinnowDatabase }) {
  const products = useLiveQuery(() => {
    const store = props.db.liveQuery<{ name: string }>("SELECT name FROM products ORDER BY name");
    onCleanup(() => void store.close());
    return store;
  });
  return (
    <Show when={products().status !== "error"} fallback={<p>Could not load products.</p>}>
      <ul>
        <For each={products().rows}>{(product) => <li>{product.name}</li>}</For>
      </ul>
    </Show>
  );
}
```

Requires Solid 2.

See the [Solid guide](https://minnowdb.com/docs/extensions/solid/) for setup and examples.

## License

MIT
