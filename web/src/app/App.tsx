import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DemoAuth, SupabaseAuth, type AuthService, type Session } from "../data/auth";
import { readBackendConfig, type BackendConfig } from "../data/config";
import { createSupabase } from "../data/supabase";
import { SignIn } from "../features/auth/SignIn";
import { Spinner } from "../ui/Spinner";
import { EditorialTitle, Kicker } from "../ui/Text";
import { ToastProvider } from "../ui/Toast";
import { closeAccount, openAccount, startAccount, type Account } from "./account";
import { AccountContext } from "./AccountContext";
import { Shell } from "./Shell";
import styles from "./App.module.css";

type Boot =
    | {
          readonly kind: "ready";
          readonly auth: AuthService;
          readonly remote: {
              readonly client: SupabaseClient;
              readonly config: BackendConfig;
          } | null;
      }
    | { readonly kind: "misconfigured"; readonly message: string };

/** Reads the build's config once. No config at all is demo mode, not an error. */
function boot(): Boot {
    try {
        const config = readBackendConfig();
        if (!config) return { kind: "ready", auth: new DemoAuth(), remote: null };
        const client = createSupabase(config);
        // The email's link comes back to this page, wherever it's hosted.
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        return {
            kind: "ready",
            auth: new SupabaseAuth(client, redirectTo),
            remote: { client, config },
        };
    } catch (error) {
        return {
            kind: "misconfigured",
            message: error instanceof Error ? error.message : String(error),
        };
    }
}

/**
 * The signed-in person's account: undefined while the stored session is
 * read, null when signed out. A token refresh for the same person keeps the
 * account; sign-out tears it down and clears this browser.
 */
function useSignedInAccount(auth: AuthService, remote: Parameters<typeof openAccount>[1]) {
    const [account, setAccount] = useState<Account | null | undefined>(undefined);
    useEffect(() => {
        let active = true;
        let current: Account | null = null;
        const apply = (session: Session | null) => {
            if (!active) return;
            if (session && current?.session.userId === session.userId) return;
            if (current) closeAccount(current);
            current = session ? openAccount(session, remote) : null;
            if (current) startAccount(current);
            setAccount(current);
        };
        const unsubscribe = auth.onChange(apply);
        auth.restore().then(apply, () => {
            apply(null);
        });
        return () => {
            // Unmounting isn't signing out: the account is dropped, its data kept.
            active = false;
            unsubscribe();
        };
    }, [auth, remote]);
    return account;
}

export function App() {
    const booted = useMemo(() => boot(), []);
    if (booted.kind === "misconfigured") return <Misconfigured message={booted.message} />;
    return <Signed auth={booted.auth} remote={booted.remote} />;
}

function Signed({
    auth,
    remote,
}: {
    readonly auth: AuthService;
    readonly remote: Parameters<typeof openAccount>[1];
}) {
    const account = useSignedInAccount(auth, remote);
    if (account === undefined) {
        return (
            <main className={styles.center}>
                <Spinner label="Opening your closet" />
            </main>
        );
    }
    if (account === null) return <SignIn auth={auth} />;
    return (
        <AccountContext.Provider value={account}>
            <ToastProvider>
                <Shell
                    key={account.session.userId}
                    onSignOut={async () => {
                        await auth.signOut();
                        // Whoever signs in next starts on Today, not on this person's last page.
                        history.replaceState(null, "", "#/today");
                    }}
                />
            </ToastProvider>
        </AccountContext.Provider>
    );
}

function Misconfigured({ message }: { readonly message: string }) {
    return (
        <main className={styles.center}>
            <Kicker>Setup problem</Kicker>
            <EditorialTitle lead="Guapo can't " emphasis="start" size={32} />
            <p className={styles.detail}>{message}</p>
        </main>
    );
}
