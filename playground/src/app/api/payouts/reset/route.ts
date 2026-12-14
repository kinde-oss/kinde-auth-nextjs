import { NextResponse } from "next/server";
import { getKindeServerSession } from "@kinde-oss/kinde-auth-nextjs/server";
import { resetPayoutAccounts } from "../../../../lib/payoutStore";

/** Restores the demo payout list (no step-up required). */
export async function POST() {
  const { isAuthenticated } = getKindeServerSession();
  if (!(await isAuthenticated())) {
    return NextResponse.json(
      { statusCode: 401, message: "Unauthorized" },
      { status: 401 },
    );
  }

  return NextResponse.json({
    ok: true,
    accounts: resetPayoutAccounts(),
  });
}
