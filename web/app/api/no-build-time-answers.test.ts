import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * A route handler that sets `revalidate` or `force-static` is answered once during `next build`. The
 * build has no database (#940), so the answer it stores is empty, and every release then serves empty
 * maps and trends until a later request replaces them.
 */
describe("route handlers", () => {
  const routes = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter((f) => path.basename(f) === "route.ts");

  it("finds the handlers", () => expect(routes.length).toBeGreaterThan(50));

  it("are never answered at build time", () => {
    const stored = routes.filter((f) =>
      /export const (revalidate = [1-9]|revalidate = false|dynamic = "(force-static|error)")/.test(readFileSync(path.join(__dirname, f), "utf8")));
    expect(stored).toEqual([]);
  });
});
