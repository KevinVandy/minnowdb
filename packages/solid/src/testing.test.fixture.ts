import { afterEach, beforeEach, expect, vi, type MockInstance } from "vitest";
import { ready } from "@minnowdb/adapter-conformance";

/**
 * What the server renders and the browser claims. The two tests share it, so neither can drift. The
 * key counts the computations `useLiveQuery` creates before the element.
 */
export const served = ready("served");
export const servedMarkup = "<p _hk=5>ready: served</p>";

/** Solid reports misuse on the console in its development build, so any message is a failure. */
export function failOnConsole(): void {
  let spies: MockInstance[] = [];
  beforeEach(() => {
    spies = [vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
  });
  afterEach(() => {
    const messages = spies.flatMap((spy) => spy.mock.calls);
    for (const spy of spies) spy.mockRestore();
    expect(messages).toEqual([]);
  });
}
