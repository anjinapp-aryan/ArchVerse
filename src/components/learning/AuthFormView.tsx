"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, loginLearner, registerLearner } from "./learningApi";

export function AuthFormView({
  mode,
}: {
  readonly mode: "login" | "register";
}) {
  const router = useRouter();
  const isRegister = mode === "register";

  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [claimAnonymousProgress, setClaimAnonymousProgress] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim();

    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (isRegister && trimmedName.length < 2) {
      setError("Display name must be at least 2 characters.");
      return;
    }
    if (isRegister ? password.length < 8 : password.length < 1) {
      setError(
        isRegister
          ? "Password must be at least 8 characters."
          : "Please enter your password."
      );
      return;
    }

    setSubmitting(true);
    try {
      if (isRegister) {
        await registerLearner({
          email: trimmedEmail,
          displayName: trimmedName,
          password,
          claimAnonymousProgress,
        });
        setStatusMessage("Account created. Redirecting to dashboard...");
      } else {
        await loginLearner({
          email: trimmedEmail,
          password,
        });
        setStatusMessage("Signed in. Redirecting to dashboard...");
      }
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : isRegister
            ? "Registration failed. Please check your details."
            : "Sign in failed. Please check your email and password.";
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-md px-3 py-8 sm:px-5">
      <section className="border border-slate-300 bg-white p-5 sm:p-6">
        <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-slate-900">
          {isRegister ? "LEARNER REGISTRATION" : "LEARNER SIGN IN"}
        </span>
        <h1 className="mt-2.5 text-xl font-semibold tracking-tight text-slate-950">
          {isRegister
            ? "Create Your ArchVerse Account"
            : "Sign In to ArchVerse"}
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          {isRegister
            ? "Save your completed chapters, LLD progress, and assessment scores across sessions."
            : "Access your enrolled learning paths, lesson checkpoints, and assessment history."}
        </p>

        <div aria-live="polite" className="sr-only">
          {statusMessage}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 border border-red-300 bg-red-50 px-3 py-2 text-xs text-[#ff8f9b]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-3.5">
          {isRegister && (
            <div>
              <label
                htmlFor="auth-display-name"
                className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
              >
                Display Name
              </label>
              <input
                id="auth-display-name"
                name="displayName"
                type="text"
                autoComplete="name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ada Lovelace"
                className="mt-1 h-9 w-full border border-slate-300 bg-white px-3 text-sm text-slate-950 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
            >
              Email
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="architect@example.com"
              className="mt-1 h-9 w-full border border-slate-300 bg-white px-3 text-sm text-slate-950 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
            >
              Password
            </label>
            <input
              id="auth-password"
              name="password"
              type="password"
              autoComplete={isRegister ? "new-password" : "current-password"}
              required
              minLength={isRegister ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                isRegister ? "At least 8 characters" : "Enter your password"
              }
              className="mt-1 h-9 w-full border border-slate-300 bg-white px-3 text-sm text-slate-950 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            />
          </div>

          {isRegister && (
            <label className="flex cursor-pointer items-start gap-2 border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
              <input
                type="checkbox"
                checked={claimAnonymousProgress}
                onChange={(e) => setClaimAnonymousProgress(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-blue-700"
              />
              <span>
                <strong className="font-medium">Keep my guest progress</strong>
                <span className="mt-0.5 block text-[11px] text-slate-600">
                  Merge any lessons, enrollments, and quiz scores from this
                  browser session into your new account.
                </span>
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full border border-blue-700 bg-blue-700 px-4 py-2 font-mono text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1"
          >
            {submitting
              ? isRegister
                ? "Creating Account..."
                : "Signing In..."
              : isRegister
                ? "Create Account"
                : "Sign In"}
          </button>
        </form>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 font-mono text-[11px] text-slate-600">
          {isRegister ? (
            <span>
              Already registered?{" "}
              <Link
                href="/login"
                className="font-semibold text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                Sign In →
              </Link>
            </span>
          ) : (
            <span>
              New learner?{" "}
              <Link
                href="/register"
                className="font-semibold text-[#7dc0ff] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                Create Account →
              </Link>
            </span>
          )}
          <Link
            href="/learn"
            className="hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
          >
            Continue as Guest
          </Link>
        </div>
      </section>
    </main>
  );
}
