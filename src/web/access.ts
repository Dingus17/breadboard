// Who is asking? Cloudflare Access logs people in and adds a signed token to
// every request. Anyone could send a header with an email address in it, so the
// email is only believed once the token's signature checks out.

import { type JsonWebKey, type KeyObject, createPublicKey, verify } from "node:crypto";

export interface AccessSettings {
  /** The team's address, such as "example.cloudflareaccess.com". */
  team: string;
  /** The audience tag of the Access application that guards this site. */
  audience: string;
  fetchKeys?: () => Promise<(JsonWebKey & { kid: string })[]>;
  now?: () => number;
}

type Claims = { iss?: unknown; aud?: unknown; exp?: unknown; nbf?: unknown; email?: unknown };

const decode = (part: string): unknown => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** A function that turns a token into an email address, or null if it is no good. */
export function accessChecker({ team, audience, fetchKeys, now = Date.now }: AccessSettings) {
  const issuer = `https://${team}`;
  let keys = new Map<string, KeyObject>();
  let fetchedAt = -Infinity;

  const load = fetchKeys ?? (async () => {
    const response = await fetch(`${issuer}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Cloudflare's keys answered ${response.status}`);
    return ((await response.json()) as { keys: (JsonWebKey & { kid: string })[] }).keys;
  });

  async function keyFor(kid: string): Promise<KeyObject | undefined> {
    // Cloudflare changes its keys now and then, so look again for one we don't
    // know, but at most once a minute or made-up tokens would keep us fetching.
    if (!keys.has(kid) && now() - fetchedAt > 60_000) {
      keys = new Map((await load()).map((jwk) => [jwk.kid, createPublicKey({ key: jwk, format: "jwk" })]));
      fetchedAt = now();
    }
    return keys.get(kid);
  }

  return async (token: string | undefined): Promise<string | null> => {
    const parts = token?.split(".") ?? [];
    if (parts.length !== 3) return null;
    const [head, body, signature] = parts as [string, string, string];
    let header: { alg?: unknown; kid?: unknown };
    let claims: Claims;
    try {
      header = decode(head) as typeof header;
      claims = decode(body) as Claims;
    } catch {
      return null;
    }
    // The token doesn't get to choose how it is checked.
    if (header?.alg !== "RS256" || typeof header.kid !== "string") return null;
    const key = await keyFor(header.kid);
    if (!key || !verify("RSA-SHA256", Buffer.from(`${head}.${body}`), key, Buffer.from(signature, "base64url"))) return null;

    const seconds = now() / 1000;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== issuer || !audiences.includes(audience)) return null;
    if (typeof claims.exp !== "number" || claims.exp <= seconds) return null;
    if (typeof claims.nbf === "number" && claims.nbf > seconds + 60) return null;
    return typeof claims.email === "string" && claims.email.includes("@") ? claims.email : null;
  };
}
