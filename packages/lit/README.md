# @minnowdb/lit

Lit reactive controllers for Minnow live queries. `LiveQueryController` reads the whole snapshot,
with optional stale-while-revalidate support. `LiveSelectorController` updates the element only when
the value it selects changes.

```bash
npm install @minnowdb/core @minnowdb/lit lit
```

```ts
import { LitElement, html } from "lit";
import { LiveQueryController } from "@minnowdb/lit";
import { db } from "./db.js";

const tasks = db.liveQuery<{ id: number; title: string }>("SELECT id, title FROM tasks");

class TaskList extends LitElement {
  #tasks = new LiveQueryController(this, tasks);

  render() {
    const { status, rows } = this.#tasks.value;
    if (status === "loading") return html`<p>Loading</p>`;
    return html`<ul>
      ${rows.map((task) => html`<li>${task.title}</li>`)}
    </ul>`;
  }
}
customElements.define("task-list", TaskList);
```

A controller also accepts a function that returns a store, such as `() => this.store`, and follows
the store when it changes. Return the same store until you need another one. Controllers never close
a store.

Supports Lit 3.

See the [Lit guide](https://minnowdb.com/docs/extensions/lit/) for setup and examples.

## License

MIT
