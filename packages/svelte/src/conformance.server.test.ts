import { describeServerContract } from "@minnowdb/adapter-conformance";
import { render } from "svelte/server";
import QueryView from "./QueryView.test.svelte";
import SelectorView from "./SelectorView.test.svelte";

const onrender = () => undefined;

describeServerContract({
  query: (store) =>
    render(QueryView, { props: { source: () => store, options: {}, onrender } }).body,
  selector: (store, options) =>
    render(SelectorView, { props: { source: () => store, options, onrender } }).body,
});
