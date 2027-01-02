import { expect, it } from "vitest";

// The other test files load `@angular/compiler`, which hides an import that needs it.
it("loads without the Angular compiler", async () => {
  await expect(import("./index.js")).resolves.toHaveProperty("injectLiveQuery");
});
