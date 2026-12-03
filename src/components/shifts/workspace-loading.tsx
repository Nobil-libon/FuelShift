export function WorkspaceLoading() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-6">
      <p className="text-sm font-medium text-slate-600">Loading workspace…</p>
      <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
        <div className="h-8 w-56 max-w-full rounded-lg bg-slate-200" />
        <div className="h-48 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="h-5 w-2/3 rounded bg-slate-100" />
          <div className="mt-6 h-4 w-full rounded bg-slate-100" />
          <div className="mt-3 h-4 w-4/5 rounded bg-slate-100" />
        </div>
      </div>
    </div>
  );
}
