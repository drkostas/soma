import { beforeEach, describe, expect, it, vi } from "vitest";

/** Rows by the table a query reads, so a test says what is stored and everything else is empty. */
const rows = vi.hoisted(() => ({ byTable: {} as Record<string, object[]> }));

vi.mock("@/lib/db", () => ({
  getDb: () => async (text: TemplateStringsArray) => {
    const table = Object.keys(rows.byTable).find((t) => text.join(" ").includes(`FROM ${t}`));
    return table ? rows.byTable[table] : [];
  },
}));
vi.mock("@/lib/request-tz", () => ({ todayForRequest: async () => "2026-12-23" }));

import { GET } from "./route";

type Node = { id: string; value: number | null; normalizedValue: number };
async function node(id: string): Promise<Node> {
  const res = await GET(new Request("https://soma.example.org/api/training/graph?date=2026-12-23"));
  const body = (await res.json()) as { graph: { nodes: Node[] } };
  return body.graph.nodes.find((n) => n.id === id)!;
}

describe("the predicted half marathon pace", () => {
  beforeEach(() => { rows.byTable = {}; });

  it("is unknown without a fitted VDOT, not the pace of VDOT 0 (#1414)", async () => {
    expect(await node("vdot")).toMatchObject({ value: null });
    expect(await node("adjusted_pace")).toMatchObject({ value: null, normalizedValue: 0 });
  });

  it("is unknown when the stored VDOT is 0", async () => {
    rows.byTable = { banister_params: [{ p0: "0", k1: "0.05", k2: "0.08", tau1: "42", tau2: "7", n_anchors: 0, current_vdot: "0" }] };
    expect(await node("adjusted_pace")).toMatchObject({ value: null });
  });

  it("is a running pace with one", async () => {
    rows.byTable = { banister_params: [{ p0: "40", k1: "0.05", k2: "0.08", tau1: "42", tau2: "7", n_anchors: 3, current_vdot: "47" }] };
    const { value } = await node("adjusted_pace");
    expect(value).toBeGreaterThan(240);
    expect(value).toBeLessThan(330);
  });
});
