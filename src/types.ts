export interface Env {
  AI: Ai;
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  RRT_SESSION_SECRET?: string;
  RRT_MYRA_FLOOR?: string;
  RRT_COOLDOWN_SECONDS?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequestBody {
  hostedConsent?: unknown;
  action?: unknown;
  choice?: unknown;
  feedback?: unknown;
  session?: unknown;
  message?: unknown;
  messages?: unknown;
}

export type RiskLevel = "stable" | "elevated" | "high" | "critical" | "off";
