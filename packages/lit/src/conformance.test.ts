import { LitElement, html, type ReactiveControllerHost } from "lit";
import {
  describeAdapterContract,
  type AdapterView,
  type ItemsStore,
} from "@minnowdb/adapter-conformance";
import { LiveQueryController, LiveSelectorController } from "./index.js";

type Source = () => ItemsStore;
type CreateController = (
  host: ReactiveControllerHost,
  source: Source,
) => { readonly value: unknown };

class ContractView extends LitElement {
  static override readonly properties = { store: { attribute: false } };
  declare store: ItemsStore;
  renders = 0;
  rendered: unknown;
  readonly #live: { readonly value: unknown };

  constructor(create: CreateController) {
    super();
    this.#live = create(this, () => this.store);
  }

  override render() {
    this.renders += 1;
    this.rendered = this.#live.value;
    return html`<p>${JSON.stringify(this.rendered)}</p>`;
  }
}
customElements.define("contract-view", ContractView);

function mount(create: CreateController, store: ItemsStore): AdapterView {
  const view = new ContractView(create);
  view.store = store;
  document.body.append(view);
  return {
    value: () => view.rendered,
    renders: () => view.renders,
    swap: (next) => {
      view.store = next;
    },
    settle: async () => {
      // `updateComplete` resolves to false when the update asked for another one.
      while (!(await view.updateComplete));
    },
    unmount: () => {
      view.remove();
    },
  };
}

describeAdapterContract({
  query: (store, options) =>
    mount((host, source) => new LiveQueryController(host, source, options), store),
  selector: (store, options) =>
    mount((host, source) => new LiveSelectorController(host, source, options), store),
});
