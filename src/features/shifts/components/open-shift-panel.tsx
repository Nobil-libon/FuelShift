"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { openShiftAction } from "@/features/shifts/actions";
import { ConfirmDialog } from "@/components/shifts/confirm-dialog";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { BooleanBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import type { AttendantNozzleDto } from "@/types/contracts";

export function OpenShiftPanel({
  available,
  nozzles,
  availabilityError,
}: {
  available: boolean;
  nozzles: ReadonlyArray<AttendantNozzleDto>;
  availabilityError?: { code: string; message: string } | null;
}) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(
    availabilityError ?? null,
  );
  const requestIdRef = React.useRef<string | null>(null);

  const canOpen = available && nozzles.length >= 1 && !pending && !availabilityError;

  async function handleConfirmOpen() {
    if (!canOpen) return;
    setPending(true);
    setError(null);
    if (!requestIdRef.current) {
      requestIdRef.current = crypto.randomUUID();
    }
    try {
      const res = await openShiftAction(requestIdRef.current);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        setConfirmOpen(false);
        return;
      }
      setConfirmOpen(false);
      router.push("/attendant/shift");
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to open shift right now." });
      setConfirmOpen(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && <RpcErrorBanner code={error.code} message={error.message} />}

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Station Opening Readiness</h2>
            <p className="mt-1 text-sm text-slate-600">
              Opening meter readings and the active discrepancy threshold are snapshotted
              atomically by the database from the last approved shift or initial nozzle baseline.
            </p>
          </div>
          <BooleanBadge
            active={available}
            trueLabel="STATION AVAILABLE"
            falseLabel="STATION OCCUPIED OR NOT READY"
          />
        </div>

        <dl className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Active Nozzles
            </dt>
            <dd className="mt-1 text-2xl font-bold text-slate-900">{nozzles.length}</dd>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <dt className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Opening Rule
            </dt>
            <dd className="mt-1 text-sm font-medium text-slate-800">
              Single active station shift; baselines frozen server-side on commit.
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h3 className="text-base font-semibold text-slate-900">
          Active Nozzles Scheduled for Snapshot
        </h3>
        {nozzles.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">
            No active nozzles are configured. Contact a station manager to configure active
            nozzles before opening a shift.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[460px] border-collapse text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Current Price</th>
                  <th className="px-4 py-3">Opening Reading</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {nozzles.map((n) => (
                  <tr key={n.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{n.code}</td>
                    <td className="px-4 py-3 text-slate-700">{n.product}</td>
                    <td className="px-4 py-3 font-mono text-xs">INR {n.price_per_litre}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      Assigned server-side on open
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
          <p className="text-xs text-slate-600">
            {available
              ? "Ready to open a new shift under your attendant profile."
              : "Shift opening is blocked while another shift is unresolved or active nozzles are missing."}
          </p>
          <Button
            type="button"
            disabled={!canOpen}
            onClick={() => setConfirmOpen(true)}
          >
            {pending ? "Opening shift…" : "Open shift"}
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm shift opening"
        description={`Open a new shift with ${nozzles.length} active nozzle(s)? Opening baselines, prices, and threshold will be frozen by the server.`}
        confirmLabel="Open shift now"
        pending={pending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmOpen}
      />
    </div>
  );
}
