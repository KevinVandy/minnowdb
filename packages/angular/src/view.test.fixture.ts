import {
  ChangeDetectionStrategy,
  Component,
  ErrorHandler,
  Input,
  createComponent,
  input,
  type Signal,
} from "@angular/core";
import { createApplication } from "@angular/platform-browser";
import type { AdapterView, ItemsStore } from "@minnowdb/adapter-conformance";

export interface MountedView extends AdapterView {
  /** What Angular gave the application's `ErrorHandler`. */
  readonly errors: readonly unknown[];
}

/**
 * Mounts an OnPush component in a zoneless application. Its store is a required signal input,
 * which Angular sets after the constructor has run, so an adapter that reads it early throws.
 */
export async function mount(
  read: (store: Signal<ItemsStore>) => Signal<unknown>,
  store: ItemsStore,
): Promise<MountedView> {
  let value: unknown;
  let renders = 0;
  class View {
    readonly store = input.required<ItemsStore>();
    readonly value = read(this.store);
    render(next: unknown): string {
      value = next;
      renders += 1;
      return "";
    }
  }
  // What the Angular compiler writes for a signal input. Its JIT mode cannot find one by itself.
  const metadata = { isSignal: true, alias: "store", required: true } as Input;
  (Input(metadata) as PropertyDecorator)(View.prototype, "store");
  Component({
    selector: "test-view",
    template: "{{ render(value()) }}",
    changeDetection: ChangeDetectionStrategy.OnPush,
  })(View);

  const errors: unknown[] = [];
  const handler: ErrorHandler = { handleError: (error) => errors.push(error) };
  const app = await createApplication({
    providers: [{ provide: ErrorHandler, useValue: handler }],
  });
  const component = createComponent(View, { environmentInjector: app.injector });
  component.setInput("store", store);
  app.attachView(component.hostView);
  return {
    errors,
    value: () => value,
    renders: () => renders,
    swap: (next) => {
      component.setInput("store", next);
    },
    // No `tick()`: an update that does not schedule its own change detection must fail.
    settle: () => app.whenStable(),
    unmount: () => {
      component.destroy();
      app.destroy();
    },
  };
}
