"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  changePriceAction,
  createNozzleAction,
  setThresholdAction,
  updateNozzleAction,
} from "@/features/config/actions";
import { ConfirmDialog } from "@/components/shifts/confirm-dialog";
import { RpcErrorBanner } from "@/components/shifts/rpc-error-banner";
import { BooleanBadge } from "@/components/shifts/status-badge";
import { Button } from "@/components/ui/button";
import {
  createNozzleInputSchema,
  moneyInputStringSchema,
  positivePriceInputSchema,
  type NozzleDto,
  type Product,
  type SettingsDto,
} from "@/types/contracts";
import { formatUtcTimestamp } from "@/lib/shifts/presentation";

export function StationConfigPanel({
  initialSettings,
  initialNozzles,
  initialError,
}: {
  initialSettings: SettingsDto | null;
  initialNozzles: ReadonlyArray<NozzleDto>;
  initialError?: { code: string; message: string } | null;
}) {
  const router = useRouter();
  const [settings, setSettings] = React.useState<SettingsDto | null>(initialSettings);
  const [nozzles, setNozzles] = React.useState<ReadonlyArray<NozzleDto>>(initialNozzles);
  const [error, setError] = React.useState<{ code: string; message: string } | null>(
    initialError ?? null,
  );
  const [notice, setNotice] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<string | null>(null);

  const [thresholdInput, setThresholdInput] = React.useState(
    initialSettings?.discrepancy_threshold ?? "0.00",
  );

  const [newCode, setNewCode] = React.useState("");
  const [newProduct, setNewProduct] = React.useState<Product>("PETROL");
  const [newPrice, setNewPrice] = React.useState("");
  const [newInitial, setNewInitial] = React.useState("0.000");

  const [priceDrafts, setPriceDrafts] = React.useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const n of initialNozzles) map[n.id] = n.price_per_litre;
    return map;
  });

  const [reactivationDialog, setReactivationDialog] = React.useState<{
    nozzle: NozzleDto;
    verified: boolean;
  } | null>(null);

  const intentRef = React.useRef<{ signature: string; requestId: string } | null>(null);
  function nextRequestId(signature: string): string {
    if (!intentRef.current || intentRef.current.signature !== signature) {
      intentRef.current = { signature, requestId: crypto.randomUUID() };
    }
    return intentRef.current.requestId;
  }

  async function handleSaveThreshold(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const trimmed = thresholdInput.trim();
    if (!moneyInputStringSchema.safeParse(trimmed).success) {
      setError({
        code: "INVALID_INPUT",
        message: "Discrepancy threshold must be a non-negative decimal with up to 2 decimals.",
      });
      return;
    }
    const reqId = nextRequestId(`threshold:${trimmed}`);
    setPending("threshold");
    try {
      const res = await setThresholdAction(reqId, trimmed);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setSettings(res.data);
      setThresholdInput(res.data.discrepancy_threshold);
      setNotice(`Discrepancy threshold updated to INR ${res.data.discrepancy_threshold}.`);
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to update threshold." });
    } finally {
      setPending(null);
    }
  }

  async function handleCreateNozzle(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = createNozzleInputSchema.safeParse({
      code: newCode,
      product: newProduct,
      price_text: newPrice.trim(),
      initial_text: newInitial.trim(),
    });
    if (!parsed.success) {
      setError({
        code: "INVALID_INPUT",
        message:
          "Check nozzle code (1-24 alphanumeric/_/-), positive price (0.01-9999.99), and valid initial reading.",
      });
      return;
    }
    const reqId = nextRequestId(`create:${JSON.stringify(parsed.data)}`);
    setPending("create");
    try {
      const res = await createNozzleAction(reqId, parsed.data);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setNozzles((prev) => [...prev, res.data].sort((a, b) => a.code.localeCompare(b.code)));
      setPriceDrafts((prev) => ({ ...prev, [res.data.id]: res.data.price_per_litre }));
      setNewCode("");
      setNewPrice("");
      setNewInitial("0.000");
      setNotice(`Nozzle ${res.data.code} created.`);
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to create nozzle." });
    } finally {
      setPending(null);
    }
  }

  async function handleChangePrice(nozzle: NozzleDto) {
    setError(null);
    setNotice(null);
    const priceText = (priceDrafts[nozzle.id] ?? "").trim();
    if (!positivePriceInputSchema.safeParse(priceText).success) {
      setError({
        code: "INVALID_INPUT",
        message: "Price per litre must be between 0.01 and 9999.99 (up to 2 decimal places).",
      });
      return;
    }
    const reqId = nextRequestId(`price:${nozzle.id}:${priceText}`);
    setPending(`price:${nozzle.id}`);
    try {
      const res = await changePriceAction(reqId, nozzle.id, priceText);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setNozzles((prev) => prev.map((n) => (n.id === res.data.id ? res.data : n)));
      setPriceDrafts((prev) => ({ ...prev, [res.data.id]: res.data.price_per_litre }));
      setNotice(`Price for ${res.data.code} updated to INR ${res.data.price_per_litre}.`);
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to update nozzle price." });
    } finally {
      setPending(null);
    }
  }

  async function handleToggleActive(nozzle: NozzleDto, reactivationVerified?: boolean) {
    setError(null);
    setNotice(null);
    const nextActive = !nozzle.is_active;
    const patch = nextActive
      ? { is_active: true, reactivation_verified: Boolean(reactivationVerified) }
      : { is_active: false };
    const reqId = nextRequestId(`toggle:${nozzle.id}:${JSON.stringify(patch)}`);
    setPending(`toggle:${nozzle.id}`);
    try {
      const res = await updateNozzleAction(reqId, nozzle.id, patch);
      if (!res.ok) {
        setError({ code: res.code, message: res.message });
        return;
      }
      setNozzles((prev) => prev.map((n) => (n.id === res.data.id ? res.data : n)));
      setReactivationDialog(null);
      setNotice(
        `Nozzle ${res.data.code} is now ${res.data.is_active ? "active" : "inactive"}.`,
      );
      router.refresh();
    } catch {
      setError({ code: "INTERNAL", message: "Unable to update nozzle status." });
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-6">
      <div
        role="note"
        className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
      >
        Configuration changes apply to <strong>future shifts only</strong>. Existing open, returned,
        submitted, or approved shifts preserve their snapshotted baselines, prices, and threshold.
      </div>

      {error && <RpcErrorBanner code={error.code} message={error.message} />}
      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-900"
        >
          {notice}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Discrepancy Threshold</h2>
        <p className="mt-1 text-sm text-slate-600">
          Current threshold:{" "}
          <span className="font-mono font-semibold text-slate-900">
            {settings ? `INR ${settings.discrepancy_threshold}` : "Unavailable"}
          </span>
          {settings && ` · Updated ${formatUtcTimestamp(settings.updated_at)}`}
        </p>
        <form onSubmit={handleSaveThreshold} className="mt-4 flex flex-wrap items-end gap-3">
          <div className="w-full max-w-xs">
            <label htmlFor="threshold-input">New threshold (INR)</label>
            <input
              id="threshold-input"
              type="text"
              inputMode="decimal"
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              disabled={pending !== null}
              className="font-mono text-sm"
            />
          </div>
          <Button type="submit" disabled={pending !== null}>
            {pending === "threshold" ? "Saving…" : "Update threshold"}
          </Button>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Add Nozzle</h2>
        <p className="mt-1 text-xs text-slate-600">
          Allowed only when no shift is unresolved. Up to 100 active nozzles permitted.
        </p>
        <form onSubmit={handleCreateNozzle} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label htmlFor="new-nozzle-code">Code</label>
            <input
              id="new-nozzle-code"
              type="text"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="P03"
              maxLength={24}
              disabled={pending !== null}
            />
          </div>
          <div>
            <label htmlFor="new-nozzle-product">Product</label>
            <select
              id="new-nozzle-product"
              value={newProduct}
              onChange={(e) => setNewProduct(e.target.value as Product)}
              disabled={pending !== null}
              className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 text-sm"
            >
              <option value="PETROL">PETROL</option>
              <option value="DIESEL">DIESEL</option>
            </select>
          </div>
          <div>
            <label htmlFor="new-nozzle-price">Price / L (INR)</label>
            <input
              id="new-nozzle-price"
              type="text"
              inputMode="decimal"
              value={newPrice}
              onChange={(e) => setNewPrice(e.target.value)}
              placeholder="102.50"
              disabled={pending !== null}
              className="font-mono text-sm"
            />
          </div>
          <div>
            <label htmlFor="new-nozzle-initial">Initial reading (L)</label>
            <input
              id="new-nozzle-initial"
              type="text"
              inputMode="decimal"
              value={newInitial}
              onChange={(e) => setNewInitial(e.target.value)}
              placeholder="0.000"
              disabled={pending !== null}
              className="font-mono text-sm"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={pending !== null} className="w-full">
              {pending === "create" ? "Creating…" : "Create nozzle"}
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">
          Station Nozzles ({nozzles.length})
        </h2>
        {nozzles.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No nozzles loaded.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-3">Code</th>
                  <th className="px-3 py-3">Product</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Initial Reading</th>
                  <th className="px-3 py-3">Price / L (INR)</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {nozzles.map((n) => (
                  <tr key={n.id}>
                    <td className="px-3 py-3 font-semibold text-slate-900">{n.code}</td>
                    <td className="px-3 py-3">{n.product}</td>
                    <td className="px-3 py-3">
                      <BooleanBadge
                        active={n.is_active}
                        trueLabel="ACTIVE"
                        falseLabel="INACTIVE"
                      />
                    </td>
                    <td className="px-3 py-3 font-mono text-xs">{n.initial_reading} L</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <label htmlFor={`price-${n.id}`} className="sr-only">
                          Price per litre for {n.code}
                        </label>
                        <input
                          id={`price-${n.id}`}
                          type="text"
                          inputMode="decimal"
                          value={priceDrafts[n.id] ?? n.price_per_litre}
                          onChange={(e) =>
                            setPriceDrafts((prev) => ({ ...prev, [n.id]: e.target.value }))
                          }
                          disabled={pending !== null}
                          className="max-w-28 font-mono text-xs"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending !== null}
                          onClick={() => handleChangePrice(n)}
                        >
                          {pending === `price:${n.id}` ? "Saving…" : "Save price"}
                        </Button>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right">
                      {n.is_active ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending !== null}
                          onClick={() => handleToggleActive(n)}
                        >
                          Deactivate
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={pending !== null}
                          onClick={() =>
                            setReactivationDialog({ nozzle: n, verified: false })
                          }
                        >
                          Reactivate
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={reactivationDialog !== null}
        title={
          reactivationDialog
            ? `Reactivate nozzle ${reactivationDialog.nozzle.code}`
            : "Reactivate nozzle"
        }
        description="Confirm that the physical dispenser meter baseline has been verified before reactivating this nozzle for future shifts."
        confirmLabel="Confirm reactivation"
        pending={pending?.startsWith("toggle:") ?? false}
        confirmDisabled={!reactivationDialog?.verified}
        onCancel={() => setReactivationDialog(null)}
        onConfirm={() => {
          if (reactivationDialog && reactivationDialog.verified) {
            handleToggleActive(reactivationDialog.nozzle, true);
          }
        }}
      >
        {reactivationDialog && (
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-200 p-3 text-xs text-slate-800">
            <input
              type="checkbox"
              className="mt-0.5 size-4 w-4 min-h-4"
              checked={reactivationDialog.verified}
              onChange={(e) =>
                setReactivationDialog({
                  nozzle: reactivationDialog.nozzle,
                  verified: e.target.checked,
                })
              }
            />
            <span>
              I confirm physical meter continuity for nozzle {reactivationDialog.nozzle.code} has
              been verified.
            </span>
          </label>
        )}
      </ConfirmDialog>
    </div>
  );
}
