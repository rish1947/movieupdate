"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reload the page's data every minute while it is visible. */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), 60_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
