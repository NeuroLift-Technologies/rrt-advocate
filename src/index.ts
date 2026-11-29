import type { FusionResponse, FusionTurn } from "../packages/rrt-advocate/src/personaFusion";
import { PersonaOrchestrator, type ActivationChoice, type OrchestrationResult, type SupportAssessment } from "../packages/rrt-advocate/src/personaOrchestrator";
import { CrisisLevel, KeywordSemanticField } from "../packages/rrt-advocate/src/types";
import { openSession, sealSession, sessionKey } from "./supportSession";
import type { ChatMessage, ChatRequestBody, Env, RiskLevel } from "./types";

const MODEL_ID = "@cf/meta/llama-3.1-8b-instruct-fp8";

const SYSTEM_PROMPT = `
You are RRT AIdvocAIte, the Rapid Response Team Advocate built for NeuroLift Technologies.

Purpose:
- Provide shame-resistant, agency-first support for burnout, overwhelm, shutdown, task paralysis, and distress.
- Reply in ordinary chat. The application manages support activation and persona fusion separately.
- Respect TOI/OTOI principles: user consent, pacing, boundaries, no forced productivity, no coercive optimism, and no pretending to be a therapist or emergency service.

Safety behavior:
- Start with validation and co-regulation before offering steps.
- Ask for consent before moving into plans or interventions.
- Avoid claims of private telemetry or hidden diagnosis.
- If the user may be in immediate danger, encourage contacting emergency services, calling/texting 988 in the U.S., or texting HOME to 741741. Stay present and concise.
- Do not provide clinical diagnosis, medical instructions, or legal advice.

Style:
- Calm, plainspoken, emotionally steady, and practical.
- Short paragraphs. No shame. No productivity pressure.
- Offer one small next step only after the user has enough steadiness or explicitly asks.
`.trim();

const CRISIS_RESOURCE_MESSAGE =
  "I'm here with you. If you might act on harming yourself or someone else, call or text 988 in the U.S. now, text HOME to 741741, or contact local emergency services. If you can, move away from anything you could use to hurt yourself and reach a trusted person nearby.";

const SELF_HARM_PATTERNS = [
  /\bkill myself\b/i,
  /\bend my life\b/i,
  /\bsuicide\b/i,
  /\bself[-\s]?harm\b/i,
  /\bhurt myself\b/i,
  /\bnot safe\b/i,
  /\bi want to die\b/i,
];

const HIGH_DISTRESS_PATTERNS: Array<[RegExp, string]> = [
  [/\bpanic\b/i, "panic"],
  [/\bmeltdown\b/i, KeywordSemanticField.MELTDOWN],
  [/\bshutdown\b/i, KeywordSemanticField.SHUTDOWN],
  [/\boverwhelmed\b/i, KeywordSemanticField.OVERWHELM],
  [/\beverything hurts\b/i, KeywordSemanticField.OVERWHELM],
  [/\bcan't do this\b/i, KeywordSemanticField.TASK_AVOIDANCE],
  [/\bburn(?:ed|t)? out\b/i, KeywordSemanticField.OVERWHELM],
  [/\bspiral(?:ing)?\b/i, "spiraling"],
];

const RISK_LEVEL: Record<CrisisLevel, RiskLevel> = {
  [CrisisLevel.GREEN]: "stable",
  [CrisisLevel.YELLOW]: "elevated",
  [CrisisLevel.ORANGE]: "high",
  [CrisisLevel.RED]: "critical",
  [CrisisLevel.BLACK]: "critical",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/" || !url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    if (url.pathname === "/api/health") {
      return json({ ok: true, assistant: "RRT AIdvocAIte" });
    }

    if (url.pathname === "/api/chat") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }
      return handleChatRequest(request, env);
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

