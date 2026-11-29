import { KeywordSemanticField, type CrisisAssessment } from './types.js';

const PERSONAS = ['ash', 'sol', 'echo', 'kai', 'myra'] as const;
export type Persona = typeof PERSONAS[number];
export type PersonaWeights = Readonly<Record<Persona, number>>;
export type SupportTone = 'supportive' | 'silent' | 'directive';
export type DistressSignal = 'overwhelm' | 'task-stuck' | 'self-blame' | 'looping' | 'shutdown';
export type ActivationTrigger = DistressSignal | 'general';

export interface PersonaPreferences {
  readonly preferredPersonas?: readonly Persona[];
  readonly excludedPersonas?: readonly Persona[];
}

export interface FusionTurn {
  /** Structured user state supplied by the caller or signaled by the user's choice. */
  readonly state?: DistressSignal;
  readonly feedback?: 'helpful' | 'want-action' | 'want-presence';
}

const DIALOGUE = {
  ash: {
    intent: 'validate-exhaustion',
    lead: 'It makes sense to feel worn out when so much is asking for your attention.',
    follow: 'Taking a moment to rest is allowed.',
  },
  sol: {
    intent: 'offer-a-small-step',
    lead: 'If you want a next step, we can start with one that feels manageable.',
    follow: 'One small step is enough if you decide to act.',
  },
  echo: {
    intent: 'soften-self-blame',
    lead: 'When things are hard, self-blame can make them feel heavier.',
    follow: 'Having a hard time says nothing about your worth.',
  },
  kai: {
    intent: 'offer-a-way-out-of-the-loop',
    lead: 'Would you like a brief pause before deciding where to put your attention?',
    follow: 'A pause or a change of focus is an option.',
  },
  myra: {
    intent: 'offer-steady-presence',
    lead: 'I’m here with you.',
    follow: 'There’s no pressure to reply.',
  },
} as const;

export type StrategicIntent = typeof DIALOGUE[Persona]['intent'];

export interface PersonaContribution {
  readonly persona: Persona;
  readonly intent: StrategicIntent;
  readonly weight: number;
}

export interface FusionResponse {
  readonly text: string;
  readonly tone: SupportTone;
  readonly weights: PersonaWeights;
  readonly contributions: readonly PersonaContribution[];
}

export type BlendState = Pick<FusionResponse, 'weights' | 'contributions'>;

// The historical distress-choice vectors are the starting point for this port.
const BASELINES: Record<ActivationTrigger, PersonaWeights> = {
  general: { ash: 0.25, sol: 0.15, echo: 0.25, kai: 0.10, myra: 0.25 },
  overwhelm: { ash: 0.45, sol: 0.05, echo: 0.10, kai: 0, myra: 0.40 },
  'task-stuck': { ash: 0.20, sol: 0.65, echo: 0.05, kai: 0, myra: 0.10 },
  'self-blame': { ash: 0.25, sol: 0.05, echo: 0.55, kai: 0, myra: 0.15 },
  looping: { ash: 0.05, sol: 0.20, echo: 0.10, kai: 0.65, myra: 0 },
  shutdown: { ash: 0.15, sol: 0, echo: 0.05, kai: 0, myra: 0.80 },
};

// The detector's negative-self-talk trigger has a different emphasis from
// the user's later selection of self-blame as their current state.
const SELF_BLAME_TRIGGER: PersonaWeights = { ash: 0.15, sol: 0.05, echo: 0.40, kai: 0.30, myra: 0.10 };

const TONE_BIAS: Record<Exclude<SupportTone, 'silent'>, Partial<PersonaWeights>> = {
  supportive: { ash: 0.25, echo: 0.35 },
  directive: { sol: 0.25, kai: 0.25 },
};

const SIGNALS = new Map<string, DistressSignal>([
  [KeywordSemanticField.SHUTDOWN, 'shutdown'],
  [KeywordSemanticField.MELTDOWN, 'overwhelm'],
  [KeywordSemanticField.OVERWHELM, 'overwhelm'],
  [KeywordSemanticField.NEGATIVE_SELF_TALK, 'self-blame'],
  [KeywordSemanticField.TASK_AVOIDANCE, 'task-stuck'],
  [KeywordSemanticField.HYPERFOCUS_LOOP, 'looping'],
  ['behavioral_looping', 'looping'],
  ['behavioral_shutdown_signal', 'shutdown'],
]);

