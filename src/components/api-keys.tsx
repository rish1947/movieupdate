"use client";

import { useState } from "react";
import { addApiKey, deleteApiKey, setApiKeyActive, testApiKey } from "@/app/actions";
import type { ApiKeyView } from "@/lib/providers/keys";
import { Message } from "./message";
import { useTask } from "./use-task";

const STATUS = { ok: "Active", exhausted: "Quota full", invalid: "Rejected by SerpApi" };

function KeyRow({ k }: { k: ApiKeyView }) {
  const { state, pending, run } = useTask();
  return (
    <li className="space-y-2 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">{k.label}</p>
          <p className="text-sm text-muted">{k.preview} · {k.used_this_month} / {k.monthly_limit} this month</p>
        </div>
        <span className={`shrink-0 text-sm ${k.status === "ok" ? "text-muted" : "text-accent"}`}>
          {k.is_active ? STATUS[k.status] : "Off"}
        </span>
      </div>
      <meter className="w-full" min={0} max={k.monthly_limit} value={k.used_this_month} aria-label={`Searches used by ${k.label}`} />
      {k.last_error && <p className="text-sm text-accent">{k.last_error}</p>}
      <div className="flex flex-wrap gap-2">
        <button className="btn-quiet" disabled={pending} onClick={() => run(() => testApiKey(k.id))}>Test key</button>
        <button className="btn-quiet" disabled={pending} onClick={() => run(() => setApiKeyActive(k.id, !k.is_active))}>
          {k.is_active ? "Turn off" : "Turn on"}
        </button>
        <button className="btn-quiet" disabled={pending} onClick={() => run(() => deleteApiKey(k.id))}>Delete</button>
      </div>
      <Message state={state} />
    </li>
  );
}

export function ApiKeys({ keys }: { keys: ApiKeyView[] }) {
  const { state, pending, run } = useTask();
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [limit, setLimit] = useState("250");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const result = await addApiKey({ label, secret, monthly_limit: Number(limit) });
      if (result.ok) {
        setLabel("");
        setSecret("");
        setLimit("250");
      }
      return result;
    });
  }
  return (
    <div className="space-y-4">
      {keys.length > 0 && <ul className="divide-y divide-line">{keys.map((k) => <KeyRow key={k.id} k={k} />)}</ul>}
      <form onSubmit={submit} className="grid items-end gap-3 sm:grid-cols-[1fr_2fr_7rem_auto]">
        <label className="block">
          <span className="legend block">Name</span>
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="Personal" required />
        </label>
        <label className="block">
          <span className="legend block">SerpApi key</span>
          <input className="input" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} required />
        </label>
        <label className="block">
          <span className="legend block">Monthly limit</span>
          <input className="input" type="number" min={1} max={1000000} value={limit} onChange={(e) => setLimit(e.target.value)} required />
        </label>
        <button className="btn" disabled={pending}>{pending ? "Checking…" : "Add key"}</button>
      </form>
      <Message state={state} />
    </div>
  );
}
