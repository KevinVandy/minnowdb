import { controlledStore, ready } from "@minnowdb/adapter-conformance";
import { h, hydrate, render } from "preact";
import { Suspense } from "preact/compat";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { useLiveQuery } from "./index.js";

// Preact cleans up the effects of a suspended tree and runs them again when it is revealed.
it("unsubscribes while a sibling suspends, and catches up when it is revealed", async () => {
  const items = controlledStore(ready("first"));
  const container = document.createElement("div");
  let pending: Promise<void> | undefined;
  let resume: () => void = () => undefined;
  const Sibling = () => {
    // Suspense works by throwing a promise.
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (pending !== undefined) throw pending;
    return null;
  };
  const View = () => h("p", null, useLiveQuery(items.store).rows[0]?.name);
  const show = () =>
    act(() => {
      render(h(Suspense, { fallback: "waiting" }, h(View, null), h(Sibling, null)), container);
    });
  await show();
  expect(container.textContent).toBe("first");

  pending = new Promise((resolve) => {
    resume = resolve;
  });
  await show();
  expect(container.textContent).toBe("waiting");
  expect(items.subscribers()).toBe(0);
  items.publish(ready("second"));

  await act(async () => {
    const settled = pending;
    pending = undefined;
    resume();
    await settled;
  });
  expect(container.textContent).toBe("second");
  expect(items.subscribers()).toBe(1);

  await act(() => {
    render(null, container);
  });
  expect(items.subscribers()).toBe(0);
});

it.each([
  ["render", render, "waiting"],
  ["hydration", hydrate, "server"],
])("subscribes once when the component itself suspends on its first %s", async (_, start, held) => {
  const items = controlledStore(ready("first"));
  const container = document.createElement("div");
  container.innerHTML = start === hydrate ? "<p>server</p>" : "";
  let resume: () => void = () => undefined;
  let pending: Promise<void> | undefined = new Promise((resolve) => {
    resume = resolve;
  });
  const View = () => {
    const name = useLiveQuery(items.store).rows[0]?.name;
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (pending !== undefined) throw pending;
    return h("p", null, name);
  };
  const Parent = () => h(View, null);
  const tree = () => h(Suspense, { fallback: "waiting" }, h(Parent, null));
  await act(() => {
    start(tree(), container);
    // Each render runs the effects the one before it left behind, with nothing committed yet.
    render(tree(), container);
    render(tree(), container);
  });
  expect(container.textContent).toBe(held);

  await act(async () => {
    const settled = pending;
    pending = undefined;
    resume();
    await settled;
  });
  expect(container.textContent).toBe("first");
  expect(items.subscribers()).toBe(1);

  await act(() => {
    render(null, container);
  });
  expect(items.subscribers()).toBe(0);
});
