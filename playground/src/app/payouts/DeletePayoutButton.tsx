"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { handleStepUpChallenge } from "@kinde-oss/kinde-auth-nextjs/components";

type Props = {
  accountId: string;
  accountName: string;
  /** When set (from ?retry= after step-up), auto-retry delete once. */
  autoRetry?: boolean;
};

export function DeletePayoutButton({
  accountId,
  accountName,
  autoRetry = false,
}: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const retried = useRef(false);

  const runDelete = async () => {
    setError(null);
    const response = await fetch(`/api/payouts/${accountId}`, {
      method: "DELETE",
    });

    // API asked for stronger auth — redirect to Kinde, then come back with ?retry=
    if (
      await handleStepUpChallenge(response, {
        returnTo: `/payouts?retry=${encodeURIComponent(accountId)}`,
      })
    ) {
      return;
    }

    if (response.status === 404) {
      setError("Account already removed.");
      startTransition(() => router.refresh());
      return;
    }

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      setError(body?.message ?? `Delete failed (${response.status})`);
      return;
    }

    // Clear retry query if present, then refresh the list.
    startTransition(() => {
      router.replace("/payouts");
      router.refresh();
    });
  };

  useEffect(() => {
    if (!autoRetry || retried.current) {
      return;
    }
    retried.current = true;
    void runDelete();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on return from step-up
  }, [autoRetry]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <button
        type="button"
        className="btn btn-dark"
        disabled={pending}
        onClick={() => {
          if (
            !window.confirm(
              `Delete “${accountName}”? This requires MFA from the last 5 minutes.`,
            )
          ) {
            return;
          }
          void runDelete();
        }}
      >
        {pending || autoRetry ? "Working…" : "Delete"}
      </button>
      {error && (
        <span className="text-body-3" style={{ color: "#b00020" }}>
          {error}
        </span>
      )}
    </div>
  );
}
