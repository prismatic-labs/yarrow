// @ts-check
import { defineConfig } from "astro/config";
import react from "@astrojs/react";

export default defineConfig({
  site: "https://prismatic-labs.github.io",
  base: "/yarrow",
  trailingSlash: "always",
  compressHTML: false,
  integrations: [react()],
});
