import "@angular/compiler";
import { Component, type Signal } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { provideServerRendering, renderApplication } from "@angular/platform-server";
import { describeServerContract } from "@minnowdb/adapter-conformance";
import { injectLiveQuery, injectLiveSelector } from "./index.js";

/** The markup inside the component. Angular writes `ng-server-context="other"` on its element. */
async function render(template: string, read: () => Signal<unknown>): Promise<string> {
  class View {
    readonly value = read();
  }
  Component({ selector: "test-view", template })(View);
  const page = await renderApplication(
    (context) => bootstrapApplication(View, { providers: [provideServerRendering()] }, context),
    { document: "<test-view></test-view>" },
  );
  return /<test-view[^>]*>(.*)<\/test-view>/s.exec(page)?.[1] ?? "";
}

describeServerContract({
  query: (store) =>
    render("{{ value().status }} @for (row of value().rows; track row.id) {{{ row.name }}}", () =>
      injectLiveQuery(store),
    ),
  selector: (store, options) => render("{{ value() }}", () => injectLiveSelector(store, options)),
});
