import type { Metadata } from "next";
import { accessConfigured } from "@/lib/access";

export const metadata: Metadata = { title: "Private site", robots: { index: false } };

export default async function Locked({ searchParams }: PageProps<"/login">) {
  const { key } = await searchParams;
  return (
    <div className="mx-auto mt-10 max-w-sm">
      <h1 className="text-2xl font-semibold">This site is private</h1>
      {accessConfigured() ? (
        <form action="/unlock" className="card mt-6 space-y-4">
          <p className="text-muted">Open your private link, or enter the access key from it. This device will be remembered.</p>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Access key</span>
            <input className="input" type="password" name="key" autoComplete="current-password" required />
          </label>
          {key === "wrong" && <p role="alert" className="text-sm font-medium text-accent">That key isn&apos;t right.</p>}
          <button className="btn w-full">Open</button>
        </form>
      ) : (
        <p className="card mt-6">No access key is set. Add <code>ACCESS_KEY</code> (at least 24 characters) to the server&apos;s environment, then redeploy.</p>
      )}
    </div>
  );
}
