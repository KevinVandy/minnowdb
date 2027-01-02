<script lang="ts">
  import type { LiveSelectorProps } from "./views.test.svelte.js";
  import { useLiveSelector } from "./index.js";

  const props: LiveSelectorProps = $props();
  // svelte-ignore state_referenced_locally
  const live = useLiveSelector(props.source, props.options);

  const show = (selected: unknown) => {
    props.onrender(selected);
    return String(selected);
  };
</script>

<p>{show(live.current)}</p>
