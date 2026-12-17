import {
  configDefaults,
  coverageConfigDefaults,
  defineConfig,
} from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Vitest ignores vite.config.mts, so the automatic JSX runtime has to be
  // enabled here too or .jsx components compile to React.createElement.
  plugins: [react()],
  test: {
    environment: "happy-dom",
    exclude: [...configDefaults.exclude, "playground/**"],
    coverage: {
      // lcov is what CI uploads to Codecov; the rest are Vitest's defaults.
      reporter: ["text", "html", "clover", "json", "lcov"],
      include: ["src/**/*.{ts,tsx,js,jsx}"],
      exclude: [...coverageConfigDefaults.exclude, "playground/**"],
    },
  },
});
