"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ApiError,
  fetchSession,
  type LearnerSummary,
  logoutLearner,
  updateProfile,
} from "./learningApi";
import { DraftingErrorBanner } from "./DraftingPrimitives";

export function AccountView() {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [authenticated, setAuthenticated] = useState<boolean>(false);
  const [learner, setLearner] = useState<LearnerSummary | null>(null);
  const [displayName, setDisplayName] = useState<string>("");

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [loggingOut, setLoggingOut] = useState<boolean>(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSession();
      setAuthenticated(res.authenticated);
      setLearner(res.learner);
      setDisplayName(res.learner?.displayName ?? "");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load account session."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2) {
      setError("Display name must be at least 2 characters.");
      return;
    }

    setSaving(true);
    setError(null);
    setSaveNotice(null);
    try {
      const res = await updateProfile({ displayName: trimmed });
      setLearner(res.learner);
      setDisplayName(res.learner.displayName);
      setSaveNotice("Display name updated.");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to update display name."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    setError(null);
    try {
      await logoutLearner();
      await loadSession();
      router.refresh();
      headingRef.current?.focus();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to sign out."
      );
    } finally {
      setLoggingOut(false);
    }
  };

  const isRegistered =
    authenticated && learner !== null && learner.kind !== "anonymous";

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-3 py-6 sm:px-5">
      {error && (
        <DraftingErrorBanner
          message={error}
          onRetry={() => void loadSession()}
        />
      )}

      <section className="border border-slate-300 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="border border-slate-900 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-slate-900">
            ACCOUNT &amp; SESSION
          </span>
          <span
            data-testid="account-session-type"
            className={`border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${
              isRegistered
                ? "border-emerald-700 bg-emerald-50 text-emerald-800"
                : "border-amber-700 bg-amber-50 text-amber-900"
            }`}
          >
            {isRegistered ? "Registered Session" : "Guest / Anonymous Session"}
          </span>
        </div>

        <h1
          ref={headingRef}
          tabIndex={-1}
          className="mt-3 text-xl font-semibold tracking-tight text-slate-950 focus:outline-none"
        >
          Learner Profile
        </h1>
        <p className="mt-1 text-xs text-slate-600">
          {isRegistered
            ? "Your progress and assessment attempts are tied to your registered account."
            : "You are currently learning in a guest session. Register to preserve your progress across browsers."}
        </p>

        {loading ? (
          <p className="mt-4 font-mono text-xs text-slate-500">
            Loading session details...
          </p>
        ) : (
          <div className="mt-5 space-y-5">
            {learner && (
              <dl className="grid gap-2 border border-slate-200 bg-slate-50 p-3 font-mono text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] uppercase text-slate-500">
                    Learner ID
                  </dt>
                  <dd className="mt-0.5 truncate font-semibold text-slate-900">
                    {learner.id}
                  </dd>
                </div>
                {learner.email && (
                  <div>
                    <dt className="text-[11px] uppercase text-slate-500">
                      Email
                    </dt>
                    <dd className="mt-0.5 truncate font-semibold text-slate-900">
                      {learner.email}
                    </dd>
                  </div>
                )}
              </dl>
            )}

            {/* Profile Edit Form (Registered Accounts Only) */}
            {isRegistered ? (
              <form onSubmit={handleProfileSave} className="space-y-3">
                <div>
                  <label
                    htmlFor="account-display-name"
                    className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700"
                  >
                    Display Name
                  </label>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <input
                      id="account-display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      minLength={2}
                      maxLength={80}
                      required
                      className="h-9 min-w-[200px] flex-1 border border-slate-300 bg-white px-3 text-sm text-slate-950 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="border border-slate-900 bg-slate-900 px-3.5 py-1.5 font-mono text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                    >
                      {saving ? "Saving..." : "Save Name"}
                    </button>
                  </div>
                </div>

                <div aria-live="polite">
                  {saveNotice && (
                    <p className="border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-mono text-xs text-emerald-900">
                      {saveNotice}
                    </p>
                  )}
                </div>
              </form>
            ) : (
              <div className="border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700">
                Display name editing is available after registering a full
                account. Any guest progress in this browser can be claimed
                during registration.
              </div>
            )}

            {/* Auth Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              {isRegistered ? (
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={() => void handleLogout()}
                  className="border border-red-700 bg-white px-3.5 py-1.5 font-mono text-xs font-semibold text-red-800 hover:bg-red-700 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                >
                  {loggingOut ? "Signing Out..." : "Sign Out"}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/register"
                    className="border border-blue-700 bg-blue-700 px-3.5 py-1.5 font-mono text-xs font-semibold text-white hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Create Account &amp; Save Progress
                  </Link>
                  <Link
                    href="/login"
                    className="border border-slate-300 bg-white px-3.5 py-1.5 font-mono text-xs font-medium text-slate-800 hover:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
                  >
                    Sign In
                  </Link>
                </div>
              )}

              <Link
                href="/dashboard"
                className="font-mono text-xs font-medium text-blue-800 hover:underline"
              >
                Back to Dashboard →
              </Link>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
