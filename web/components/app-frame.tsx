"use client";

import { usePathname } from "next/navigation";
import { NavProgress } from "@/components/nav-progress";
import { Sidebar } from "@/components/sidebar";

/**
 * The menu and the room it takes beside a page.
 *
 * The sign-in page has neither. A signed-out request for any other page is sent there by `proxy.ts`,
 * so every link of the menu would lead back to it, and the sync button would be refused (#1411). The
 * address decides and not the session, because reading the session would make the demo's prerendered
 * pages dynamic.
 */
export function AppFrame({ demo, children }: { demo: boolean; children: React.ReactNode }) {
  if (usePathname() === "/login") return <main className="min-h-screen bg-background">{children}</main>;
  return (
    <>
      <NavProgress />
      <Sidebar />
      <main className={`min-h-screen bg-background pb-[env(safe-area-inset-bottom,0.5rem)] pt-[calc(env(safe-area-inset-top,0px)+3rem)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] lg:pl-16 xl:pl-56 2xl:pl-64 lg:pt-6${demo ? " md:pt-8" : ""}`}>
        {children}
      </main>
    </>
  );
}
