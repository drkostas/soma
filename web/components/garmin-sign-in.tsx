"use client";

import { useState } from "react";
import { ExternalLink, Eye, EyeOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { extractGarminTicket } from "@/lib/garmin-ticket";

// Garmin's own sign-in page. Signing in there ends on an address that carries the ticket.
export const GARMIN_SSO_URL =
  "https://sso.garmin.com/sso/signin?id=gauth-widget&embedWidget=true" +
  "&gauthHost=https%3A%2F%2Fsso.garmin.com%2Fsso" +
  "&service=https%3A%2F%2Fsso.garmin.com%2Fsso%2Fembed" +
  "&source=https%3A%2F%2Fsso.garmin.com%2Fsso%2Fembed" +
  "&redirectAfterAccountLoginUrl=https%3A%2F%2Fsso.garmin.com%2Fsso%2Fembed" +
  "&redirectAfterAccountCreationUrl=https%3A%2F%2Fsso.garmin.com%2Fsso%2Fembed";

type Step = "password" | "code" | "ticket";

interface Reply {
  status?: string;
  error?: string;
  session_id?: string;
  mfa_method?: string;
}

const inputClass =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background";

const SESSION_ENDED = "Your soma session has ended. Reload the page and sign in to soma again.";

async function post(path: string, body: unknown): Promise<Reply & { httpStatus: number }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // A soma session that ended answers with a redirect to /login. Following it would send the
    // password there and read the login page as a Garmin failure.
    redirect: "manual",
  });
  if (res.type === "opaqueredirect") return { status: "error", error: SESSION_ENDED, httpStatus: res.status };
  const data = (await res.json().catch(() => ({}))) as Reply;
  return { ...data, httpStatus: res.status };
}

/**
 * Sign in to Garmin in one place (#1282): email and password, then the two-factor code when
 * Garmin sends one, or Garmin's own sign-in page as the fallback.
 */
export function GarminSignIn({ onConnected }: { onConnected: () => void }) {
  const [step, setStep] = useState<Step>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [codeMethod, setCodeMethod] = useState("");
  const [ticketUrl, setTicketUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  function handle(reply: Reply & { httpStatus: number }) {
    if (reply.status === "connected") {
      setPassword("");
      setCode("");
      setTicketUrl("");
      setConnected(true);
      onConnected();
      return;
    }
    if (reply.status === "needs_mfa") {
      setPassword("");
      setSessionId(reply.session_id ?? "");
      setCodeMethod(reply.mfa_method ?? "");
      setStep("code");
      return;
    }
    if (reply.status === "needs_captcha") {
      setPassword("");
      setShowPassword(false);
      setStep("ticket");
      setNotice(reply.error ?? "Garmin asked for a captcha. Sign in on Garmin's own page instead.");
      return;
    }
    setError(reply.error ?? `Garmin sign-in failed (${reply.httpStatus}).`);
  }

  async function run(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      handle(await post(path, body));
    } catch {
      setError("soma could not be reached. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your Garmin email and password.");
      return;
    }
    void run("/api/connections/garmin/login", { email: email.trim(), password });
  }

  function submitCode(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) {
      setError("Enter the code Garmin sent you.");
      return;
    }
    void run("/api/connections/garmin/login-code", { session_id: sessionId, mfa_code: code.trim() });
  }

  function submitTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!extractGarminTicket(ticketUrl)) {
      setError("Paste the whole address Garmin showed after you signed in. It contains ticket=ST-...");
      return;
    }
    void run("/api/connections/garmin/ticket", { ticket: ticketUrl.trim() });
  }

  function goTo(next: Step) {
    setError(null);
    setNotice(null);
    setCode("");
    setStep(next);
  }

  if (connected) {
    return <p className="text-sm text-green-500">Garmin is connected.</p>;
  }

  return (
    <div className="space-y-4">
      {step === "password" && (
        <form onSubmit={submitPassword} className="space-y-4">
          <p className="text-xs text-muted-foreground">
            soma signs in to Garmin once and keeps the session Garmin gives it. Your password is used for this sign-in
            only and is not stored.
          </p>
          <div className="space-y-1.5">
            <label htmlFor="garmin-email" className="text-sm font-medium text-foreground">
              Email
            </label>
            <input
              id="garmin-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="your@email.com"
              className={inputClass}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="garmin-password" className="text-sm font-medium text-foreground">
              Password
            </label>
            <div className="relative">
              <input
                id="garmin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your Garmin password"
                className={`${inputClass} pr-9`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => goTo("ticket")}
              className="text-xs font-medium text-primary hover:underline"
            >
              Sign in on Garmin&apos;s page instead
            </button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sign in"}
            </Button>
          </div>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={submitCode} className="space-y-4">
          <p className="text-sm text-foreground">
            Garmin sent a verification code{codeMethod ? ` by ${codeMethod}` : ""}. Enter it to finish signing in.
          </p>
          <div className="space-y-1.5">
            <label htmlFor="garmin-code" className="text-sm font-medium text-foreground">
              Verification code
            </label>
            <input
              id="garmin-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className={`${inputClass} tracking-widest`}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => goTo("password")}
              className="text-xs font-medium text-primary hover:underline"
            >
              Start again
            </button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify"}
            </Button>
          </div>
        </form>
      )}

      {step === "ticket" && (
        <form onSubmit={submitTicket} className="space-y-3">
          {notice && <p className="text-xs text-amber-500">{notice}</p>}
          <ol className="text-xs text-muted-foreground space-y-1 list-decimal list-inside">
            <li>
              Open{" "}
              <a
                href={GARMIN_SSO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                Garmin&apos;s sign-in page
                <ExternalLink className="h-3 w-3" />
              </a>{" "}
              and sign in there.
            </li>
            <li>Copy the address from the address bar of the page it ends on.</li>
            <li>
              Paste it below and press <strong>Connect</strong>.
            </li>
          </ol>
          <input
            aria-label="Address from Garmin's page"
            value={ticketUrl}
            onChange={(e) => setTicketUrl(e.target.value)}
            placeholder="https://sso.garmin.com/sso/embed?ticket=ST-..."
            className={`${inputClass} text-xs`}
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => goTo("password")}
              className="text-xs font-medium text-primary hover:underline"
            >
              Sign in with email and password
            </button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Connect"}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
    </div>
  );
}
