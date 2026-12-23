/**
 * The chat widget calls the chat server as soon as it mounts, so the root layout, which also
 * renders the login page, must not mount it for a browser that is not signed in.
 */
import { isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  host: "soma.example.com",
}));

vi.mock("@/auth", () => ({ auth: h.auth }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: h.host }) }));
vi.mock("next/font/google", () => ({ Inter: () => ({ variable: "font" }) }));
vi.mock("@/app/globals.css", () => ({}));
vi.mock("@/components/ui/tooltip", () => ({ TooltipProvider: () => null }));
vi.mock("@/components/sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/demo-banner", () => ({ DemoBanner: () => null }));
vi.mock("@/components/nav-progress", () => ({ NavProgress: () => null }));
vi.mock("@/components/pwa-install-prompt", () => ({ PWAInstallPrompt: () => null }));
vi.mock("@/components/chat-widget", () => ({ ChatWidget: () => null }));

import { ChatWidget } from "@/components/chat-widget";
import RootLayout from "./layout";

/** Every component the server would send for this tree. Async server components are resolved. */
async function mounted(node: ReactNode): Promise<unknown[]> {
  if (Array.isArray(node)) return (await Promise.all(node.map(mounted))).flat();
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const { type, props } = node;
  if (typeof type === "function" && type.constructor.name === "AsyncFunction") {
    const render = type as (p: typeof props) => Promise<ReactNode>;
    return [type, ...(await mounted(await render(props)))];
  }
  return [type, ...(await mounted(props.children))];
}

const layout = () => mounted(RootLayout({ children: "page" }));

beforeEach(() => {
  h.auth.mockReset().mockResolvedValue(null);
  h.host = "soma.example.com";
  vi.stubEnv("NEXT_PUBLIC_SOMA_CHAT_BASE", "https://chat.example.com");
  vi.stubEnv("SOMA_DEV_SESSION", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the chat widget in the root layout", () => {
  it("is not mounted for a signed-out browser", async () => {
    expect(await layout()).not.toContain(ChatWidget);
    expect(h.auth).toHaveBeenCalled();
  });

  it("is mounted once there is a session", async () => {
    h.auth.mockResolvedValue({ user: { name: "owner" }, expires: "2099-01-01T00:00:00.000Z" });
    expect(await layout()).toContain(ChatWidget);
  });

  it("is mounted on the local verification server, which the request gate lets in too", async () => {
    vi.stubEnv("SOMA_DEV_SESSION", "1");
    h.host = "localhost:3000";
    expect(await layout()).toContain(ChatWidget);
  });

  it("does not read the session where no chat can answer, so the demo stays prerendered", async () => {
    vi.stubEnv("NEXT_PUBLIC_SOMA_CHAT_BASE", "");
    vi.stubEnv("SOMA_CHAT_TUNNEL_URL", "");
    vi.stubEnv("VERCEL", "1");
    expect(await layout()).not.toContain(ChatWidget);
    expect(h.auth).not.toHaveBeenCalled();
  });
});
