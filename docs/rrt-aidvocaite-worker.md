# RRT AIdvocAIte Worker Assistant

This repo includes a deployable RRT AIdvocAIte chat assistant adapted from `nlt-chat-1`.

The Worker adds:
- `/api/chat` streams ordinary chat through Cloudflare Workers AI and serves consent-gated support replies from the TypeScript Persona Orchestrator.
- A hosted keyword pre-check supplies activation signals to the orchestrator.
- The browser offers supportive, Silent Mode, directive, and dismissal choices after a separate hosted-processing disclosure.

## Source map

| Path | Role |
|---|---|
| `package.json` | Root Worker scripts and direct dev dependency on `wrangler` 4.59.1. |
| `wrangler.jsonc` | Worker configuration: `src/index.ts`, `public/` assets, Workers AI binding `AI`, observability, and source maps. |
| `src/index.ts` | Worker routes, hosted keyword check, orchestration, and ordinary-chat streaming. |
| `src/supportSession.ts` | Authenticated encryption and expiry for browser-carried orchestration checkpoints. |
| `src/types.ts` | Worker bindings and request types. |
| `public/index.html`, `public/chat.js` | Hosted consent, chat, support choices, and Silent Mode. |

The package under `packages/rrt-advocate/` contains the TypeScript Crisis Detection Engine and the Persona Orchestrator. The Worker bundles the orchestrator source. Run library build and test commands from `packages/rrt-advocate/`, and run Worker commands from the repository root.

## Runtime shape

The Worker serves two surfaces from the same deployment:

- `/` and non-`/api/` paths are delegated to the static asset binding and serve
  the browser chat UI from `public/`.
- `/api/*` paths are handled in `src/index.ts`; unknown API routes return
  `404`.

The browser waits for explicit hosted-processing consent before sending chat. It keeps the transcript and the latest encrypted session token in memory for the tab. Support turns use JSON replies, while ordinary chat uses SSE. In the supplied UI, only successfully completed ordinary turns become recent model context. Triggering and support turns stay out of that context.

The Worker checkpoint contains the mode, trigger, prior blend weights, and the cooldown deadline as applicable. It contains no conversation or reply text. Requests carry the latest encrypted token, and the Worker creates no transcript or session database. The browser serializes requests. Since the demo has a stateless checkpoint, possession of an older valid token permits replay until expiry. Ending the chat clears the tab and stops future requests from it. Data already sent to hosted services follows those services' handling policies.

## Local Worker workflow

Run these commands from the repository root:

```bash
npm install --no-package-lock
npm run dev
npm run check
```

Useful scripts:

| Command | What it does |
|---|---|
| `npm run dev` / `npm start` | Starts `wrangler dev` for local Worker/UI testing. |
| `npm run check` | Runs `tsc --noEmit` and `wrangler deploy --dry-run` without publishing. |
| `npm test` | Bundles the Worker for request tests with a stub Workers AI binding. |
| `npm run cf-typegen` | Runs `wrangler types`; use after changing `wrangler.jsonc` bindings. |
| `npm run deploy` | Runs `wrangler deploy`; production deployment requires explicit human approval under OTOI. |

`wrangler.jsonc` binds static assets as `ASSETS` and Workers AI as `AI`. Set `RRT_SESSION_SECRET` to a high-entropy secret of at least 32 characters in your local Worker environment, such as an untracked `.dev.vars` file. `RRT_MYRA_FLOOR` and `RRT_COOLDOWN_SECONDS` are optional preview settings. They default to `0.10` and `3600`, respectively, following the original design examples. Production values require owner review.

Workers AI calls from ordinary chat require an authenticated Cloudflare environment with Workers AI enabled. The model-free support flow can be exercised locally with the session secret.

This repository currently tracks `packages/rrt-advocate/package-lock.json` for the CDE package, but does not track a root `package-lock.json` for the Worker tooling. If `npm install` creates a root lockfile during local verification, either intentionally commit it as a separate dependency-management change or remove it before opening a documentation-only PR. In ephemeral environments where you only need to run the root scripts, `npm install --no-package-lock` avoids lockfile churn.

### Local smoke tests

After `npm run dev` starts Wrangler, verify the non-model route first:

```bash
curl http://localhost:8787/api/health
```

Expected response:

```json
{ "ok": true, "assistant": "RRT AIdvocAIte" }
```

