import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TrainingPacesCard } from "./training-paces-card";

describe("TrainingPacesCard", () => {
  it("says there is no estimate yet, and shows no pace or time, without a VDOT (#1414)", () => {
    const html = renderToStaticMarkup(<TrainingPacesCard vdot={0} />);
    expect(html).toContain("No fitness estimate yet");
    expect(html.replace(/<[^>]*>/g, " ")).not.toMatch(/\d+:\d\d/);
  });

  it("shows the paces and the four race times with one", () => {
    const text = renderToStaticMarkup(<TrainingPacesCard vdot={47} />).replace(/<[^>]*>/g, " ");
    expect(text).toContain("VDOT 47.0");
    expect(text).toContain("Half marathon");
    expect(text.match(/\d+:\d\d/g)!.length).toBeGreaterThan(10);
  });
});
