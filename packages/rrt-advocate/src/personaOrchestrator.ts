import {
  assessmentSignal,
  buildFusionResponse,
  type ActivationTrigger,
  type BlendState,
  type FusionResponse,
  type FusionTurn,
  type PersonaPreferences,
  type SupportTone,
} from './personaFusion.js';
import { CrisisLevel, type CrisisAssessment } from './types.js';

export type ActivationChoice = SupportTone | 'dismiss';
export type SupportAssessment = Pick<CrisisAssessment, 'crisisLevel' | 'primaryIndicators'>;

const CHOICES: readonly ActivationChoice[] = Object.freeze(['supportive', 'silent', 'directive', 'dismiss']);
const ACTIVATING_LEVELS = [CrisisLevel.YELLOW, CrisisLevel.ORANGE, CrisisLevel.RED];

export interface OrchestrationOptions {
  /** Minimum normalized weight reserved for Myra during active support, in (0, 1]. */
  readonly myraFloor: number;
  /** How long to suppress a new consent prompt after dismissal. */
  readonly cooldownMs: number;
  /** Synchronous, side-effect-free policy check applied to the final response. */
  readonly validateResponse: (response: FusionResponse) => boolean;
  readonly preferences?: PersonaPreferences;
  readonly enabled?: boolean;
  /** Clock in milliseconds since the Unix epoch. Defaults to Date.now. */
  readonly now?: () => number;
}

export type OrchestrationResult =
  | { status: 'idle' }
  | { status: 'disabled' }
  | { status: 'awaiting-consent'; trigger: ActivationTrigger; choices: readonly ActivationChoice[] }
  | { status: 'awaiting-turn' }
  | { status: 'cooldown'; until: number }
  | { status: 'escalation'; level: CrisisLevel.BLACK }
  | { status: 'response-rejected' }
  | { status: 'active'; response: FusionResponse };

type ActiveSession = {
  status: 'active';
  trigger: ActivationTrigger;
  tone: SupportTone;
  previous?: BlendState;
};

export type OrchestrationCheckpoint =
  | { status: 'idle' }
  | { status: 'disabled' }
  | { status: 'awaiting-consent'; trigger: ActivationTrigger }
  | { status: 'cooldown'; until: number }
  | ActiveSession;

/** Keep one orchestrator per conversation and call it once for each ordered turn. */
export class PersonaOrchestrator {
  private session: OrchestrationCheckpoint;
  private readonly preferences: PersonaPreferences;
  private readonly myraFloor: number;
  private readonly cooldownMs: number;
  private readonly validateResponse: OrchestrationOptions['validateResponse'];
  private readonly now: () => number;

  /** A checkpoint must come from a trusted, authenticated session store. */
  constructor(options: OrchestrationOptions, checkpoint?: OrchestrationCheckpoint) {
    if (!Number.isFinite(options.myraFloor) || options.myraFloor <= 0 || options.myraFloor > 1) {
      throw new RangeError('The Myra floor must be greater than 0 and at most 1.');
    }
    if (!Number.isSafeInteger(options.cooldownMs) || options.cooldownMs <= 0) {
      throw new RangeError('The cooldown must be a positive duration in milliseconds.');
    }
    if (typeof options.validateResponse !== 'function') {
      throw new TypeError('An output validator is required.');
    }
    this.preferences = {
      preferredPersonas: [...(options.preferences?.preferredPersonas ?? [])],
      excludedPersonas: [...(options.preferences?.excludedPersonas ?? [])],
    };
    if (options.enabled !== false && this.preferences.excludedPersonas?.includes('myra')) {
      throw new RangeError('Excluding Myra conflicts with the safety floor. Disable support to opt out.');
    }
    this.session = options.enabled === false
      ? { status: 'disabled' }
      : checkpoint ? structuredClone(checkpoint) : { status: 'idle' };
    this.myraFloor = options.myraFloor;
    this.cooldownMs = options.cooldownMs;
    this.validateResponse = options.validateResponse;
    this.now = options.now ?? Date.now;
  }

  /** Consume a CDE assessment. Emergency classifications are exposed to the host. */
  observe(assessment: SupportAssessment, turn: FusionTurn = {}): OrchestrationResult {
    const current = this.currentSession();
    if (current.status === 'disabled') return { status: 'disabled' };

    if (assessment.crisisLevel === CrisisLevel.BLACK) {
      if (current.status !== 'cooldown') this.session = { status: 'idle' };
      return { status: 'escalation', level: CrisisLevel.BLACK };
    }
    if (current.status === 'cooldown') return { ...current };
    const signal = assessmentSignal(assessment);
    const state = signal === 'shutdown' ? signal : turn.state ?? signal;
    if (current.status === 'awaiting-consent') {
      const pending = state === 'shutdown' ? { ...current, trigger: state } : current;
      this.session = pending;
      return { ...pending, choices: CHOICES };
    }

    if (current.status === 'active') {
      return this.respond(current, { state, feedback: turn.feedback });
    }
    if (!ACTIVATING_LEVELS.includes(assessment.crisisLevel)) return { status: 'idle' };

    const pending = { status: 'awaiting-consent', trigger: state ?? 'general' } as const;
    this.session = pending;
    return { ...pending, choices: CHOICES };
  }

  /** Apply a user action. Dismissal can also end an active support session. */
  choose(choice: ActivationChoice): OrchestrationResult {
    if (!CHOICES.includes(choice)) throw new RangeError('Unknown activation choice.');
    const current = this.currentSession();
    if (current.status === 'idle' || current.status === 'disabled' || current.status === 'cooldown') {
      return { ...current };
    }
    if (choice === 'dismiss') {
      const until = this.now() + this.cooldownMs;
      if (!Number.isSafeInteger(until)) throw new RangeError('The cooldown deadline is invalid.');
      const cooldown = { status: 'cooldown', until } as const;
      this.session = cooldown;
      return { ...cooldown };
    }
    if (current.status === 'active') return { status: 'awaiting-turn' };

    const active: ActiveSession = { status: 'active', trigger: current.trigger, tone: choice };
    this.session = active;
    return this.respond(active, {});
  }

  /** Drop consent and weights when the user turns support off for this session. */
  disable(): void {
    this.session = { status: 'disabled' };
  }

  /** Drop active or pending support when the host takes over routing. */
  suspend(): void {
    if (this.session.status === 'active' || this.session.status === 'awaiting-consent') {
      this.session = { status: 'idle' };
    }
  }

  /** Returns a detached session snapshot with weights and choices, without response text. */
  checkpoint(): OrchestrationCheckpoint {
    return structuredClone(this.currentSession());
  }

  private currentSession(): OrchestrationCheckpoint {
    if (this.session.status === 'cooldown' && this.now() >= this.session.until) {
      this.session = { status: 'idle' };
    }
    return this.session;
  }

  private respond(active: ActiveSession, turn: FusionTurn): OrchestrationResult {
    const response = buildFusionResponse(active.trigger, active.tone, turn, this.preferences, this.myraFloor, active.previous);
    try {
      if (this.validateResponse(response) !== true || this.session !== active) return { status: 'response-rejected' };
    } catch {
      return { status: 'response-rejected' };
    }
    this.session = { ...active, previous: { weights: response.weights, contributions: response.contributions } };
    return { status: 'active', response };
  }
}
