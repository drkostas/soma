import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ path: "/login" }));

vi.mock("next/navigation", () => ({ usePathname: () => h.path, useRouter: () => ({}) }));
vi.mock("@/components/sync-button", () => ({ SyncButton: () => <button>Sync now</button> }));

import { AppFrame } from "./app-frame";

const page = (demo = false) => renderToStaticMarkup(<AppFrame demo={demo}><p>the page</p></AppFrame>);

/** A signed-out visitor sees the sign-in page and nothing that leads back to it (#1411). */
describe("AppFrame", () => {
  beforeEach(() => {
    h.path = "/login";
  });

  it("leaves the menu, the sync button and their room out of the sign-in page", () => {
    expect(page()).toBe('<main class="min-h-screen bg-background"><p>the page</p></main>');
  });

  it.each(["/", "/running", "/login-history"])("draws them beside %s", (path) => {
    h.path = path;
    const html = page();
    for (const part of ["<p>the page</p>", "Sync now", 'href="/nutrition"', "xl:pl-56"]) expect(html, part).toContain(part);
    expect(html).not.toContain("md:pt-8");
  });

  it("keeps the room for the banner of the demo", () => {
    h.path = "/";
    expect(page(true)).toContain("md:pt-8");
  });
});
