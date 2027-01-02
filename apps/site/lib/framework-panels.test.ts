import { describe, expect, it } from "vitest";
import { frameworkPanelsToMarkdown } from "./framework-panels";
import { frameworks } from "./frameworks";

const panel = (id: string, body = `Use ${id}.`) =>
  `<FrameworkPanel framework="${id}">\n\n${body}\n\n</FrameworkPanel>`;
const content = (panels: string[]) =>
  `Before\n\n<FrameworkContent>\n${panels.join("\n")}\n</FrameworkContent>\n\nAfter`;
const withReact = (body: string) =>
  content(frameworks.map(({ id }) => (id === "react" ? panel(id, body) : panel(id))));
const convert = (markdown: string) => frameworkPanelsToMarkdown(markdown, frameworks);

describe("framework panels in the markdown twins", () => {
  it("prints every panel in order under the framework's name", () => {
    expect(convert(content(frameworks.map(({ id }) => panel(id))))).toBe(
      [
        "Before",
        ...frameworks.flatMap(({ id, label }) => [`**${label}**`, `Use ${id}.`]),
        "After",
      ].join("\n\n"),
    );
  });

  it("refuses a heading inside a panel", () => {
    expect(() => convert(withReact("### Setup\n\nText"))).toThrow(/react panel has a heading/);
    expect(() => convert(withReact("> ## Setup"))).toThrow(/react panel has a heading/);
    expect(() => convert(withReact("1. ## Setup"))).toThrow(/react panel has a heading/);
    const fences = "````md\n```\n````\n\n## Setup\n\n```bash\nls\n```";
    expect(() => convert(withReact(fences))).toThrow(/react panel has a heading/);
  });

  it("refuses text between panels, which the site would show to everyone", () => {
    const panels = frameworks.map(({ id }) => panel(id));
    expect(() => convert(content([...panels, "For everyone."]))).toThrow(/text outside its panels/);
  });

  it("allows a comment that looks like a heading inside a code block", () => {
    const code = "```bash\n# install\nnpm install\n```";
    expect(convert(withReact(code))).toContain(code);
  });

  it("refuses a missing, repeated, or unknown framework", () => {
    const panels = frameworks.map(({ id }) => panel(id));
    expect(() => convert(content(panels.slice(1)))).toThrow(/needs one panel each/);
    // These two keep the count right, so only the names can give them away.
    const others = panels.slice(0, -1);
    expect(() => convert(content([...others, panel("vue")]))).toThrow(/needs one panel each/);
    expect(() => convert(content([...others, panel("ember")]))).toThrow(/needs one panel each/);
    const joined = content([panel("react, preact"), ...panels.slice(2)]);
    expect(() => convert(joined)).toThrow(/needs one panel each/);
  });
});