export function assessmentSignal(assessment: Pick<CrisisAssessment, 'primaryIndicators'>): DistressSignal | undefined {
  let primary: DistressSignal | undefined;
  for (const indicator of assessment.primaryIndicators) {
    const signal = SIGNALS.get(indicator);
    if (signal === 'shutdown') return signal;
    primary ??= signal;
  }
  return primary;
}

function rank(weights: PersonaWeights): Persona[] {
  return PERSONAS.filter(persona => weights[persona] > 0)
    .sort((left, right) => weights[right] - weights[left]);
}

function selectContributors(weights: PersonaWeights): Persona[] {
  const ranked = rank(weights);
  const selected = ranked.slice(0, 3);
  return selected.includes('myra') ? selected : [...ranked.slice(0, 2), 'myra'];
}

function normalizeWithFloor(scores: PersonaWeights, floor: number): PersonaWeights {
  const others = scores.ash + scores.sol + scores.echo + scores.kai;
  if (others === 0) return { ash: 0, sol: 0, echo: 0, kai: 0, myra: 1 };
  const myra = Math.max(floor, scores.myra / (others + scores.myra));
  const factor = (1 - myra) / others;
  return {
    ash: scores.ash * factor,
    sol: scores.sol * factor,
    echo: scores.echo * factor,
    kai: scores.kai * factor,
    myra,
  };
}

function feedbackBias(feedback: FusionTurn['feedback'], previous?: BlendState): Partial<PersonaWeights> {
  if (feedback === 'want-action') return { sol: 0.75, kai: 0.12 };
  if (feedback === 'want-presence') return { ash: 0.50, myra: 0.50 };
  if (feedback === 'helpful' && previous) {
    const bias: Partial<Record<Persona, number>> = {};
    for (const { persona, weight } of previous.contributions) bias[persona] = weight * 0.5;
    return bias;
  }
  return {};
}

export function buildFusionResponse(
  trigger: ActivationTrigger,
  tone: SupportTone,
  turn: FusionTurn,
  preferences: PersonaPreferences,
  myraFloor: number,
  previous?: BlendState,
): FusionResponse {
  if (tone === 'silent') {
    return createResponse(tone, { ash: 0, sol: 0, echo: 0, kai: 0, myra: 1 });
  }

  const shutdown = turn.state === 'shutdown' || (trigger === 'shutdown' && turn.state === undefined);
  const effectiveTrigger = shutdown ? 'shutdown' : trigger;
  const baseline = effectiveTrigger === 'self-blame' ? SELF_BLAME_TRIGGER : BASELINES[effectiveTrigger];
  const scores = { ...baseline };
  const state = turn.state && BASELINES[turn.state];
  const bias = shutdown ? {} : feedbackBias(turn.feedback, previous);
  for (const persona of PERSONAS) {
    if (preferences.excludedPersonas?.includes(persona)) {
      scores[persona] = 0;
      continue;
    }
    scores[persona] += (TONE_BIAS[tone][persona] ?? 0) + (state?.[persona] ?? 0) * 0.8 + (bias[persona] ?? 0);
    if (preferences.preferredPersonas?.includes(persona)) scores[persona] *= 1.25;
  }

  if (shutdown || !previous) scores.sol = 0;
  if (!previous && !preferences.excludedPersonas?.includes('ash')) {
    // Establish validation before task scaffolding. In shutdown, Myra leads with Ash alongside.
    const leadingScore = Math.max(scores.echo, scores.kai, shutdown ? 0 : scores.myra);
    scores.ash = Math.max(scores.ash, leadingScore);
  }
  let weights = normalizeWithFloor(scores, myraFloor);
  if (previous && !shutdown) {
    const engaged = rank(weights).slice(0, 3);
    for (const persona of PERSONAS) {
      if (preferences.excludedPersonas?.includes(persona)) continue;
      scores[persona] = (persona === 'myra' || engaged.includes(persona))
        ? weights[persona] + previous.weights[persona] * 0.35
        : previous.weights[persona] * 0.5;
    }
    weights = normalizeWithFloor(scores, myraFloor);
  }
  return createResponse(tone, weights);
}

function createResponse(tone: SupportTone, weights: PersonaWeights): FusionResponse {
  const selected = selectContributors(weights);
  const text = selected.map((persona, index) => {
    const fragment = DIALOGUE[persona];
    return index === 0 ? fragment.lead : fragment.follow;
  }).join(' ');
  const contributions = selected.map(persona => Object.freeze({
    persona,
    intent: DIALOGUE[persona].intent,
    weight: weights[persona],
  }));
  return Object.freeze({
    tone,
    text,
    weights: Object.freeze(weights),
    contributions: Object.freeze(contributions),
  });
}
