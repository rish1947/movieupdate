"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const LINKS = [
  ["/", "Watchlist"],
  ["/tracker", "Tracker"],
  ["/settings", "Settings"],
] as const;

export function Nav() {
  const path = usePathname();
  const [navigatingTo, setNavigatingTo] = useState<string | null>(null);

  const pendingHref = navigatingTo && navigatingTo !== path ? navigatingTo : null;

  return (
    <header className="relative border-b border-line bg-card">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 py-2.5">
        {LINKS.map(([href, label]) => {
          const isCurrent = path === href;
          const isPending = pendingHref === href;
          const active = isPending || (!pendingHref && isCurrent);
          return (
            <Link
              key={href}
              href={href}
              prefetch
              aria-current={isCurrent ? "page" : undefined}
              onClick={() => {
                if (href !== path) setNavigatingTo(href);
              }}
              className={[
                "inline-flex min-h-9 items-center gap-2 rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-all active:scale-[0.98]",
                active
                  ? "border-accent/40 bg-soft text-ink shadow-xs"
                  : "border-transparent text-muted hover:border-line hover:bg-bg hover:text-ink",
              ].join(" ")}
            >
              <span>{label}</span>
              {isPending && (
                <span
                  aria-hidden="true"
                  className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-accent border-t-transparent"
                />
              )}
            </Link>
          );
        })}
      </nav>
      {pendingHref && (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-0.5 animate-pulse bg-accent"
        />
      )}
    </header>
  );
}
