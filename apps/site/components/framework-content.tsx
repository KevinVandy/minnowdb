import type { ReactNode } from "react";
import type { FrameworkId } from "@/lib/frameworks";

/**
 * One block of a page that differs by framework. It holds one `FrameworkPanel` for every framework
 * in `lib/frameworks.ts`, and no panel may hold a heading. `generate-llms.mjs` checks both.
 *
 * Every panel is in the page, and `frameworkStyles` shows the chosen one. The page is static, so
 * no server can choose, and a panel that rendered only after hydration would flash.
 */
export function FrameworkContent({ children }: { children: ReactNode }) {
  return children;
}

export function FrameworkPanel({
  framework,
  children,
}: {
  framework: FrameworkId;
  children: ReactNode;
}) {
  return <div data-framework-panel={framework}>{children}</div>;
}
