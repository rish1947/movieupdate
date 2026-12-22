"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "@/app/actions";

const LINKS = [["/", "Watchlist"], ["/tracker", "Tracker"], ["/settings", "Settings"]];

export function Nav() {
  const path = usePathname();
  if (path === "/login") return null;
  return (
    <header className="border-b border-line bg-card">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-1 px-4 py-2">
        {LINKS.map(([href, label]) => (
          <Link
            key={href} href={href} aria-current={path === href ? "page" : undefined}
            className="rounded-lg px-3 py-2 text-muted aria-[current=page]:font-semibold aria-[current=page]:text-ink"
          >
            {label}
          </Link>
        ))}
        <form action={signOut} className="ml-auto">
          <button className="cursor-pointer px-3 py-2 text-sm text-muted">Sign out</button>
        </form>
      </nav>
    </header>
  );
}
