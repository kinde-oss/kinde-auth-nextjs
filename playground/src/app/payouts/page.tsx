import Link from "next/link";
import {
  getKindeServerSession,
  protectPage,
} from "@kinde-oss/kinde-auth-nextjs/server";
import { listPayoutAccounts } from "../../lib/payoutStore";
import { DeletePayoutButton } from "./DeletePayoutButton";
import { ResetPayoutsButton } from "./ResetPayoutsButton";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const asString = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

async function PayoutsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const retryId = asString(params.retry);
  const error = asString(params.error);
  const errorDescription = asString(params.error_description);

  const { getAuthenticationContext, getIdToken } = getKindeServerSession();
  const context = await getAuthenticationContext();
  const idToken = await getIdToken();
  const accounts = listPayoutAccounts();

  return (
    <div className="container" style={{ padding: "2rem 0", maxWidth: 820 }}>
      <p className="text-display-2">Payout accounts</p>
      <p className="text-body-1">
        Real-world step-up demo: <strong>deleting</strong> an account calls{" "}
        <code>DELETE /api/payouts/:id</code>, which requires{" "}
        <code>acr=mfa</code> and <code>maxAge=300</code>. If your session is
        only single-factor (or MFA is older than 5 minutes), the API returns a
        step-up challenge and the UI sends you through Kinde, then retries once.
      </p>

      <p className="text-body-3" style={{ marginTop: "0.75rem" }}>
        <Link href="/step-up">← Back to harness tests</Link>
      </p>

      {error && (
        <div
          style={{
            marginTop: 16,
            padding: 12,
            background: "#fff4f4",
            border: "1px solid #f3b0b0",
            borderRadius: 6,
          }}
        >
          <p className="text-heading-2">Step-up could not be completed</p>
          <pre style={{ fontSize: 12, margin: 0 }}>
            {JSON.stringify({ error, error_description: errorDescription }, null, 2)}
          </pre>
          <p className="text-body-3" style={{ marginTop: 8 }}>
            You should still be signed in. Enroll MFA (or a passkey) and try
            again.
          </p>
        </div>
      )}

      <section
        style={{
          marginTop: "1.5rem",
          padding: "1rem",
          border: "1px solid #ddd",
          borderRadius: 8,
        }}
      >
        <p className="text-heading-2">Current authentication context</p>
        <pre
          style={{
            fontSize: 12,
            overflow: "auto",
            background: "#f6f6f6",
            padding: 12,
            borderRadius: 6,
          }}
        >
          {JSON.stringify(
            {
              acr: context?.acr ?? null,
              amr: context?.amr ?? [],
              authTime: context?.authTime ?? null,
              email: (idToken as { email?: string } | null)?.email ?? null,
              meetsDeleteRequirement:
                context?.acr === "mfa" || context?.acr === "phr"
                  ? context.authTime != null &&
                    Math.floor(Date.now() / 1000) - context.authTime <= 300
                  : false,
            },
            null,
            2,
          )}
        </pre>
        <p className="text-body-3">
          If <code>meetsDeleteRequirement</code> is false, the next Delete click
          will trigger step-up.
        </p>
      </section>

      <section style={{ marginTop: "2rem" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            marginBottom: 12,
          }}
        >
          <p className="text-heading-2" style={{ margin: 0 }}>
            Linked accounts
          </p>
          <ResetPayoutsButton />
        </div>

        {accounts.length === 0 ? (
          <p className="text-body-2">
            No accounts left. Reset the demo list to try again.
          </p>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {accounts.map((account) => (
              <li
                key={account.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 16,
                  padding: "12px 0",
                  borderBottom: "1px solid #eee",
                }}
              >
                <div>
                  <p className="text-heading-2" style={{ margin: 0 }}>
                    {account.name}
                  </p>
                  <p className="text-body-3" style={{ margin: 0 }}>
                    {account.type} ·····{account.last4}
                  </p>
                </div>
                <DeletePayoutButton
                  accountId={account.id}
                  accountName={account.name}
                  autoRetry={retryId === account.id}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <ol className="text-body-3" style={{ marginTop: "2rem" }}>
        <li>Sign in with a user that has MFA enrolled (optional MFA policy).</li>
        <li>
          If <code>acr</code> is null, click <strong>Delete</strong> — you should
          be sent through Kinde for MFA, then return here and the delete retries.
        </li>
        <li>
          Delete another account within 5 minutes — no second MFA prompt if
          context still meets <code>maxAge: 300</code>.
        </li>
        <li>
          Wait 5+ minutes (or use a user without MFA) to see challenge / unmet
          behaviour again.
        </li>
      </ol>
    </div>
  );
}

export default protectPage(PayoutsPage, {
  postLoginRedirectURL: "/payouts",
  // Page itself only requires sign-in; the sensitive action is the API delete.
  // Uncomment to also gate viewing this page behind MFA:
  // acr: "mfa",
  // maxAge: 300,
  // stepUpFallbackPath: "/step-up",
});
