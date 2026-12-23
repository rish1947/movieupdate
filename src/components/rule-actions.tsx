"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteRule, setRuleActive } from "@/app/actions";

export function RuleActions({
  id,
  isActive,
  canToggle,
}: {
  id: string;
  isActive: boolean;
  canToggle: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyAction, setBusyAction] = useState<"toggle" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleToggle() {
    setError(null);
    setBusyAction("toggle");
    start(async () => {
      try {
        await setRuleActive(id, !isActive);
        router.refresh();
      } catch {
        setError("Could not update alert. Please refresh and try again.");
      } finally {
        setBusyAction(null);
      }
    });
  }

  function handleDelete() {
    setError(null);
    setBusyAction("delete");
    start(async () => {
      try {
        await deleteRule(id);
        router.refresh();
      } catch {
        setError("Could not delete alert. Please refresh and try again.");
      } finally {
        setBusyAction(null);
      }
    });
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex gap-2">
        {canToggle && (
          <button type="button" className="btn-quiet" disabled={pending} onClick={handleToggle}>
            {busyAction === "toggle" ? (isActive ? "Pausing…" : "Resuming…") : isActive ? "Pause" : "Resume"}
          </button>
        )}
        <button type="button" className="btn-quiet" disabled={pending} onClick={handleDelete}>
          {busyAction === "delete" ? "Deleting…" : "Delete"}
        </button>
      </div>
      {error && <p className="text-xs text-accent">{error}</p>}
    </div>
  );
}
