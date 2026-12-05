/**
 * The ticket from Garmin's own sign-in page, for the manual sign-in fallback.
 *
 * After signing in on Garmin's page, the address bar ends in `?ticket=ST-...`. The person pastes
 * that address (or only the ticket), and this takes the ticket out of it. No imports, so the
 * dialog in the browser and the route on the server read a paste the same way.
 */
export function extractGarminTicket(raw: string): string | null {
  const text = raw.trim();
  const match = text.match(/[?&]ticket=([^&\s#]+)/);
  let ticket = match ? match[1] : text;
  try {
    ticket = decodeURIComponent(ticket);
  } catch {
    return null;
  }
  return /^ST-[A-Za-z0-9._-]{1,400}$/.test(ticket) ? ticket : null;
}
