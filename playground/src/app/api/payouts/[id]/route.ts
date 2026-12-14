import { NextResponse } from "next/server";
import { protectApi } from "@kinde-oss/kinde-auth-nextjs/server";
import {
  deletePayoutAccount,
  listPayoutAccounts,
} from "../../../../lib/payoutStore";

/**
 * Deleting a payout account is a sensitive action: require MFA in the last
 * 5 minutes (RFC 9470 step-up). Unmet context returns WWW-Authenticate.
 */
const deleteHandler = async (
  _req: Request,
  context: { params: Promise<{ id: string }> },
) => {
  const { id } = await context.params;
  const deleted = deletePayoutAccount(id);

  if (!deleted) {
    return NextResponse.json(
      { statusCode: 404, message: "Payout account not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    deleted,
    remaining: listPayoutAccounts(),
  });
};

export const DELETE = protectApi(deleteHandler, {
  acr: "mfa",
  maxAge: 300,
});
