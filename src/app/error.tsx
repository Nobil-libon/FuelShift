"use client";
import { Button } from "@/components/ui/button";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="mx-auto max-w-lg p-8"><h1 className="text-2xl font-semibold">Unable to load this page</h1><p className="my-5">Please try again. If this continues, contact your station administrator.</p><Button onClick={reset}>Try again</Button></main>;
}
