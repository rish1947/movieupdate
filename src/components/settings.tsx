"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import {
  saveSettings, sendTest, subscribePush, telegramDisconnect, telegramLink, telegramVerify, unsubscribePush, type FormState,
} from "@/app/actions";
import type { Settings } from "@/lib/notify/send";
import { Message } from "./message";

/** Run an action, keeping its message and never leaving the button stuck. */
function useTask() {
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

export function SettingsForm({ settings }: { settings: Settings }) {
  const [state, action, pending] = useActionState(saveSettings, {});
  const [email, setEmail] = useState(settings.email ?? "");
  const channels = [["push_enabled", "Push"], ["telegram_enabled", "Telegram"], ["email_enabled", "Email"]] as const;
  return (
    <form action={action} className="space-y-4">
      <fieldset>
        <legend className="legend">Channels</legend>
        <div className="flex flex-wrap gap-2">
          {channels.map(([name, label]) => (
            <label key={name} className="chip">
              <input className="sr-only" type="checkbox" name={name} defaultChecked={settings[name]} />{label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="legend block">Email address</span>
        <input className="input" type="email" name="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <Message state={state} />
      <button className="btn" disabled={pending}>Save settings</button>
    </form>
  );
}

export function PushToggle({ vapidKey }: { vapidKey?: string }) {
  const [status, setStatus] = useState<"checking" | "unsupported" | "on" | "off">("checking");
  const { state, pending, run } = useTask();

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setStatus("unsupported");
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      setStatus((await registration.pushManager.getSubscription()) ? "on" : "off");
    })().catch(() => setStatus("unsupported"));
  }, []);

  if (!vapidKey) return <p className="text-sm text-muted">Push isn&apos;t configured on the server.</p>;
  if (status === "unsupported") {
    return <p className="text-sm text-muted">This browser can&apos;t receive push. On an iPhone, add this site to your Home Screen and open it from there.</p>;
  }

  const enable = async (): Promise<FormState> => {
    if ((await Notification.requestPermission()) !== "granted") {
      return { error: "Notifications are blocked. Allow them in your browser's site settings." };
    }
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey });
    const result = await subscribePush(subscription.toJSON());
    if (result.error) await subscription.unsubscribe();
    else setStatus("on");
    return result;
  };
  const disable = async (): Promise<FormState> => {
    const subscription = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (subscription) {
      await unsubscribePush(subscription.endpoint);
      await subscription.unsubscribe();
    }
    setStatus("off");
    return { ok: "Push is off for this device." };
  };
  return (
    <div className="space-y-3">
      <button className={status === "on" ? "btn-quiet" : "btn"} disabled={pending || status === "checking"} onClick={() => run(status === "on" ? disable : enable)}>
        {status === "on" ? "Turn off push here" : "Enable push notifications"}
      </button>
      <Message state={state} />
    </div>
  );
}

export function Telegram({ available, connected }: { available: boolean; connected: boolean }) {
  const [url, setUrl] = useState<string>();
  const { state, pending, run } = useTask();
  if (!available) return <p className="text-sm text-muted">Telegram isn&apos;t configured on the server.</p>;
  if (connected) {
    return (
      <div className="space-y-3">
        <p className="text-sm">Connected.</p>
        <button className="btn-quiet" disabled={pending} onClick={() => run(telegramDisconnect)}>Disconnect</button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {!url ? (
        <button className="btn" disabled={pending} onClick={() => run(async () => {
          const link = await telegramLink();
          setUrl(link.url);
          return { error: link.error };
        })}>Connect Telegram</button>
      ) : (
        <>
          <p className="text-sm">
            1. <a className="text-accent underline" href={url} target="_blank" rel="noreferrer">Open the bot</a> and press Start.<br />
            2. Come back and check the connection.
          </p>
          <button className="btn" disabled={pending} onClick={() => run(telegramVerify)}>Check connection</button>
        </>
      )}
      <Message state={state} />
    </div>
  );
}

export function TestButton() {
  const { state, pending, run } = useTask();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className="btn" disabled={pending} onClick={() => run(sendTest)}>{pending ? "Sending…" : "Send test alert"}</button>
      <Message state={state} />
    </div>
  );
}
