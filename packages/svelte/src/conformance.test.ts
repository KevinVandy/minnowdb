import { describeAdapterContract } from "@minnowdb/adapter-conformance";
import QueryView from "./QueryView.test.svelte";
import SelectorView from "./SelectorView.test.svelte";
import { mountView } from "./views.test.svelte.js";

describeAdapterContract({
  query: (store, options) => mountView(QueryView, store, options),
  selector: (store, options) => mountView(SelectorView, store, options),
});
