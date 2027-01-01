"use client";
import PlaylistOnboarding from "@/components/playlist-onboarding";
import PlaylistBuilder from "@/components/playlist-builder";
import LiveDjTab from "@/components/live-dj-tab";
import { PAGE } from "@/components/stadium/sheet";
import { StadiumSettings } from "@/components/stadium/settings";
import { usePair } from "@/lib/stadium/pair";
import { MotionConfig } from "motion/react";
import { Tabs } from "radix-ui";
import { useState, useSyncExternalStore, useEffect } from "react";

interface Props {
  spotifyConnected: boolean;
}

export default function PlaylistClient({ spotifyConnected }: Props) {
  const pair = usePair();
  const [libraryAnalysed, setLibraryAnalysed] = useState(false);
  // The persisted tab is an external value: read through useSyncExternalStore so the server
  // snapshot is "playlist" and the client's is the stored one, with no setState in an effect
  // and no hydration mismatch (soma#958). A click wins over the stored value.
  const storedTab = useSyncExternalStore(
    () => () => {},
    () => (localStorage.getItem("playlist_active_tab") === "dj" ? "dj" : "playlist"),
    () => "playlist" as const,
  );
  const [pickedTab, setActiveTab] = useState<"playlist" | "dj" | null>(null);
  const activeTab = pickedTab ?? storedTab;

  // Check library status on mount
  useEffect(() => {
    if (!spotifyConnected) return;
    fetch("/api/playlist/spotify/library")
      .then((r) => r.json())
      .then((d) => {
        if (Number(d.total_tracks) > 0) setLibraryAnalysed(true);
      })
      .catch(() => {});
  }, [spotifyConnected]);

  // Persist only what the user picked. Writing on every render overwrote the stored tab during
  // hydration (the server snapshot is "playlist"), so a restored "dj" was erased before the
  // client snapshot could apply.
  useEffect(() => {
    if (pickedTab) localStorage.setItem("playlist_active_tab", pickedTab);
  }, [pickedTab]);

  const isReady = spotifyConnected && libraryAnalysed;

  return (
    <Tabs.Root value={activeTab} onValueChange={(v) => setActiveTab(v as "playlist" | "dj")} className={PAGE} data-pair={pair}>
      <div className="st-top st-edge">
        <span className="st-mark st-keys">run-dj</span>
        <Tabs.List className="st-tabs" aria-label="Music pages">
          <Tabs.Trigger value="playlist" className="st-tab">
            Plan a run
          </Tabs.Trigger>
          <Tabs.Trigger value="dj" className="st-tab">
            Now
          </Tabs.Trigger>
        </Tabs.List>
        <StadiumSettings />
      </div>

      <Tabs.Content value="playlist" className="flex flex-1 flex-col outline-none">
        {isReady ? (
          <MotionConfig reducedMotion="user" transition={{ duration: 0.18 }}>
            <PlaylistBuilder />
          </MotionConfig>
        ) : (
          <PlaylistOnboarding spotifyConnected={spotifyConnected} libraryAnalysed={libraryAnalysed} onLibraryAnalysed={() => setLibraryAnalysed(true)} />
        )}
      </Tabs.Content>

      <Tabs.Content value="dj" className="flex flex-1 flex-col outline-none">
        <LiveDjTab />
      </Tabs.Content>
    </Tabs.Root>
  );
}
