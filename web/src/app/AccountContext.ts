import { createContext, useContext } from "react";
import type { Account } from "./account";

export const AccountContext = createContext<Account | null>(null);

/** The signed-in person's stores. Only screens inside the shell call it. */
export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error("useAccount() needs an <AccountContext.Provider> above it.");
  return account;
}
