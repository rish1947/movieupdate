"use client";

import { useActionState, useState } from "react";
import { authenticate } from "@/app/actions";
import { Message } from "./message";

export function LoginForm() {
  const [state, action, pending] = useActionState(authenticate, {});
  // React clears uncontrolled fields after an action, even a failed one.
  const [email, setEmail] = useState("");
  return (
    <form action={action} className="card space-y-4">
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Email</span>
        <input className="input" type="email" name="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Password (8 characters or more)</span>
        <input className="input" type="password" name="password" autoComplete="current-password" minLength={8} required />
      </label>
      <Message state={state} />
      <div className="flex gap-2">
        <button className="btn flex-1" name="intent" value="signin" disabled={pending}>Sign in</button>
        <button className="btn-quiet flex-1" name="intent" value="signup" disabled={pending}>Create account</button>
      </div>
    </form>
  );
}
