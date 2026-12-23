import { useState, useTransition } from "react";
import type { FormState } from "@/app/actions";

/** Run an action, keeping its message and never leaving the button stuck. */
export function useTask() {
  const [state, setState] = useState<FormState>({});
  const [pending, start] = useTransition();
  const run = (task: () => Promise<FormState | void>) =>
    start(async () => {
      try {
        setState((await task()) ?? {});
      } catch (e) {
        console.error(e);
        setState({ error: "That didn't work. Try again." });
      }
    });
  return { state, pending, run };
}
