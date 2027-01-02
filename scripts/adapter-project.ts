/**
 * The Vitest project of one framework adapter package. Each adapter has its own, because some need
 * their framework's compiler or its browser build, and those stay out of the root manifest and the
 * `unit` project.
 *
 * A package has a `vitest.config.ts` for its DOM tests and, when its framework renders on a
 * server, a `vitest.server.config.ts` for `*.server.test.ts`, which load the framework as Node
 * does.
 */
import { availableParallelism } from "node:os";
import { configDefaults, defineProject, type UserProjectConfigExport } from "vitest/config";
import type { PluginOption } from "vite";

export interface AdapterProjectOptions {
  /** The package's directory name. */
  readonly name: string;
  /** Run the package's `*.server.test.ts` files in Node instead of its DOM tests. */
  readonly server?: boolean;
  readonly plugins?: PluginOption[];
  /** Resolve the `browser` export condition, for a framework whose Node build renders once. */
  readonly browser?: boolean;
  /** Dependencies Vite must load itself for `browser` to reach them. */
  readonly inline?: RegExp[];
}

const serverTests = "src/**/*.server.test.ts";

export function adapterProject(options: AdapterProjectOptions): UserProjectConfigExport {
  const server = options.server === true;
  return defineProject({
    plugins: options.plugins ?? [],
    ...(options.browser === true ? { resolve: { conditions: ["browser"] } } : {}),
    test: {
      name: server ? `${options.name}-server` : options.name,
      environment: server ? "node" : "happy-dom",
      include: [server ? serverTests : "src/**/*.test.ts"],
      exclude: server ? configDefaults.exclude : [...configDefaults.exclude, serverTests],
      server: { deps: { inline: options.inline ?? [] } },
      // The root config's limits; a project file does not inherit them.
      maxWorkers: Math.min(4, availableParallelism()),
      testTimeout: process.env.CI ? 300_000 : 20_000,
      hookTimeout: process.env.CI ? 90_000 : 20_000,
      sequence: { groupOrder: 1 },
    },
  });
}
