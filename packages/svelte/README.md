# @minnowdb/svelte

Svelte runes for Minnow live queries. `useLiveQuery` reads the whole snapshot and `useLiveSelector`
reads a value derived from it. Both return an object whose `current` updates with the query.

```bash
npm install @minnowdb/core @minnowdb/svelte svelte
```

```svelte
<script lang="ts">
  import { useLiveQuery } from "@minnowdb/svelte";
  import { db } from "./db";

  const customers = useLiveQuery(db.liveQuery("SELECT customer_id, name FROM customers"));
</script>

{#if customers.current.status === "ready"}
  {#each customers.current.rows as customer (customer.customer_id)}
    <p>{customer.name}</p>
  {/each}
{/if}
```

Requires Svelte 5.36.13 or later in the 5.x line. The package ships runes, so your bundler must
compile Svelte. SvelteKit and `@sveltejs/vite-plugin-svelte` do.

See the [Svelte guide](https://minnowdb.com/docs/extensions/svelte/) for setup and examples.

## License

MIT
