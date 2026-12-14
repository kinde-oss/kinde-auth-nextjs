import Link from "next/link";
import { StepUpLink } from "@kinde-oss/kinde-auth-nextjs/components";
import { getKindeServerSession } from "@kinde-oss/kinde-auth-nextjs/server";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const asString = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * Manual harness for the current step-up increment (`/api/auth/step_up` + callback).
 * Open each case while signed in / signed out and confirm the behaviour in the list.
 */
export default async function StepUpPlaygroundPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const { isAuthenticated, getIdToken } = getKindeServerSession();
  const signedIn = await isAuthenticated();
  const idToken = signedIn ? await getIdToken() : null;

  const error = asString(params.error);
  const errorDescription = asString(params.error_description);
  const returnedAcr = asString(params.acr);
  const returnedMaxAge = asString(params.max_age);

  const cases = [
    {
      title: "1. Happy path — MFA step-up (signed in)",
      href: "/api/auth/step_up?acr=mfa&post_login_redirect_url=%2Fstep-up",
      expect:
        "Kinde asks only for MFA (if session is single-factor or stale). Returns here with new tokens; no error query.",
      needsAuth: true,
    },
    {
      title: "2. Fresh MFA — max_age=0",
      href: "/api/auth/step_up?acr=mfa&max_age=0&post_login_redirect_url=%2Fstep-up",
      expect:
        "Always re-verifies MFA even if you just stepped up. auth_time should update.",
      needsAuth: true,
    },
    {
      title: "3. Recency only — max_age=40 (no acr)",
      href: "/api/auth/step_up?max_age=40&post_login_redirect_url=%2Fstep-up",
      expect:
        "If auth is older than 5 minutes, Kinde asks for first factor again (and MFA if policy requires it).",
      needsAuth: true,
    },
    {
      title: "4. Passkey — acr=phr",
      href: "/api/auth/step_up?acr=phr&post_login_redirect_url=%2Fstep-up",
      expect:
        "Passkey prompt if enrolled + passkeys enabled. Otherwise callback with error=unmet_authentication_requirements (session kept).",
      needsAuth: true,
    },
    {
      title: "5. Unmet MFA — user with no enrolled factor",
      href: "/api/auth/step_up?acr=mfa&post_login_redirect_url=%2Fstep-up",
      expect:
        "Use a signed-in user who never enrolled MFA (MFA policy optional + skipped). Expect return here with error=unmet_authentication_requirements; still signed in.",
      needsAuth: true,
    },
    {
      title: "6. Cold start — signed out + acr (decision #4)",
      href: "/api/auth/step_up?acr=mfa&post_login_redirect_url=%2Fstep-up",
      expect:
        "Redirects to /api/auth/login?acr_values=mfa&… then Kinde. Sign out first.",
      needsAuth: false,
    },
    {
      title: "7. Validation — missing acr and max_age",
      href: "/api/auth/step_up?post_login_redirect_url=%2Fstep-up",
      expect: "Server throws: stepUp requires acr or maxAge.",
      needsAuth: null,
    },
    {
      title: "8. Validation — prompt=none rejected",
      href: "/api/auth/step_up?acr=mfa&prompt=none&post_login_redirect_url=%2Fstep-up",
      expect: "Server throws: stepUp cannot send prompt=none…",
      needsAuth: null,
    },
    {
      title: "9. Validation — invalid acr",
      href: "/api/auth/step_up?acr=urn:example:loa&post_login_redirect_url=%2Fstep-up",
      expect: 'Server throws: acrValues must be "mfa" or "phr".',
      needsAuth: null,
    },
    {
      title: "10. Unsupported environment — acr (see checklist)",
      href: "/api/auth/step_up?acr=mfa&post_login_redirect_url=%2Fstep-up",
      expect:
        "Only when discovery has no acr_values_supported AND claims for step-up are off, or you force isStepUpSupported=false. Expect: Step-up is not supported on this environment.",
      needsAuth: true,
    },
  ] as const;

  return (
    <div className="container" style={{ padding: "2rem 0", maxWidth: 820 }}>
      <p className="text-display-2">Step-up playground</p>
      <p className="text-body-1">
        Harness for <code>/api/auth/step_up</code>, callback errors, and
        components. For a real product-style flow (delete payout account → API
        challenge → step-up → retry), open{" "}
        <Link href="/payouts">Payout accounts</Link>.
      </p>

      <section
        style={{
          marginTop: "1.5rem",
          padding: "1rem",
          border: "1px solid #ddd",
          borderRadius: 8,
        }}
      >
        <p className="text-heading-2">Session</p>
        <p className="text-body-2">
          Signed in: <strong>{signedIn ? "yes" : "no"}</strong>
        </p>
        {idToken && (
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
                acr: (idToken as { acr?: string }).acr ?? null,
                amr: (idToken as { amr?: string[] }).amr ?? [],
                auth_time: (idToken as { auth_time?: number }).auth_time ?? null,
                email: (idToken as { email?: string }).email ?? null,
              },
              null,
              2,
            )}
          </pre>
        )}
        {error && (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              background: "#fff4f4",
              border: "1px solid #f3b0b0",
              borderRadius: 6,
            }}
          >
            <p className="text-heading-2">Callback error (session should still exist)</p>
            <pre style={{ fontSize: 12, margin: 0 }}>
              {JSON.stringify(
                {
                  error,
                  error_description: errorDescription,
                  acr: returnedAcr,
                  max_age: returnedMaxAge,
                },
                null,
                2,
              )}
            </pre>
          </div>
        )}
      </section>

      <section style={{ marginTop: "1.5rem" }}>
        <p className="text-heading-2">StepUpLink component</p>
        <StepUpLink className="btn btn-dark" acr="mfa" maxAge={300} returnTo="/step-up">
          Step up via StepUpLink
        </StepUpLink>
      </section>

      <ol style={{ marginTop: "2rem", paddingLeft: "1.25rem" }}>
        {cases.map((testCase) => (
          <li key={testCase.title} style={{ marginBottom: "1.25rem" }}>
            <p className="text-heading-2" style={{ marginBottom: 4 }}>
              {testCase.title}
            </p>
            <p className="text-body-3" style={{ marginBottom: 8 }}>
              {testCase.expect}
              {testCase.needsAuth === true && " (sign in first)"}
              {testCase.needsAuth === false && " (sign out first)"}
            </p>
            <Link className="btn btn-dark" href={testCase.href}>
              Run
            </Link>
          </li>
        ))}
      </ol>

      <p className="text-body-3" style={{ marginTop: "2rem" }}>
        Discovery check: open{" "}
        <code>
          {"{KINDE_ISSUER_URL}/.well-known/openid-configuration"}
        </code>{" "}
        and confirm <code>acr_values_supported</code> includes <code>mfa</code>{" "}
        / <code>phr</code>.
      </p>
    </div>
  );
}