If `npm run dev` opens a Wrangler OAuth flow in an unauthenticated environment,
you can still exercise the non-model health route with local mode:

```bash
npx wrangler dev --local --ip 127.0.0.1
```

Verify the model-free support flow with a sample prompt:

```bash
curl -i http://localhost:8787/api/chat \
  -H "content-type: application/json" \
  --data '{"hostedConsent":true,"message":"I am overwhelmed and having a meltdown"}'
```

Expect JSON with `status: "awaiting-consent"`, `x-rrt-risk-level: high`, and an `x-rrt-session` header. For ordinary model output, test with a neutral greeting in an authenticated development environment.

## API contract

### `GET /api/health`

Returns a JSON health response:

```json
{ "ok": true, "assistant": "RRT AIdvocAIte" }
```

### `POST /api/chat`

Message requests include the newest message and optional previous ordinary-chat turns:

```json
{
  "hostedConsent": true,
  "message": "I am overwhelmed.",
  "messages": []
}
```

Echo the most recent `x-rrt-session` response header in the next request's `session` field. An absent header clears the client token. Selection requests send `{"hostedConsent":true,"action":"choice","choice":"silent","session":"<token>"}`. Supported choices are `supportive`, `silent`, `directive`, and `dismiss`. `action: "disable"` turns off detection and support for the session. Active message requests can provide structured `feedback` (`helpful`, `want-action`, or `want-presence`). The message-array form with a final user turn is also accepted with hosted consent.

The Worker sends up to 15 preceding user or assistant turns plus the new message to Workers AI for ordinary chat, with each message capped at 4,000 characters. The Worker supplies the system prompt. Support and resource replies use JSON. `x-rrt-mode` identifies the session mode, and JSON consent replies include the allowed choices. `403` indicates missing hosted consent, `409` indicates stale state or a missing support offer, and `503` indicates invalid Worker session settings.

The keyword classifications below are routing hints for the demo:

| Level | Source condition |
|---|---|
| `stable` | No configured distress patterns matched. |
| `elevated` | One high-distress pattern matched. |
| `high` | Two or more high-distress patterns matched. |
| `critical` | Any self-harm pattern matched. |
| `off` | The user turned support prompts off. |

For a critical classification, the Worker returns the existing crisis-resource copy directly and skips Workers AI for that turn. The keyword check can miss distress or react to a topical mention. The Worker supplies information for contacting human help.

## Troubleshooting

| Symptom | Likely cause | Check |
|---|---|---|
| `npm run check` creates a root `package-lock.json` | `npm install` was run without `--no-package-lock` | Remove the lockfile for docs-only work unless the dependency change is intentional. |
| `npm run dev` opens a browser-based OAuth prompt | Wrangler needs Cloudflare authentication before remote Workers AI dev can start | Use local mode for the model-free flow. Ordinary chat requires an authenticated Workers AI binding. |
| `/api/chat` returns `503` | Session settings are missing or invalid | Check the Worker environment for a valid secret, floor, and cooldown. |
| Browser UI shows a connection error | `/api/chat` returned a non-2xx response or the SSE stream closed before content arrived | Test `/api/health`, then call `/api/chat` with `curl -i` to inspect status and headers. |
| `x-rrt-risk-level` is missing | The request did not reach a successful chat path | Check the response status and JSON error. |
| Static UI routes fail while API routes work | Asset binding or `public/` path is misconfigured | Confirm `wrangler.jsonc` still binds `ASSETS` to `./public`. |

## Safety and architecture constraints

The hosted Worker uses a keyword pre-check to feed the TypeScript fusion mechanism. The Worker validates the final template response for length, the configured Myra minimum, and Silent Mode constraints. Ordinary model chat is a separate surface. See the [Persona System Specification](PERSONA_SYSTEM.md) for the broader design and deployment-specific privacy requirements.

When a client sends a message during Silent Mode with hosted consent and detection enabled, explicit immediate-danger signals reach the critical response before ordinary replies are suppressed. An opted-out session skips the pre-check.

The Worker pre-check is a lightweight route-level signal for response framing. Do not treat it as a replacement for `config/crisis_thresholds.yaml`, the Python CDE, or the package-local CDE library. Changes to crisis detection thresholds, persona blending, or safety-critical intervention behavior require escalation under the repository governance rules.
