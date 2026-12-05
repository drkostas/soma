import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { getDb } from "@/lib/db";
import {
  applySessionEpoch,
  currentSessionEpoch,
  freshSessionEpoch,
  readSessionEpoch,
  type SessionEpoch,
} from "@/lib/session-epoch";

/** The sign-out-everywhere epoch, or null when there is no database to read it from. */
async function readEpoch(): Promise<SessionEpoch | null> {
  try {
    return await readSessionEpoch(getDb());
  } catch {
    return null;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    GitHub({
      clientId: process.env.GITHUB_CLIENT_ID,
      clientSecret: process.env.GITHUB_CLIENT_SECRET,
    }),
  ],
  callbacks: {
    signIn({ profile }) {
      const owner = process.env.GITHUB_OWNER_USERNAME;
      if (!owner) return false;
      return (profile as { login?: unknown } | undefined)?.login === owner;
    },
    // Runs at sign-in and on every session read. A session signed in before the last "sign out
    // everywhere" ends here (#1282). A sign-in reads the epoch fresh, where a reading up to ten
    // seconds old could stamp an epoch that was already raised.
    async jwt({ token, account }) {
      const signingIn = Boolean(account);
      const epoch = signingIn ? await freshSessionEpoch(readEpoch) : await currentSessionEpoch(readEpoch);
      return applySessionEpoch(token, signingIn, epoch);
    },
  },
  pages: {
    signIn: "/login",
    error: "/login",
  },
});
