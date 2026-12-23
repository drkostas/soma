import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { revalidateTag, asked } = vi.hoisted(() => ({ revalidateTag: vi.fn(), asked: [] as unknown[][] }));
const LAST = "a".repeat(64);
vi.mock("next/cache", () => ({ revalidateTag }));
vi.mock("@/lib/db", () => ({
  getDb: () => async (_: TemplateStringsArray, ...values: unknown[]) => {
    asked.push(values);
    return [{ known: values[0] === `published ${LAST}` }];
  },
}));

const { POST } = await import("./route");
const call = (body: unknown) =>
  POST(new Request("https://demo.example/api/demo/refresh", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.stubEnv("DEMO_MODE", "true");
  revalidateTag.mockClear();
  asked.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/demo/refresh", () => {
  it("forgets the stored answers for whoever published last", async () => {
    expect((await call({ published: LAST })).status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledExactlyOnceWith("demo-data", { expire: 0 });
  });

  it("refuses the id of an earlier publish", async () => {
    expect((await call({ published: "b".repeat(64) })).status).toBe(403);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("refuses anything that is not an id without reading the database", async () => {
    for (const body of [{}, { published: "x" }, { published: 1 }, { published: `${LAST}0` }, "not json"]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(asked).toEqual([]);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("does not exist outside the demo", async () => {
    vi.stubEnv("DEMO_MODE", "");
    expect((await call({ published: LAST })).status).toBe(404);
    expect(asked).toEqual([]);
  });
});
