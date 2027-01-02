<script>
  import { useLiveQuery } from "@minnowdb/svelte";

  let { store } = $props();
  const items = useLiveQuery(() => store);
</script>

<p>{items.current.rows.length} rows</p>