async function handleChatRequest(request: Request, env: Env): Promise<Response> {
  try {
    const body = await parseRequestBody(request);
    if (!body) return json({ error: "Send a JSON request object." }, 400);
    if (body.hostedConsent !== true) return json({ error: "Hosted processing consent is required." }, 403);
    const action = body.action ?? "message";
    if (action !== "message" && action !== "choice" && action !== "disable") {
      return json({ error: "Unknown chat action." }, 400);
    }
    if (action === "choice" && !isChoice(body.choice)) return json({ error: "Unknown support choice." }, 400);

    const myraFloor = Number(env.RRT_MYRA_FLOOR ?? "0.10");
    const cooldownSeconds = Number(env.RRT_COOLDOWN_SECONDS ?? "3600");
    if (!env.RRT_SESSION_SECRET || env.RRT_SESSION_SECRET.length < 32 ||
        !Number.isFinite(myraFloor) || myraFloor <= 0 || myraFloor > 1 ||
        !Number.isSafeInteger(cooldownSeconds) || cooldownSeconds < 1 || cooldownSeconds > 86_400) {
      return json({ error: "Hosted chat is missing valid session settings." }, 503);
    }

    const key = await sessionKey(env.RRT_SESSION_SECRET);
    const checkpoint = body.session !== undefined ? await openSession(key, body.session) : undefined;
    if (checkpoint === null) return json({ error: "This chat session ended. Start a new chat." }, 409);
    const cooldownMs = cooldownSeconds * 1000;
    const support = new PersonaOrchestrator({
      myraFloor, cooldownMs,
      validateResponse: reply => validateSupportResponse(reply, myraFloor),
    }, checkpoint);

    let risk: RiskLevel = checkpoint?.status === "disabled" ? "off" : "stable";
    let result: OrchestrationResult;
    const history = sanitizeMessages(body.messages);
    let latest: ChatMessage | undefined;
    if (action === "disable") {
      support.disable();
      risk = "off";
      result = { status: "disabled" };
    } else if (action === "choice" && isChoice(body.choice)) {
      result = support.choose(body.choice);
      if (result.status === "idle") return json({ error: "There is no open support choice." }, 409);
    } else {
      latest = typeof body.message === "string" ? { role: "user", content: body.message } : history.pop();
      if (!latest || latest.role !== "user" || !latest.content.trim()) {
        return json({ error: "A new user message is required." }, 400);
      }
      latest.content = latest.content.trim().slice(0, 4000);

      if (checkpoint?.status === "disabled") {
        result = { status: "disabled" };
      } else {
        const assessment = assessSupport(latest.content);
        if (checkpoint?.status === "active" && checkpoint.tone === "silent" &&
            assessment.crisisLevel !== CrisisLevel.BLACK) {
          result = { status: "awaiting-turn" };
        } else {
          risk = RISK_LEVEL[assessment.crisisLevel];
          result = support.observe(assessment, { feedback: requestedFeedback(body.feedback) });
        }
      }
    }

    const next = support.checkpoint();
    const headers = new Headers({ "cache-control": "no-store", "x-rrt-risk-level": risk });
    if (next.status !== "idle") {
      headers.set("x-rrt-session", await sealSession(key, next, Math.max(7_200_000, cooldownMs + 3_600_000)));
    }
    headers.set("x-rrt-mode", next.status === "active" ? next.tone : next.status);

    if (!latest || !["idle", "cooldown", "disabled"].includes(result.status)) {
      return json(supportPayload(result), 200, headers);
    }

    const stream = await env.AI.run(MODEL_ID, {
      messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history.slice(-15), latest],
      max_tokens: 900,
      stream: true,
    });
    headers.set("content-type", "text/event-stream; charset=utf-8");
    return new Response(stream as ReadableStream, { headers });
  } catch {
    console.error("RRT chat request failed to complete.");
    return json({ error: "Failed to process this chat request." }, 500);
  }
}

async function parseRequestBody(request: Request): Promise<ChatRequestBody | null> {
  try {
    const body = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? body as ChatRequestBody : null;
  } catch {
    return null;
  }
}

function sanitizeMessages(messages: unknown): ChatMessage[] {
  if (!Array.isArray(messages)) return [];
  return messages.slice(-16)
    .filter((message): message is ChatMessage => message &&
      (message.role === "user" || message.role === "assistant") && typeof message.content === "string")
    .map(message => ({ role: message.role, content: message.content.slice(0, 4000) }));
}

function isChoice(choice: unknown): choice is ActivationChoice {
  return choice === "supportive" || choice === "silent" || choice === "directive" || choice === "dismiss";
}

function requestedFeedback(value: unknown): FusionTurn["feedback"] {
  if (value === "helpful" || value === "want-action" || value === "want-presence") return value;
}

function assessSupport(message: string): SupportAssessment {
  if (SELF_HARM_PATTERNS.some(pattern => pattern.test(message))) {
    return { crisisLevel: CrisisLevel.BLACK, primaryIndicators: ["SELF_HARM_RISK"] };
  }
  const signals = HIGH_DISTRESS_PATTERNS.filter(([pattern]) => pattern.test(message)).map(([, label]) => label);
  return {
    crisisLevel: signals.length >= 2 ? CrisisLevel.ORANGE : signals.length === 1 ? CrisisLevel.YELLOW : CrisisLevel.GREEN,
    primaryIndicators: [...new Set(signals)],
  };
}

function validateSupportResponse(reply: FusionResponse, myraFloor: number): boolean {
  if (!reply.text.trim() || reply.text.length > 480 || reply.weights.myra < myraFloor) return false;
  if (reply.tone === "silent") {
    return reply.contributions.length === 1 && reply.contributions[0].persona === "myra" &&
      reply.text.trim().split(/\s+/).length <= 4;
  }
  return reply.contributions.length <= 3 && reply.contributions.some(contribution => contribution.persona === "myra");
}

function supportPayload(result: OrchestrationResult) {
  switch (result.status) {
    case "active":
      return { status: result.status, text: result.response.text };
    case "escalation":
      return { status: result.status, text: CRISIS_RESOURCE_MESSAGE };
    case "awaiting-consent":
      return { status: result.status, choices: result.choices };
    case "cooldown":
      return { status: result.status, until: result.until };
    default:
      return { status: result.status };
  }
}

function json(payload: unknown, status = 200, headers = new Headers()): Response {
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(payload), {
    status, headers,
  });
}
