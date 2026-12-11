"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Eye, EyeOff, FileText, ScanLine } from "lucide-react";
import { Brand } from "./brand";
import { useSession } from "./session";
import { api, feedback, json, type User } from "../lib/api";
export function Auth({ signup = false }: { signup?: boolean }) {
  const router = useRouter(),
    session = useSession(),
    lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [show, setShow] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (session.user) router.replace("/workspace");
  }, [session.user, router]);
  if (session.loading || session.user)
    return (
      <div className="waiting" role="status">
        <Brand />
        Opening your workspace…
      </div>
    );
  return (
    <main className="auth-shell">
      <aside className="auth-cover">
        <Brand />
        <div className="paper-art" aria-hidden="true">
          <div className="sheet back" />
          <div className="sheet front">
            <FileText size={30} />
            <i />
            <i />
            <i />
            <i />
            <i />
            <div className="lens">
              <ScanLine size={43} />
            </div>
          </div>
        </div>
        <div>
          <h2>
            Chat with your
            <br />
            <em>documents.</em>
          </h2>
          <p>
            Ask a question. Open the cited page.
            <br />
            Keep your sources in view.
          </p>
        </div>
      </aside>
      <section className="auth-form">
        <div className="mobile-brand">
          <Brand />
        </div>
        <h1>{signup ? "Create your account" : "Welcome back"}</h1>
        <p>
          {signup
            ? "Start your private document workspace."
            : "Sign in to your document workspace."}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (lock.current) return;
            const f = new FormData(e.currentTarget),
              password = String(f.get("password"));
            if (new TextEncoder().encode(password).length > 72) {
              setError("Password must be at most 72 bytes.");
              return;
            }
            lock.current = true;
            setBusy(true);
            setError("");
            try {
              const data = await api<{ user: User }>(
                "/auth/" + (signup ? "signup" : "login"),
                json("POST", Object.fromEntries(f)),
              );
              session.change(data.user);
              router.replace("/workspace");
            } catch (e) {
              setError(feedback(e));
            } finally {
              lock.current = false;
              setBusy(false);
            }
          }}
        >
          {signup && (
            <label>
              Full name
              <input
                name="name"
                required
                maxLength={120}
                autoComplete="name"
                pattern=".*\S.*"
              />
            </label>
          )}
          <label>
            Email address
            <input
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <span className="password">
              <input
                name="password"
                required
                minLength={8}
                type={show ? "text" : "password"}
                autoComplete={signup ? "new-password" : "current-password"}
              />
              <button
                type="button"
                aria-label={show ? "Hide password" : "Show password"}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
          </label>
          {(error || session.error) && (
            <p role="alert">
              {error ||
                "Cannot verify your session. Check that the API is running."}
            </p>
          )}
          <button disabled={busy} className="primary">
            {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
            <ArrowRight size={17} />
          </button>
        </form>
        <p>
          {signup ? "Already have an account?" : "New to ViralLens?"}{" "}
          <Link href={signup ? "/login" : "/signup"}>
            {signup ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </section>
    </main>
  );
}
