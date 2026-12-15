"use client";

import { config } from "../config/index";
import { routes } from "../config";
import { stepUp } from "../utils/stepUp/client";

/**
 * @typedef {Object} PropsType
 * @prop {React.ReactNode} children
 * @prop {"mfa"|"phr"} [acr]
 * @prop {number} [maxAge]
 * @prop {string} [orgCode]
 * @prop {string} [returnTo] Same-origin path to return to after step-up.
 *   Recommended for SSR so the server-rendered href matches the client.
 *   When omitted, a click handler fills the current path (avoids hydration
 *   mismatch from reading `window` during render).
 *
 * @typedef {PropsType & React.AnchorHTMLAttributes<HTMLAnchorElement>} Props
 */

/**
 * Navigates to `/api/auth/step_up` so the httpOnly Next session is updated.
 * Unlike the React SDK StepUpLink, this is a full-page redirect (not a popup).
 *
 * @param {Props} props
 */
export function StepUpLink({
  children,
  acr,
  maxAge,
  orgCode,
  returnTo,
  onClick,
  ...props
}) {
  if (acr == null && maxAge == null) {
    throw new Error("StepUpLink requires acr or maxAge.");
  }

  const params = new URLSearchParams();
  if (acr != null) params.set("acr", acr);
  if (maxAge != null) params.set("max_age", String(maxAge));
  if (orgCode != null) params.set("org_code", orgCode);
  // Only bake returnTo into href when explicitly provided (SSR-safe).
  if (returnTo != null) {
    params.set("post_login_redirect_url", returnTo);
  }

  const href = `${config.apiPath}/${routes.stepUp}?${params.toString()}`;

  // `href` last so callers cannot override the step-up URL via props.
  const { href: _ignoredHref, ...anchorProps } = props;

  const handleClick = (event) => {
    if (typeof onClick === "function") {
      onClick(event);
    }
    if (event.defaultPrevented) {
      return;
    }
    // Without an explicit returnTo, capture the current path on an unmodified
    // primary click targeting this window. Ctrl/Cmd-click and target=_blank
    // keep the anchor default (href may omit returnTo — prefer passing returnTo).
    if (returnTo == null && typeof window !== "undefined") {
      const isPrimaryUnmodified =
        event.button === 0 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey;
      const opensInSelf =
        !anchorProps.target ||
        anchorProps.target === "_self" ||
        anchorProps.target === "";
      if (!isPrimaryUnmodified || !opensInSelf) {
        return;
      }
      event.preventDefault();
      stepUp({
        acr,
        maxAge,
        orgCode,
        returnTo: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      });
    }
  };

  return (
    <a {...anchorProps} href={href} onClick={handleClick}>
      {children}
    </a>
  );
}
