import { AlertTriangle } from "lucide-react";

export function RpcErrorBanner({
  code,
  message,
}: {
  code?: string | null;
  message: string;
}) {
  const isBlockedOrInternal = code === "INTERNAL";
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-red-700" />
      <div>
        <p className="font-semibold">
          {code ? `${code}: ` : ""}
          {message}
        </p>
        {isBlockedOrInternal && (
          <p className="mt-1 text-xs text-red-800">
            Note: In the current environment, M002–M007 RPC migrations or application EXECUTE grants
            may not yet be enabled on the database.
          </p>
        )}
      </div>
    </div>
  );
}
