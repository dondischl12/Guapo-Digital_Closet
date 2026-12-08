import type { SupabaseClient } from "@supabase/supabase-js";
import { BackendError, fromAuthError, fromNetworkError } from "./errors";

export interface Session {
  readonly userId: string;
  readonly email: string | null;
}

/** Email → 6-digit code (or the magic link in the same email). */
export interface AuthService {
  readonly isDemo: boolean;
  /** Resolves once the stored session (or a link in the URL) has been read. */
  restore(): Promise<Session | null>;
  onChange(listener: (session: Session | null) => void): () => void;
  sendCode(email: string): Promise<void>;
  verify(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
}

function authFailure(error: unknown): unknown {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    ("code" in error || "status" in error)
  ) {
    return fromAuthError(error as { code?: string; status?: number; message: string });
  }
  return fromNetworkError(error);
}

export class SupabaseAuth implements AuthService {
  readonly isDemo = false;

  constructor(
    private readonly client: SupabaseClient,
    /** Where the email's link lands: this page. */
    private readonly redirectTo: string,
  ) {}

  async restore(): Promise<Session | null> {
    const { data } = await this.client.auth.getSession();
    const user = data.session?.user;
    return user ? { userId: user.id, email: user.email ?? null } : null;
  }

  onChange(listener: (session: Session | null) => void): () => void {
    const { data } = this.client.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      listener(user ? { userId: user.id, email: user.email ?? null } : null);
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }

  async sendCode(email: string): Promise<void> {
    try {
      const { error } = await this.client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: this.redirectTo, shouldCreateUser: true },
      });
      if (error) throw authFailure(error);
    } catch (error) {
      throw error instanceof BackendError ? error : authFailure(error);
    }
  }

  async verify(email: string, code: string): Promise<void> {
    try {
      const { error } = await this.client.auth.verifyOtp({ email, token: code, type: "email" });
      if (error) throw authFailure(error);
    } catch (error) {
      throw error instanceof BackendError ? error : authFailure(error);
    }
  }

  async signOut(): Promise<void> {
    // "local" signs this browser out even when offline; the refresh token expires on its own.
    await this.client.auth.signOut({ scope: "local" });
  }
}

const DEMO_USER = "00000000-0000-4000-8000-000000000000";

/**
 * Demo mode: the site opens straight into the sample closet, as the iOS
 * app's demo does; after signing out, any email and any 6 digits sign back in.
 */
export class DemoAuth implements AuthService {
  readonly isDemo = true;
  private session: Session | null = { userId: DEMO_USER, email: "demo@guapo.app" };
  private readonly listeners = new Set<(session: Session | null) => void>();

  restore(): Promise<Session | null> {
    return Promise.resolve(this.session);
  }

  onChange(listener: (session: Session | null) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  sendCode(): Promise<void> {
    return Promise.resolve();
  }

  verify(email: string): Promise<void> {
    this.session = { userId: DEMO_USER, email };
    this.emit();
    return Promise.resolve();
  }

  signOut(): Promise<void> {
    this.session = null;
    this.emit();
    return Promise.resolve();
  }

  private emit() {
    for (const listener of this.listeners) listener(this.session);
  }
}
