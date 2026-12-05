"use client";

import { useActionState, useState } from "react";
import { Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { signOutEverywhere, signOutHere } from "@/app/connections/session-actions";

/** Sign out of the dashboard, here or in every browser (#1282). */
export function SessionCard() {
  const [confirming, setConfirming] = useState(false);
  const [state, everywhere, pending] = useActionState(signOutEverywhere, null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-[1rem]">Your sign-in</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          You are signed in to soma with GitHub. <strong className="font-medium text-foreground">Sign out everywhere</strong>{" "}
          ends the session in every browser, this one included, such as a browser on a computer you no longer use.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <form action={signOutHere}>
            <Button type="submit" variant="outline" size="sm">
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </form>
          {confirming ? (
            <form action={everywhere} className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-foreground">Sign out of every browser?</span>
              <Button type="submit" variant="destructive" size="sm" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Yes, sign out everywhere"}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={pending}>
                Cancel
              </Button>
            </form>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
              Sign out everywhere
            </Button>
          )}
        </div>
        {state?.error && (
          <p role="alert" className="text-sm text-red-500">
            {state.error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
