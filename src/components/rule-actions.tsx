"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteRule, sendRuleTest, setRuleActive, type FormState } from "@/app/actions";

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
  const [busyAction, setBusyAction] = useState<"toggle" | "delete" | "test" | null>(null);
  const [feedback, setFeedback] = useState<FormState>({});

  function handleToggle() {
    setFeedback({});
    setBusyAction("toggle");
    start(async () => {
      try {
        await setRuleActive(id, !isActive);
        router.refresh();
      } catch {
        setFeedback({ error: "Could not update alert. Please refresh and try again." });
      } finally {
        setBusyAction(null);
      }
    });
  }

  function handleTest() {
    setFeedback({});
    setBusyAction("test");
    start(async () => {
      try {
        const res = await sendRuleTest(id);
        setFeedback(res);
      } catch {
        setFeedback({ error: "Could not send test alert. Please try again." });
      } finally {
        setBusyAction(null);
      }
    });
  }

  function handleDelete() {
    setFeedback({});
    setBusyAction("delete");
    start(async () => {
      try {
        await deleteRule(id);
        router.refresh();
      } catch {
        setFeedback({ error: "Could not delete alert. Please refresh and try again." });
      } finally {
        setBusyAction(null);
      }
    });
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        {canToggle && (
          <button type="button" className="btn-quiet" disabled={pending} onClick={handleToggle}>
            {busyAction === "toggle" ? (isActive ? "Pausing…" : "Resuming…") : isActive ? "Pause" : "Resume"}
          </button>
        )}
        <button type="button" className="btn-quiet" disabled={pending} onClick={handleTest}>
          {busyAction === "test" ? "Testing…" : "Test alert"}
        </button>
        <button type="button" className="btn-quiet" disabled={pending} onClick={handleDelete}>
          {busyAction === "delete" ? "Deleting…" : "Delete"}
        </button>
      </div>
      {feedback.ok && <p className="text-xs text-muted">{feedback.ok}</p>}
      {feedback.error && <p className="text-xs text-accent">{feedback.error}</p>}
    </div>
  );
}
