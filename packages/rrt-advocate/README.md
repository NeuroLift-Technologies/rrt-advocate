> ## ⚠️ PROTOTYPE — NOT A SAFETY SYSTEM
>
> This is an **experimental** crisis-detection and support orchestration library. It is **NOT medical advice, NOT a crisis service**, and performs **no real-time monitoring**. It **can miss real crisis signals** (known detection/recall gaps) — **do not rely on it as a safety net or as the sole safety mechanism**.
>
> **If you or someone else needs help now:** in the US, call or text **988** (Suicide & Crisis Lifeline) or chat [988lifeline.org](https://988lifeline.org); in an emergency call **911**. Outside the US: [findahelpline.com](https://findahelpline.com).
>
> Provided **AS-IS, without warranty**.

# @neurolift-technologies/rrt-advocate

TypeScript port of the RRT Advocate **Crisis Detection Engine (CDE)** — a
3-layer, local-first crisis detection and assessment pipeline from the
[NeuroLift HAIEF Solidarity Framework](https://elevaitionfoundation.org).

> **Safety-critical.** This is a faithful port of the canonical Python CDE
> (`src/crisis/` in this repository). It preserves every layer weight,
> threshold, and confidence formula. The one intentional behavioral divergence
> (apostrophe fail-open in Layer 1) is documented in
> [`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md). `CrisisEngine` exposes
> detection and assessment. This source tree also includes the Phase 2
> `PersonaOrchestrator` prototype. The published `0.1.1` release contains the CDE.

## Install

```bash
npm install @neurolift-technologies/rrt-advocate
```

`vader-sentiment` is an optional dependency. If installed, Layer 2 uses it for
polarity scoring; otherwise it falls back to a deterministic built-in heuristic.

## Usage

```ts
import { CrisisEngine, CrisisLevel } from "@neurolift-technologies/rrt-advocate";

const engine = new CrisisEngine("user-123");

const assessment = await engine.assess("I can't cope, everything is too much");

assessment.crisisLevel;          // CrisisLevel.GREEN | YELLOW | ORANGE | RED | BLACK
assessment.userSafetyScore;      // 1.0 (safe) → 0.05 (immediate danger)
assessment.confidenceScore;      // aggregate crisis confidence, 0.0–1.0
assessment.recommendedInterventions;
assessment.primaryIndicators;

if (assessment.crisisLevel !== CrisisLevel.GREEN) {
  // route to appropriate support
}
```

### The pipeline

| Layer | Module | Weight | Signal |
|---|---|---|---|
| 1 | `KeywordLayer` | 0.45 | Semantic-field keyword matching (self-harm forces 1.0) |
| 2 | `SentimentLayer` | 0.35 | Polarity & declining-trend detection over a sliding window |
| 3 | `BehavioralLayer` | 0.20 | Latency, message complexity, and looping (Jaccard) |

`CrisisDetector` aggregates the three layers into `CrisisIndicators`;
`CrisisAssessor` maps those to a `CrisisAssessment` using
`config/crisis_thresholds.yaml`. `CrisisEngine` wires the two together.

Lower-level building blocks are exported too:

```ts
import {
  CrisisDetector,
  CrisisAssessor,
  KeywordLayer,
  SentimentLayer,
  BehavioralLayer,
} from "@neurolift-technologies/rrt-advocate";
```

### Persona orchestration in this source tree

Create one `PersonaOrchestrator` per conversation and pass it the `CrisisAssessment` produced by `CrisisEngine`. The application supplies the normalized Myra floor, cooldown duration in milliseconds, and a synchronous final-response validator. TOI preferences can favor or exclude personas. An enabled configuration with a Myra exclusion is rejected. The application owns consent for detection, including whether to call `CrisisEngine` after opt-out.

```ts
import { CrisisEngine, PersonaOrchestrator, type OrchestrationOptions } from './dist/index.js';

function createSupportSession(sessionId: string, options: OrchestrationOptions) {
  const engine = new CrisisEngine(sessionId);
  const orchestrator = new PersonaOrchestrator(options);
  return {
    async observe(message: string) {
      return orchestrator.observe(await engine.assess(message));
    },
    orchestrator,
  };
}
```

Render the offered choices when `observe()` returns `awaiting-consent`. Call `choose()` with the user's explicit selection (`supportive`, `silent`, `directive`, or `dismiss`). Subsequent `observe()` calls can include structured user state and feedback. Use `response.text` only for `active` results. A `response-rejected` result contains no candidate text.

The prototype uses the CDE's existing elevated, high, and critical classifications to offer consent. An emergency classification returns `escalation` for the host's emergency policy and preserves any ongoing cooldown. Dismissal clears the active blend and suppresses ordinary prompts for the configured interval. Silent Mode returns a brief Myra-only response.

The Worker passes the severity and indicator fields required by `SupportAssessment`. The full `CrisisAssessment` is also accepted. Hosts can resume a conversation from `checkpoint()` using the constructor's second argument. Checkpoints include consent state and prior weights, and must be authenticated before restoration across a trust boundary.

### Persona coaching for ASFDK model steps

`createPersonaModelCoach(options)` uses the same orchestration options and consent choices as `PersonaOrchestrator`. Give a dedicated coach to ASFDK's Phase 4 `createRrtModelSession` for each conversation. ASFDK passes the severity and semantic indicator names from `nlt-sdl`. Active supportive and directive sessions supply weighted strategy cues for the host model. Silent Mode produces validated presence copy. ASFDK separately requires the host to approve a proposed plan, tool call, or reply before using it.

The coach is available in the Phase 4 source. The published assessment library predates this export.

Pass an optional `FusionTurn` as the second argument to `coach.observe` to supply user-authorized structured state or feedback. The first active blend establishes validation before Sol contributes. Myra contributes to every active blend and leads on shutdown.

## Privacy

The bundled pipeline runs in the calling process. The behavioral layer stores message timing, length, and HMAC-hashed word tokens. The orchestration session keeps the active trigger, tone, and last accepted blend in memory. Applications are responsible for disclosing any hosted processing and honoring consent and sharing choices.

## Development

```bash
npm install
npm run build   # tsc → dist/
npm test        # vitest
```

## License

Apache-2.0 © NeuroLift Technologies, LLC
