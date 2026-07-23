import type { CredentialStore } from "./credentialStore.js";

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
}

interface DeviceAuthorizationResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

export interface PairingPrompt {
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
}

export class SeenzusTokenManager {
  private access: { token: string; expiresAt: number } | null = null;
  private inFlight: Promise<string> | null = null;

  constructor(private readonly deps: {
    baseUrl: string;
    clientId: string;
    scopes: string[];
    store: CredentialStore;
    onPairing(prompt: PairingPrompt): void | Promise<void>;
    fetch?: typeof fetch;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  }) {}

  async accessToken(): Promise<string> {
    const now = this.deps.now?.() ?? Date.now();
    if (this.access && this.access.expiresAt - now > 30_000) return this.access.token;
    if (!this.inFlight) this.inFlight = this.obtain().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  invalidateAccessToken(): void {
    this.access = null;
  }

  private async obtain(): Promise<string> {
    const stored = await this.deps.store.load();
    if (stored?.revokedAt) {
      throw new Error("Seenzus authorization was revoked; clear credentials and pair again");
    }
    if (stored?.refreshToken) {
      try {
        return await this.refresh(stored.refreshToken);
      } catch (error) {
        if ((error as Error & { oauthError?: string }).oauthError !== "invalid_grant") throw error;
        await this.deps.store.save({
          scopes: stored.scopes,
          revokedAt: new Date(this.deps.now?.() ?? Date.now()).toISOString(),
        });
        throw new Error("Seenzus authorization was revoked; clear credentials and pair again");
      }
    }
    return this.pair();
  }

  private async refresh(refreshToken: string): Promise<string> {
    const response = await this.form("/api/auth/oauth2/token", {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: this.deps.clientId,
    });
    if (!response.ok) throw await oauthError(response);
    return this.accept(await response.json() as TokenResponse);
  }

  private async pair(): Promise<string> {
    const authorization = await this.form("/api/auth/oauth2/device_authorization", {
      client_id: this.deps.clientId,
      scope: this.deps.scopes.join(" "),
    });
    if (!authorization.ok) throw await oauthError(authorization);
    const codes = await authorization.json() as DeviceAuthorizationResponse;
    await this.deps.onPairing({
      userCode: codes.user_code,
      verificationUri: codes.verification_uri,
      verificationUriComplete: codes.verification_uri_complete,
      expiresIn: codes.expires_in,
    });
    const deadline = (this.deps.now?.() ?? Date.now()) + codes.expires_in * 1_000;
    let interval = codes.interval * 1_000;
    while ((this.deps.now?.() ?? Date.now()) < deadline) {
      await (this.deps.sleep ?? sleep)(interval);
      const response = await this.form("/api/auth/oauth2/token", {
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: codes.device_code,
        client_id: this.deps.clientId,
      });
      if (response.ok) return this.accept(await response.json() as TokenResponse);
      const error = await oauthError(response);
      if (error.oauthError === "authorization_pending") continue;
      if (error.oauthError === "slow_down") {
        interval += 5_000;
        continue;
      }
      throw error;
    }
    throw new Error("Seenzus pairing expired");
  }

  private async accept(tokens: TokenResponse): Promise<string> {
    await this.deps.store.save({
      refreshToken: tokens.refresh_token,
      scopes: tokens.scope.split(/\s+/).filter(Boolean),
    });
    this.access = {
      token: tokens.access_token,
      expiresAt: (this.deps.now?.() ?? Date.now()) + tokens.expires_in * 1_000,
    };
    return tokens.access_token;
  }

  private form(path: string, values: Record<string, string>): Promise<Response> {
    return (this.deps.fetch ?? fetch)(new URL(path, this.deps.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(values),
    });
  }
}

async function oauthError(response: Response): Promise<Error & { oauthError?: string }> {
  const body = await response.json().catch(() => ({})) as { error?: string };
  const error = new Error(`Seenzus OAuth request failed (${response.status})`) as Error & { oauthError?: string };
  error.oauthError = body.error;
  return error;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
