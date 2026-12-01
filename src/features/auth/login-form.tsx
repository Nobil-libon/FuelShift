"use client";
import { useActionState } from "react";
import { signIn } from "./actions";
import { Button } from "@/components/ui/button";

export function LoginForm({ enabled, accessDenied }: { enabled: boolean; accessDenied: boolean }) {
  const [state, action, pending] = useActionState(signIn, { error: null });
  return <form action={action} className="space-y-5">
    <div><label htmlFor="email">Email address</label><input id="email" name="email" type="email" autoComplete="username" required maxLength={254} disabled={pending || !enabled} /></div>
    <div><label htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required maxLength={1024} disabled={pending || !enabled} /></div>
    <p role="status" aria-live="polite" className="text-sm text-red-800">{state.error || (accessDenied ? "Access denied. Sign in with an authorized account." : !enabled ? "Sign-in is not available yet." : "")}</p>
    <Button type="submit" disabled={pending || !enabled} className="w-full">{pending ? "Signing in…" : "Sign in"}</Button>
  </form>;
}
