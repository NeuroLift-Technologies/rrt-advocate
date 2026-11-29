import type { OrchestrationCheckpoint } from "../packages/rrt-advocate/src/personaOrchestrator";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const scope = encoder.encode("rrt-worker-orchestration-v1");
const nonceLength = 12;

export async function sessionKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function sealSession(
  key: CryptoKey,
  checkpoint: OrchestrationCheckpoint,
  lifetimeMs: number,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(nonceLength));
  const payload = encoder.encode(JSON.stringify({ checkpoint, expires: Date.now() + lifetimeMs }));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: scope }, key, payload);
  const packed = new Uint8Array(nonceLength + encrypted.byteLength);
  packed.set(iv);
  packed.set(new Uint8Array(encrypted), nonceLength);
  return btoa(String.fromCharCode(...packed)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function openSession(key: CryptoKey, token: unknown): Promise<OrchestrationCheckpoint | null> {
  if (typeof token !== "string" || token.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const bytes = Uint8Array.from(atob(token.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const iv = bytes.slice(0, nonceLength);
    const payload = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: scope }, key, bytes.slice(nonceLength),
    );
    const { checkpoint, expires } = JSON.parse(decoder.decode(payload));
    return Number.isSafeInteger(expires) && expires > Date.now() ? checkpoint : null;
  } catch {
    return null;
  }
}
