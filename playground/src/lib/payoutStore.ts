/**
 * In-memory demo store for the step-up playground.
 * Resets when the Next.js server restarts.
 */

export type PayoutAccount = {
  id: string;
  name: string;
  last4: string;
  type: "checking" | "savings";
};

const seed = (): PayoutAccount[] => [
  { id: "acct_checking", name: "Primary Checking", last4: "4242", type: "checking" },
  { id: "acct_savings", name: "Business Savings", last4: "9910", type: "savings" },
  { id: "acct_reserve", name: "Tax Reserve", last4: "1100", type: "savings" },
];

let accounts: PayoutAccount[] = seed();

export const listPayoutAccounts = (): PayoutAccount[] => [...accounts];

export const deletePayoutAccount = (id: string): PayoutAccount | null => {
  const found = accounts.find((account) => account.id === id) ?? null;
  if (!found) {
    return null;
  }
  accounts = accounts.filter((account) => account.id !== id);
  return found;
};

export const resetPayoutAccounts = (): PayoutAccount[] => {
  accounts = seed();
  return listPayoutAccounts();
};
