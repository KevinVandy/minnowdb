import type { ComponentProps } from "react";

/** The sidebar pickers' select. It draws its own arrow, because browsers place theirs at the edge. */
export function SidebarSelect(props: Omit<ComponentProps<"select">, "className">) {
  return (
    <div className="relative">
      <select
        {...props}
        className="w-full appearance-none rounded-lg border border-fd-border bg-fd-card py-1.5 pr-8 pl-2.5 text-sm text-fd-foreground"
      />
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-fd-muted-foreground"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </div>
  );
}
