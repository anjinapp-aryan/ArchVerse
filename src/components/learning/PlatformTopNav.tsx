"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { fetchSession, type AuthSessionResponse } from "./learningApi";

export interface PlatformTopNavProps {
  readonly sheetCode?: string;
}

const NAV_ITEMS: ReadonlyArray<{
  readonly href: string;
  readonly label: string;
  readonly matchPrefix?: string;
}> = [
  { href: "/", label: "Workbench" },
  { href: "/lesson", label: "Interactive Lesson" },
  { href: "/learn", label: "Paths", matchPrefix: "/learn" },
  { href: "/labs", label: "Labs", matchPrefix: "/labs" },
  { href: "/workbench", label: "Architect", matchPrefix: "/workbench" },
  { href: "/challenges", label: "Challenges", matchPrefix: "/challenges" },
  { href: "/dashboard", label: "Dashboard", matchPrefix: "/dashboard" },
  { href: "/studio", label: "Content Studio", matchPrefix: "/studio" },
];

export function PlatformTopNav({
  sheetCode = "AV-CURRICULUM",
}: PlatformTopNavProps) {
  const pathname = usePathname();
  const [session, setSession] = useState<AuthSessionResponse | null>(null);

  useEffect(() => {
    let active = true;
    fetchSession()
      .then((res) => {
        if (active) {
          setSession(res);
        }
      })
      .catch(() => {
        // Non-blocking: header remains usable even if session endpoint fails.
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  const isRegistered =
    Boolean(session?.authenticated) && session?.learner?.kind !== "anonymous";
  const displayName = session?.learner?.displayName;

  return (
    <header
      data-testid="platform-top-nav"
      className="border-b border-slate-300 bg-white text-slate-900"
    >
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-5">
        {/* Identity & Sheet Stamp */}
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/"
            className="flex h-8 w-8 shrink-0 items-center justify-center border border-slate-900 bg-slate-50 font-mono text-xs font-bold tracking-tighter text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
            aria-label="ArchVerse Home"
          >
            AV
          </Link>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-2">
              <Link
                href="/learn"
                className="truncate text-sm font-semibold tracking-tight text-slate-950 hover:text-[#7dc0ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700"
              >
                ArchVerse
              </Link>
              <span className="hidden border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider text-slate-600 sm:inline-block">
                {sheetCode}
              </span>
            </div>
            <p className="truncate text-[11px] tracking-wide text-slate-500">
              System Design Learning Platform
            </p>
          </div>
        </div>

        {/* Primary Platform Links */}
        <nav
          aria-label="Platform Navigation"
          className="flex flex-wrap items-center gap-1.5"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = item.matchPrefix
              ? pathname === item.href ||
                pathname.startsWith(`${item.matchPrefix}/`)
              : pathname === item.href;

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`inline-flex h-7 items-center border px-2 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-1 ${
                  isActive
                    ? "border-slate-900 bg-slate-900 font-semibold text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:border-slate-900 hover:text-slate-950"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Learner Session / Account Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {isRegistered ? (
            <Link
              href="/account"
              aria-current={pathname === "/account" ? "page" : undefined}
              className={`inline-flex h-7 max-w-[180px] items-center gap-1.5 border px-2 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                pathname === "/account"
                  ? "border-blue-700 bg-blue-700 font-semibold text-white"
                  : "border-blue-700 bg-blue-50 font-medium text-[#9ccfff] hover:bg-blue-700 hover:text-white"
              }`}
            >
              <span className="truncate">{displayName || "Account"}</span>
            </Link>
          ) : (
            <>
              <Link
                href="/account"
                aria-current={pathname === "/account" ? "page" : undefined}
                className={`inline-flex h-7 items-center border px-2 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                  pathname === "/account"
                    ? "border-slate-900 bg-slate-900 font-semibold text-white"
                    : "border-slate-300 bg-slate-50 text-slate-700 hover:border-slate-900"
                }`}
                title="Guest Session Settings"
              >
                {displayName ? `Guest · ${displayName}` : "Guest Session"}
              </Link>
              <Link
                href="/login"
                aria-current={pathname === "/login" ? "page" : undefined}
                className={`inline-flex h-7 items-center border px-2 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                  pathname === "/login"
                    ? "border-slate-900 bg-slate-900 font-semibold text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:border-slate-900"
                }`}
              >
                Sign In
              </Link>
              <Link
                href="/register"
                aria-current={pathname === "/register" ? "page" : undefined}
                className={`inline-flex h-7 items-center border px-2 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 ${
                  pathname === "/register"
                    ? "border-blue-800 bg-blue-800 text-white"
                    : "border-blue-700 bg-blue-50 text-[#7dc0ff] hover:bg-blue-700 hover:text-white"
                }`}
              >
                Register
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
