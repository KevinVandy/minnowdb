import { svelte } from "@sveltejs/vite-plugin-svelte";
import { adapterProject } from "../../scripts/adapter-project.ts";

export default adapterProject({
  name: "svelte",
  server: true,
  plugins: [svelte({ configFile: false })],
});
