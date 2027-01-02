/**
 * `<FrameworkContent>` as markdown.
 *
 * A static `.md` file cannot know which framework its reader chose, so it prints every panel under
 * the framework's name. This is also where a page's panels are checked, because the generator runs
 * before every build.
 */
import type { frameworks as frameworkList } from "./frameworks";

const PANEL = /<FrameworkPanel framework="([^"]*)">([\s\S]*?)<\/FrameworkPanel>/g;

/** Fenced blocks, where a `#` starts a comment and not a heading. */
const FENCE = /^[ \t]*(`{3,})[\s\S]*?^[ \t]*\1/gm;

/** A heading, also inside a quote or a list. Prettier rewrites the underlined form to this one. */
const HEADING = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*#{1,6}\s/m;

export function frameworkPanelsToMarkdown(
  markdown: string,
  frameworks: typeof frameworkList,
): string {
  return markdown.replace(
    /<FrameworkContent>([\s\S]*?)<\/FrameworkContent>/g,
    (_match, content: string) => {
      const panels = [...content.matchAll(PANEL)].map(([, id = "", body = ""]) => ({
        id,
        body: body.trim(),
      }));

      if (
        panels.length !== frameworks.length ||
        panels.some(({ id }, index) => id !== frameworks[index]?.id)
      ) {
        const names = (list: ReadonlyArray<{ id: string }>) => list.map(({ id }) => id).join(", ");
        throw new Error(
          `FrameworkContent needs one panel each for ${names(frameworks)}. It has: ${names(panels)}`,
        );
      }
      if (content.replace(PANEL, "").trim() !== "") {
        throw new Error("FrameworkContent has text outside its panels. Move it into every panel.");
      }

      return panels
        .map(({ id, body }, index) => {
          if (HEADING.test(body.replace(FENCE, ""))) {
            throw new Error(
              `The ${id} panel has a heading. A hidden heading would still be in the table of contents.`,
            );
          }
          return `**${frameworks[index]?.label ?? id}**\n\n${body}`;
        })
        .join("\n\n");
    },
  );
}
