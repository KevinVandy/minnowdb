<script lang="ts">
  import QueryView from "./QueryView.test.svelte";
  import type { LiveQueryProps } from "./views.test.svelte.js";

  const { onerror, ...props }: LiveQueryProps & { readonly onerror: (error: unknown) => void } =
    $props();
</script>

<svelte:boundary {onerror}>
  <QueryView {...props} />
  {#snippet failed()}
    <p>failed</p>
  {/snippet}
</svelte:boundary>
