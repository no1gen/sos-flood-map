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

  if (session === undefined) return <div className="grid h-dvh place-items-center text-sm text-slate-500">Loading…</div>;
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
    "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900";

  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <Link href="/" className="text-xs text-slate-500 hover:text-slate-900">
          ← SOS Flood Map
        </Link>
        <h1 className="mt-3 text-xl font-semibold text-slate-900">
          {mode === "in" ? "Dispatcher sign-in" : "New dispatcher"}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Dispatchers see comments from residents and change report status.
        </p>

        <label className="mt-5 block text-sm font-medium text-slate-700">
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
        <label className="mt-3 block text-sm font-medium text-slate-700">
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
          <label className="mt-3 block text-sm font-medium text-slate-700">
            Invite code
            <input required value={code} onChange={(e) => setCode(e.target.value)} className={input} />
            <span className="mt-1 block text-xs font-normal text-slate-500">Provided by the response coordinator.</span>
          </label>
        )}

        {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="mt-5 w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}
        </button>
        <button
          type="button"
          onClick={() => {
            setMode(mode === "in" ? "up" : "in");
            setError(null);
          }}
          className="mt-3 w-full text-center text-sm text-slate-600 hover:text-slate-900"
        >
          {mode === "in" ? "No account? Sign up" : "Already have an account? Sign in"}
        </button>
      </form>
    </main>
  );
}
