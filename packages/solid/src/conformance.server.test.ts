import { createComponent, escape, renderToString, ssr, ssrHydrationKey } from "@solidjs/web";
import { expect, it } from "vitest";
import {
  controlledStore,
  describeServerContract,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { useLiveQuery, useLiveSelector } from "./index.js";
import { failOnConsole, served, servedMarkup } from "./testing.test.fixture.js";

failOnConsole();

/** The calls Solid's compiler emits for `<p>{text()}</p>` in a server build. */
const paragraph = (text: () => string) =>
  ssr(["<p", ">", "</p>"], ssrHydrationKey(), () => escape(text()) as string);

function renderQuery(store: ItemsStore): string {
  function View() {
    const items = useLiveQuery(store);
    return paragraph(
      () =>
        `${items().status}: ${items()
          .rows.map((row) => row.name)
          .join()}`,
    );
  }
  return renderToString(() => createComponent(View, {}));
}

describeServerContract({
  query: renderQuery,
  selector: (store, options) => {
    function View() {
      return paragraph(useLiveSelector(store, options));
    }
    return renderToString(() => createComponent(View, {}));
  },
});

it("renders the markup the hydration test claims, and never iterates an async-iterable store", () => {
  const items = controlledStore(served);
  const store = {
    ...items.store,
    [Symbol.asyncIterator]: () => {
      throw new Error("iterated");
    },
  };
  expect(renderQuery(store)).toBe(servedMarkup);
});
