"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore, type ComponentProps } from "react";
import {
  defaultFramework,
  frameworkParam,
  frameworks,
  frameworkStorageKey,
  isFrameworkId,
  type FrameworkId,
} from "@/lib/frameworks";
import { SidebarSelect } from "@/components/sidebar-select";

/**
 * The choice lives in `data-framework` on `<html>`, where `frameworkScript` puts it before React
 * starts and where the styles read it. Pages without the sidebar keep it too.
 */
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function currentFramework(): FrameworkId {
  const id = document.documentElement.dataset.framework;
  return isFrameworkId(id) ? id : defaultFramework;
}

function chooseFramework(id: FrameworkId) {
  document.documentElement.dataset.framework = id;
  try {
    localStorage.setItem(frameworkStorageKey, id);
    // As in `frameworkScript`, a stored choice no longer needs its parameter.
    const url = new URL(window.location.href);
    if (url.searchParams.has(frameworkParam)) {
      url.searchParams.delete(frameworkParam);
      window.history.replaceState(null, "", url);
    }
  } catch {
    // Storage is blocked or full. The choice holds until the next full load, or until Back returns
    // to a link that still has the parameter.
  }
  for (const listener of listeners) listener();
}

/** Which framework the docs show. */
export function FrameworkSelect() {
  // The server cannot know the choice, so this is `null` until the page hydrates.
  const framework = useSyncExternalStore<FrameworkId | null>(
    subscribe,
    currentFramework,
    () => null,
  );

  return (
    <div>
      <SidebarSelect
        aria-label="Framework"
        value={framework ?? defaultFramework}
        onChange={(event) => {
          if (isFrameworkId(event.target.value)) chooseFramework(event.target.value);
        }}
      >
        {frameworks.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </SidebarSelect>
      {/* The static page can only name the default. This corrects the label before first paint. */}
      {framework === null ? (
        <script
          dangerouslySetInnerHTML={{
            __html:
              "document.currentScript.parentElement.querySelector('select').value=document.documentElement.dataset.framework",
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * A link inside the site that carries `?framework=`. A click chooses the framework here and goes to
 * the address without the parameter. Removing it after the navigation would make Next.js drop the
 * scroll to the link's heading. A new tab or a copied link keeps it, for `frameworkScript` to read.
 */
export function FrameworkLink({ href, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        const url = new URL(href, window.location.href);
        const linked = url.searchParams.get(frameworkParam);
        if (!isFrameworkId(linked)) return;
        event.preventDefault();
        chooseFramework(linked);
        url.searchParams.delete(frameworkParam);
        router.push(`${url.pathname}${url.search}${url.hash}`);
      }}
    />
  );
}
