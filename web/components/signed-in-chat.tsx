import { headers } from "next/headers";
import { auth } from "@/auth";
import { ChatWidget } from "@/components/chat-widget";
import { devSessionAllowed } from "@/lib/dev-session";

/**
 * The chat widget, for a signed-in browser only.
 *
 * The widget calls the chat server as soon as it mounts, so it must not mount before sign-in. The
 * root layout also renders the login page, and a signed-out visitor's browser was contacting the
 * chat server from there. The check is the session itself, the one the request gate in `proxy.ts`
 * uses (with its local verification stand-in), so any signed-out page is covered without a list.
 */
export async function SignedInChat() {
  const signedIn = Boolean(await auth()) || devSessionAllowed({ headers: await headers() });
  return signedIn ? <ChatWidget /> : null;
}
