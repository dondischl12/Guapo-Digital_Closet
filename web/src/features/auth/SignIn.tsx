import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import type { AuthService } from "../../data/auth";
import { userMessage } from "../../data/errors";
import { Button } from "../../ui/Button";
import { Spinner } from "../../ui/Spinner";
import { EditorialTitle, Kicker } from "../../ui/Text";
import styles from "./SignIn.module.css";

const CODE_LENGTH = 6;
const RESEND_COOLDOWN_S = 60;
const PLAUSIBLE_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

type Step = { readonly kind: "email" } | { readonly kind: "code"; readonly sentTo: string };

/** Email → 6-digit code, or the link in the same email. Mirrors the app's SignInView. */
export function SignIn({ auth }: { readonly auth: AuthService }) {
    const [step, setStep] = useState<Step>({ kind: "email" });
    const [email, setEmail] = useState("");
    const [code, setCode] = useState("");
    const [working, setWorking] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [resendAt, setResendAt] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const codeInput = useRef<HTMLInputElement>(null);

    const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
    useEffect(() => {
        if (wait === 0) return;
        const timer = window.setInterval(() => {
            setNow(Date.now());
        }, 1000);
        return () => {
            window.clearInterval(timer);
        };
    }, [wait]);

    async function run(action: string, work: () => Promise<void>): Promise<boolean> {
        setWorking(true);
        setProblem(null);
        try {
            await work();
            return true;
        } catch (error) {
            setProblem(userMessage(error, action).message);
            return false;
        } finally {
            setWorking(false);
        }
    }

    async function sendCode(event?: SyntheticEvent) {
        event?.preventDefault();
        const address = email.trim().toLowerCase();
        if (!PLAUSIBLE_EMAIL.test(address)) {
            setProblem("That doesn't look like an email address.");
            return;
        }
        if (working) return;
        const sent = await run("send the code", () => auth.sendCode(address));
        if (sent) {
            setCode("");
            setStep({ kind: "code", sentTo: address });
            setResendAt(Date.now() + RESEND_COOLDOWN_S * 1000);
            setNow(Date.now());
            window.setTimeout(() => codeInput.current?.focus(), 50);
        }
    }

    async function verify(token: string) {
        if (step.kind !== "code" || token.length !== CODE_LENGTH || working) return;
        const ok = await run("sign in", () => auth.verify(step.sentTo, token));
        if (!ok) setCode("");
    }

    return (
        <main className={styles.screen}>
            <header className={styles.hero}>
                <Kicker>Guapo</Kicker>
                <EditorialTitle lead="Dress from what you " emphasis="own" trail="." size={46} />
                <p className={styles.note} style={{ fontSize: "var(--body)" }}>
                    Your closet, photographed once, styled every morning.
                </p>
            </header>

            {step.kind === "email" ? (
                <form className={styles.form} onSubmit={(event) => void sendCode(event)} noValidate>
                    <label className={styles.label}>
                        <Kicker as="span">Email</Kicker>
                        <input
                            className={styles.input}
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            placeholder="you@example.com"
                            value={email}
                            onChange={(event) => {
                                setEmail(event.target.value);
                            }}
                            aria-invalid={problem ? true : undefined}
                            aria-describedby={problem ? "sign-in-problem" : undefined}
                        />
                    </label>
                    {problem ? (
                        <p id="sign-in-problem" className={styles.problem} role="alert">
                            {problem}
                        </p>
                    ) : null}
                    <Button type="submit" block disabled={working || email.trim() === ""}>
                        {working ? <Spinner label="Sending" /> : "Email me a code"}
                    </Button>
                    <p className={styles.note}>
                        You&apos;ll get a 6-digit code and a sign-in link. Use whichever is handier.
                        New here? The same code makes your account.
                    </p>
                </form>
            ) : (
                <form
                    className={styles.form}
                    onSubmit={(event) => {
                        event.preventDefault();
                        void verify(code);
                    }}
                >
                    <p className={styles.note} style={{ fontSize: "var(--body)" }}>
                        We sent a code to{" "}
                        <strong style={{ color: "var(--ink)" }}>{step.sentTo}</strong>. Type it
                        here, or open the link in the email.
                    </p>
                    <label className={styles.label}>
                        <Kicker as="span">Code</Kicker>
                        <input
                            ref={codeInput}
                            className={`${styles.input} ${styles.code}`}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            placeholder="······"
                            maxLength={CODE_LENGTH}
                            value={code}
                            onChange={(event) => {
                                const digits = event.target.value
                                    .replace(/\D/g, "")
                                    .slice(0, CODE_LENGTH);
                                setCode(digits);
                                if (digits.length === CODE_LENGTH) void verify(digits);
                            }}
                            aria-invalid={problem ? true : undefined}
                            aria-describedby={problem ? "code-problem" : undefined}
                        />
                    </label>
                    {problem ? (
                        <p id="code-problem" className={styles.problem} role="alert">
                            {problem}
                        </p>
                    ) : null}
                    <Button type="submit" block disabled={working || code.length !== CODE_LENGTH}>
                        {working ? <Spinner label="Signing in" /> : "Sign in"}
                    </Button>
                    <div className={styles.links}>
                        <Button
                            variant="quiet"
                            onClick={() => {
                                setStep({ kind: "email" });
                                setCode("");
                                setProblem(null);
                            }}
                        >
                            Use a different email
                        </Button>
                        <Button
                            variant="quiet"
                            disabled={wait > 0 || working}
                            onClick={() => void sendCode()}
                        >
                            {wait > 0 ? `Resend in ${wait}s` : "Resend code"}
                        </Button>
                    </div>
                </form>
            )}

            {auth.isDemo ? (
                <aside className={styles.demo}>
                    <Kicker as="span">Demo mode</Kicker>
                    <span>
                        No backend is configured, so this uses a sample closet. Any email and any 6
                        digits will sign you in.
                    </span>
                </aside>
            ) : null}
        </main>
    );
}
