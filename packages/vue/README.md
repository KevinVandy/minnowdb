# @minnowdb/vue

Vue composables for Minnow live queries. `useLiveQuery` returns a query's whole snapshot, and
`useLiveSelector` returns a value derived from it that changes only when the selection does. Both
return a read-only shallow ref, and both unsubscribe when the component unmounts.

```bash
npm install @minnowdb/core @minnowdb/vue vue
```

```vue
<script setup lang="ts">
import { onUnmounted } from "vue";
import { useLiveQuery } from "@minnowdb/vue";
import { db } from "./db";

const orders = db.liveQuery<{ order_id: number; total: number }>(
  "SELECT order_id, total FROM orders WHERE status = 'pending' ORDER BY order_id",
);
const live = useLiveQuery(orders);
onUnmounted(() => orders.close());
</script>

<template>
  <p v-if="live.status === 'loading'">Loading orders</p>
  <p v-else-if="live.status === 'error'">{{ String(live.error) }}</p>
  <ul v-else>
    <li v-for="order in live.rows" :key="order.order_id">{{ order.total }}</li>
  </ul>
</template>
```

Supports Vue 3, from 3.5. See the [Vue guide](https://minnowdb.com/docs/extensions/vue/) for setup
and examples.

## License

MIT
