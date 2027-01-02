import "@angular/compiler";
import { describeAdapterContract } from "@minnowdb/adapter-conformance";
import { injectLiveQuery, injectLiveSelector } from "./index.js";
import { mount } from "./view.test.fixture.js";

describeAdapterContract({
  query: (store, options) => mount((source) => injectLiveQuery(source, options), store),
  selector: (store, options) => mount((source) => injectLiveSelector(source, options), store),
});
