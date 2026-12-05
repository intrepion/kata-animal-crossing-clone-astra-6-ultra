import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vite.config.ts";

export default mergeConfig(base, defineConfig({
  test: {
    include: ["src/**/*.test.tsx", "tests/**/*.test.ts"],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.d.ts", "src/**/*.test.*", "src/game/types.ts"],
      reporter: ["text-summary"],
    },
  },
}));
