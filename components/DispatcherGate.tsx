"use client";

import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState, type SyntheticEvent } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import ReportsBoard from "./ReportsBoard";

/** Shows the dispatcher board to a signed-in user, otherwise a sign-in / sign-up form. */
export default function DispatcherGate() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    const db = supabaseBrowser();
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="grid h-[100dvh] place-items-center bg-mist text-sm text-ink-soft">Loading</div>;
  if (!session) return <AuthForm />;
  return (
    <ReportsBoard
      // A new key remounts the board so it reloads data with the new user's rights.
      key={session.user.id}
      dispatcher
      email={session.user.email}
      onSignOut={() => supabaseBrowser().auth.signOut()}
    />
  );
}

function AuthForm() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "up") {
        const res = await fetch("/api/auth/signup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password, code }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Could not create the account.");
      }
      const { error } = await supabaseBrowser().auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error("Wrong email or password.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input =
    "input mt-1";

  return (
    <main className="grid min-h-[100dvh] place-items-center bg-mist px-4">
      <form onSubmit={submit} className="panel w-full max-w-sm p-7">
        <Link href="/" className="text-xs font-medium text-ink-soft hover:text-ink">
          SOS Flood Map
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">
          {mode === "in" ? "Dispatcher sign-in" : "New dispatcher"}
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Dispatchers see comments from residents and change report status.
        </p>

        <label className="mt-5 block text-sm font-medium">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={input}
          />
        </label>
        <label className="mt-3 block text-sm font-medium">
          Password
          <input
            type="password"
            required
            minLength={8}
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={input}
          />
        </label>
        {mode === "up" && (
          <label className="mt-3 block text-sm font-medium">
            Invite code
            <input required value={code} onChange={(e) => setCode(e.target.value)} className={input} />
            <span className="mt-1 block text-xs font-normal text-ink-soft">Provided by the response coordinator.</span>
          </label>
        )}

        {error && <p className="mt-3 rounded-[10px] bg-red-100 px-3 py-2 text-sm text-red-800">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="btn btn-primary mt-5 w-full disabled:opacity-60"
        >
          {busy ? "Please wait" : mode === "in" ? "Sign in" : "Create account"}
        </button>
        <button
          type="button"
          onClick={() => {
            setMode(mode === "in" ? "up" : "in");
            setError(null);
          }}
          className="mt-3 w-full text-center text-sm text-ink-soft hover:text-ink"
        >
          {mode === "in" ? "No account? Sign up" : "Already have an account? Sign in"}
        </button>
      </form>
    </main>
  );
}
