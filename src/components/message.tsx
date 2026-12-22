import type { FormState } from "@/app/actions";

export function Message({ state }: { state: FormState }) {
  return (
    <div role="status" className="text-sm">
      {state.ok && <p>{state.ok}</p>}
      {state.error && <p className="font-medium text-accent">{state.error}</p>}
    </div>
  );
}
