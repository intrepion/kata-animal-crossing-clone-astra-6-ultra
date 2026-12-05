import { vi } from "vitest";

// Reuse the existing Node engine assertions in the instrumented Vitest run.
vi.mock("node:test", async () => {
  const { test, afterEach } = await import("vitest");
  return { test, afterEach };
});
await import("../src/game/engine.test.ts");
