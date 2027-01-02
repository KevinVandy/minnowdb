/**
 * The frameworks a reader can choose in the docs, in the order the picker lists them.
 *
 * `generate-llms.mjs` also imports this file, and Node 22.18 or later runs it by stripping its
 * types. Keep it to syntax that Node can strip, and give it no runtime imports.
 */
export const frameworks = [
  { id: "react", label: "React", package: "@minnowdb/react" },
  { id: "preact", label: "Preact", package: "@minnowdb/preact" },
  { id: "vue", label: "Vue", package: "@minnowdb/vue" },
  { id: "solid", label: "Solid", package: "@minnowdb/solid" },
  { id: "svelte", label: "Svelte", package: "@minnowdb/svelte" },
  { id: "angular", label: "Angular", package: "@minnowdb/angular" },
  { id: "lit", label: "Lit", package: "@minnowdb/lit" },
  { id: "alpine", label: "Alpine", package: "@minnowdb/alpine" },
  { id: "vanilla", label: "Vanilla" },
] as const;

export type FrameworkId = (typeof frameworks)[number]["id"];

export const defaultFramework: FrameworkId = "react";

/** The `localStorage` key. Archived docs share the origin, so they share the choice too. */
export const frameworkStorageKey = "minnow-framework";

/** The query parameter that selects a framework from a link. */
export const frameworkParam = "framework";

export function isFrameworkId(value: string | null | undefined): value is FrameworkId {
  return frameworks.some((framework) => framework.id === value);
}

/**
 * Sets `data-framework` on `<html>` before the first paint, so a returning reader never sees
 * another framework first. It runs inline in the document head, ahead of every module.
 *
 * The link wins over the stored choice. Once stored, the parameter leaves the address, so that Back
 * and a reload cannot undo a later choice. A browser that blocks storage throws on access. There
 * the parameter stays, and the link still works.
 */
export const frameworkScript = `(() => {
  const known = (id) => (${JSON.stringify(frameworks.map(({ id }) => id))}.includes(id) ? id : null);
  let id = known(new URLSearchParams(location.search).get(${JSON.stringify(frameworkParam)}));
  try {
    if (id) {
      localStorage.setItem(${JSON.stringify(frameworkStorageKey)}, id);
      const url = new URL(location.href);
      url.searchParams.delete(${JSON.stringify(frameworkParam)});
      history.replaceState(history.state, "", url);
    } else id = known(localStorage.getItem(${JSON.stringify(frameworkStorageKey)}));
  } catch {}
  document.documentElement.dataset.framework = id ?? ${JSON.stringify(defaultFramework)};
})();`;

/**
 * Shows the panel of the chosen framework. Without JavaScript nothing sets the attribute, and the
 * default framework's panel shows. `display: none` also hides a panel from screen readers and from
 * find-in-page.
 */
export const frameworkStyles = [
  "[data-framework-panel]{display:none}",
  `html:not([data-framework]) [data-framework-panel="${defaultFramework}"]{display:block}`,
  ...frameworks.map(
    ({ id }) => `html[data-framework="${id}"] [data-framework-panel="${id}"]{display:block}`,
  ),
].join("\n");
