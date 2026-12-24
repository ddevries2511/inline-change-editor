import { dts } from "rolldown-plugin-dts";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import pkg from "./package.json" with { type: "json" };
import { createDefaultMarkerStyles } from "./src/changes/markerStyles.ts";

/** Settings shared by the demo and the library. */
const shared = {
  resolve: {
    tsconfigPaths: true,
  },
  devtools: {
    enabled: false,
    // Remove this `apply` property to enable devtools for build as well
    apply: "serve",
  },
} satisfies UserConfig;

/** Serves the demo page and builds it apart from the library output. */
const demo = {
  ...shared,
  base: "./",
  build: {
    outDir: "dist-demo",
  },
} satisfies UserConfig;

/** Ships the default marker styles as `style.css` for rendering saved changes elsewhere. */
const markerStyles = {
  name: "marker-styles",
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: "style.css",
      source: createDefaultMarkerStyles(),
    });
  },
} satisfies Plugin;

/** Builds the ESM library and bundled declarations, keeping runtime dependencies external. */
const library = {
  ...shared,
  plugins: [markerStyles],
  // Keeps Vite's TypeScript transform from stripping the generated declarations.
  oxc: {
    exclude: [/\.js$/, /\.d\.[cm]?ts$/],
  },
  build: {
    copyPublicDir: false,
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      // Entry-based names let the declaration plugin emit `index.d.ts` next to `index.js`.
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rolldownOptions: {
      external: Object.keys(pkg.dependencies),
      plugins: [dts({ generator: "tsgo" })],
    },
  },
} satisfies UserConfig;

// https://vite.dev/config/
export default defineConfig(({ command, mode }) =>
  command === "build" && mode !== "demo" ? library : demo,
);
