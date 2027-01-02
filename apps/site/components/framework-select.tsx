"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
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
 * Follows a link inside the site that carries `?framework=`. The inline script sees only full page
 * loads. Render it under `Suspense`, because a static page has no search parameters.
 */
export function FrameworkFromLink() {
  const linked = useSearchParams().get(frameworkParam);
  useEffect(() => {
    if (isFrameworkId(linked)) chooseFramework(linked);
  }, [linked]);
  return null;
}
