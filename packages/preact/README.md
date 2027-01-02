# @minnowdb/preact

Preact hooks for Minnow live queries. `useLiveQuery` returns the whole snapshot and renders again
for each new one. `useLiveSelector` returns a value you derive from the snapshot and renders again
only when that value changes.

```bash
npm install @minnowdb/core @minnowdb/preact preact
```

```tsx
import { useLiveQuery } from "@minnowdb/preact";

const orders = db.liveQuery("SELECT order_id, status FROM orders ORDER BY order_id");

function Orders() {
  const snapshot = useLiveQuery(orders);
  if (snapshot.status === "loading") return <p>Loading</p>;
  if (snapshot.status === "error") return <p>Could not load orders</p>;
  return (
    <ul>
      {snapshot.rows.map((order) => (
        <li key={order.order_id}>{order.status}</li>
      ))}
    </ul>
  );
}
```

Supports Preact 11. The hooks do not need `preact/compat`.

See the [Preact guide](https://minnowdb.com/docs/extensions/preact/) for setup and examples.

## License

MIT
