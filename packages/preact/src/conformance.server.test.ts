import { describeServerContract } from "@minnowdb/adapter-conformance";
import { h, type VNode } from "preact";
import { renderToString } from "preact-render-to-string";
import { useLiveQuery, useLiveSelector } from "./index.js";

describeServerContract({
  query: (store) => {
    function View(): VNode {
      const { status, rows } = useLiveQuery(store);
      return h("p", null, status, ...rows.map((row) => row.name));
    }
    return renderToString(h(View, null));
  },
  selector: (store, options) => {
    function View(): VNode {
      return h("p", null, useLiveSelector(store, options));
    }
    return renderToString(h(View, null));
  },
});
