import { adapterProject } from "../../scripts/adapter-project.ts";

export default adapterProject({
  name: "solid",
  browser: true,
  inline: [/solid/],
});
