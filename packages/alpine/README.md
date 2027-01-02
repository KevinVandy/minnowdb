# @minnowdb/alpine

Reads Minnow live queries in Alpine.js components. `createLiveQuery` returns the whole snapshot, and
`createLiveSelector` returns a value derived from it that changes only when the selection does.

```bash
npm install @minnowdb/core @minnowdb/alpine alpinejs
```

```js
import Alpine from "alpinejs";
import { createLiveQuery, minnowPlugin } from "@minnowdb/alpine";

// `db` is an open MinnowDatabase.
const latest = db.liveQuery(
  "SELECT order_id, total FROM orders ORDER BY placed_at DESC LIMIT 10",
  [],
  { key: "order_id" },
);

Alpine.plugin(minnowPlugin);
Alpine.data("orders", () => ({
  orders: null,
  init() {
    this.orders = createLiveQuery(latest);
  },
  destroy() {
    this.orders?.destroy();
  },
}));
Alpine.start();
```

```html
<ul x-data="orders">
  <template x-for="order in orders.value.rows" :key="order.order_id">
    <li x-text="order.total"></li>
  </template>
</ul>
```

Create the live query in `init()`. Alpine's morph plugin can evaluate the component's data on a copy
that it never destroys. Alpine 3.17.3 and later skip `init()` there. Earlier versions run it, and
leave a subscription open.

Give the live query a `key`, as above, when `x-for` lists its rows. Alpine wraps the rows of a query
without one in proxies.

`$watch` converts the value it watches to JSON, and a `BIGINT` in it makes Alpine stop updating the
whole page. Watch a value without one, such as `orders.value.rows.length`.

Requires Alpine.js 3.13 or a later 3.x release.

See the [Alpine guide](https://minnowdb.com/docs/extensions/alpine/) for setup and examples.

## License

MIT
