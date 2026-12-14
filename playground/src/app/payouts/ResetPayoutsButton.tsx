"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function ResetPayoutsButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div>
      <button
        type="button"
        className="btn btn-ghost"
        disabled={pending}
        onClick={async () => {
          setError(null);
          const response = await fetch("/api/payouts/reset", { method: "POST" });
          if (!response.ok) {
            setError("Could not reset the demo list.");
            return;
          }
          startTransition(() => router.refresh());
        }}
      >
        {pending ? "Resetting…" : "Reset demo accounts"}
      </button>
      {error && (
        <p className="text-body-3" style={{ color: "#b00020" }}>
          {error}
        </p>
      )}
    </div>
  );
}
