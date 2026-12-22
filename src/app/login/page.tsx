import type { Metadata } from "next";
import { LoginForm } from "@/components/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function Login({ searchParams }: PageProps<"/login">) {
  const { confirm } = await searchParams;
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return (
    <div className="mx-auto mt-10 max-w-sm">
      <h1 className="text-2xl font-semibold">Movie Booking Alerts</h1>
      <p className="mt-1 mb-6 text-muted">Know the moment booking opens for your movie, date and theater.</p>
      {confirm === "failed" && (
        <p className="mb-4 text-sm font-medium text-accent">
          That link didn&apos;t sign you in. If your email is already confirmed, sign in below.
        </p>
      )}
      {configured ? <LoginForm /> : (
        <p className="card">Supabase isn&apos;t configured. Add its URL and publishable key to the environment, then rebuild.</p>
      )}
    </div>
  );
}
