import type { Persona, StrategicIntent, SupportTone } from './personaFusion.js';
import { KeywordSemanticField } from './types.js';
import {
  PersonaOrchestrator,
  type ActivationChoice,
  type OrchestrationOptions,
  type OrchestrationResult,
  type SupportAssessment,
} from './personaOrchestrator.js';

const DIRECTIONS: Record<StrategicIntent, string> = {
  'validate-exhaustion': 'Acknowledge exhaustion. Ease pressure to keep working or prove worth through productivity.',
  'offer-a-small-step': 'If the user wants action, offer one manageable next step and make it optional.',
  'soften-self-blame': 'Reflect the feeling and avoid repeating or endorsing self-condemning labels.',
  'offer-a-way-out-of-the-loop': 'Offer a brief pause, rest, or a gentle change of focus. Keep the choice with the user.',
  'offer-steady-presence': 'Keep the plan calm and low-demand. Preserve the user’s choice and permission to stop.',
};

export interface PersonaModelGuidance {
  readonly tone: Exclude<SupportTone, 'silent'>;
  readonly cues: readonly {
    readonly persona: Persona;
    readonly intent: StrategicIntent;
    readonly weight: number;
    readonly direction: string;
  }[];
}

export type PersonaModelDecision =
  | Exclude<OrchestrationResult, { status: 'active' }>
  | { status: 'coaching'; guidance: PersonaModelGuidance }
  | { status: 'silent'; presence: string };

function modelDecision(result: OrchestrationResult): PersonaModelDecision {
  if (result.status !== 'active') return result;
  const { tone, text, contributions } = result.response;
  if (tone === 'silent') return { status: 'silent', presence: text };
  return {
    status: 'coaching',
    guidance: {
      tone,
      cues: contributions.map(contribution => ({
        ...contribution,
        direction: DIRECTIONS[contribution.intent],
      })),
    },
  };
}

/** Creates one consent and fusion session for a host's model-call boundary. */
export function createPersonaModelCoach(options: OrchestrationOptions) {
  const session = new PersonaOrchestrator(options);
  return {
    observe(assessment: SupportAssessment) {
      // SDL lists all matched fields. Shutdown takes precedence over task scaffolding.
      const prioritized = assessment.primaryIndicators.includes(KeywordSemanticField.SHUTDOWN)
        ? { ...assessment, primaryIndicators: [KeywordSemanticField.SHUTDOWN] }
        : assessment;
      return modelDecision(session.observe(prioritized));
    },
    choose: (choice: ActivationChoice) => modelDecision(session.choose(choice)),
    disable: () => session.disable(),
    suspend: () => session.suspend(),
  };
}
