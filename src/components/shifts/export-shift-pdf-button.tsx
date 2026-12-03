"use client";

import * as React from "react";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ExportShiftPdfButton({
  shiftId,
  shiftNumber,
}: {
  shiftId: string;
  shiftNumber: string;
}) {
  const [downloading, setDownloading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleExport() {
    if (downloading) return;
    setDownloading(true);
    setError(null);
    try {
      const response = await fetch(`/api/shifts/${encodeURIComponent(shiftId)}/pdf`, {
        method: "GET",
        credentials: "same-origin",
      });
      if (!response.ok) {
        let message = "Unable to generate shift PDF.";
        try {
          const payload = (await response.json()) as { message?: string };
          if (payload?.message) message = payload.message;
        } catch {
          // keep generic message when body isn't JSON
        }
        setError(message);
        return;
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `fuelshift-shift-${shiftNumber}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setError("Network error while downloading shift PDF.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col items-start sm:items-end gap-1">
      <Button
        type="button"
        variant="outline"
        disabled={downloading}
        onClick={() => void handleExport()}
      >
        <FileDown className="size-4" aria-hidden="true" />
        {downloading ? "Generating PDF…" : "Export PDF"}
      </Button>
      {error && (
        <p role="alert" className="text-xs font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
