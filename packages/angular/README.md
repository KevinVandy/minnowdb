# @minnowdb/angular

Angular signals for Minnow live queries. `injectLiveQuery` returns a signal of the whole snapshot,
and `injectLiveSelector` returns a signal of one value derived from it. Both work with zoneless
change detection and `OnPush` components.

```bash
npm install @minnowdb/core @minnowdb/angular @angular/core
```

```ts
import { Component, input } from "@angular/core";
import { injectLiveQuery, type LiveExternalStore } from "@minnowdb/angular";

interface ProductsSnapshot {
  readonly status: "loading" | "ready" | "error";
  readonly rows: readonly { readonly id: number; readonly name: string }[];
}

@Component({
  selector: "app-products",
  template: `
    @for (product of products().rows; track product.id) {
      <p>{{ product.name }}</p>
    }
  `,
})
export class Products {
  // Pass the store that db.liveQuery() returns.
  readonly store = input.required<LiveExternalStore<ProductsSnapshot>>();
  readonly products = injectLiveQuery(this.store);
}
```

It supports Angular 22.

See the [Angular guide](https://minnowdb.com/docs/extensions/angular/) for setup and examples.

## License

MIT
