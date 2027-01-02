<script lang="ts">
  import type { ItemsSnapshot, LiveQueryProps } from "./views.test.svelte.js";
  import { useLiveQuery } from "./index.js";

  const props: LiveQueryProps = $props();
  // svelte-ignore state_referenced_locally
  const live = useLiveQuery(props.source, props.options);

  const show = (snapshot: ItemsSnapshot) => {
    props.onrender(snapshot);
    return [snapshot.status, ...snapshot.rows.map((row) => row.name)].join(" ");
  };
</script>

<p>{show(live.current)}</p>
