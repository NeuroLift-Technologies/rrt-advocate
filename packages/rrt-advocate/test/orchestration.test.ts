import { describe, expect, it, vi } from 'vitest';
import {
  CrisisEngine,
  CrisisLevel,
  PersonaOrchestrator,
  createPersonaModelCoach,
  type CrisisAssessment,
  type OrchestrationOptions,
  type OrchestrationResult,
} from '../src/index.js';

function assessment(
  primaryIndicators: string[] = ['overwhelm'],
  crisisLevel = CrisisLevel.YELLOW,
): CrisisAssessment {
  return {
    timestamp: new Date(0),
    crisisLevel,
    primaryIndicators,
    secondaryIndicators: [],
    confidenceScore: 0.1,
    estimatedDuration: null,
    recommendedInterventions: [],
    escalationThreshold: 0.8,
    userSafetyScore: 0.9,
    contextFactors: {},
  };
}

function session(overrides: Partial<OrchestrationOptions> = {}) {
  return new PersonaOrchestrator({
    myraFloor: 0.1,
    cooldownMs: 60_000,
    validateResponse: () => true,
    ...overrides,
  });
}

function response(result: OrchestrationResult) {
  if (result.status !== 'active') throw new Error(`Expected a response, got ${result.status}`);
  return result.response;
}

describe('RRTA model coaching', () => {
  it('provides Ash and Echo cues after consent and validates the blend before coaching', () => {
    const validateResponse = vi.fn(() => true);
    const coach = createPersonaModelCoach({ myraFloor: 0.1, cooldownMs: 60_000, validateResponse });
    expect(coach.observe(assessment())).toMatchObject({ status: 'awaiting-consent' });
    expect(validateResponse).not.toHaveBeenCalled();
    const decision = coach.choose('supportive');
    expect(decision).toMatchObject({
      status: 'coaching',
      guidance: {
        tone: 'supportive',
        cues: expect.arrayContaining([
          expect.objectContaining({ persona: 'ash', intent: 'validate-exhaustion', direction: expect.stringContaining('Ease pressure') }),
          expect.objectContaining({ persona: 'echo', intent: 'soften-self-blame' }),
        ]),
      },
    });
    expect(decision).not.toHaveProperty('response');
    expect(validateResponse).toHaveBeenCalledOnce();
  });

  it('keeps shutdown support quiet and clears consent when the host takes over', () => {
    const coach = createPersonaModelCoach({ myraFloor: 0.1, cooldownMs: 60_000, validateResponse: () => true });
    const shutdown = assessment(['shutdown']);
    coach.observe(shutdown);
    const silent = coach.choose('silent');
    expect(silent).toMatchObject({ status: 'silent', presence: expect.any(String) });
    expect(silent).not.toHaveProperty('guidance');
    coach.suspend();
    expect(coach.choose('supportive')).toEqual({ status: 'idle' });
    expect(coach.observe(shutdown)).toMatchObject({ status: 'awaiting-consent' });
  });

  it('leads with Myra when shutdown appears after task and overwhelm signals', () => {
    const coach = createPersonaModelCoach({ myraFloor: 0.1, cooldownMs: 60_000, validateResponse: () => true });
    coach.observe(assessment(['task_avoidance', 'overwhelm', 'shutdown']));
    const decision = coach.choose('supportive');
    expect(decision.status).toBe('coaching');
    if (decision.status === 'coaching') {
      expect(decision.guidance.cues[0]).toMatchObject({ persona: 'myra', intent: 'offer-steady-presence' });
    }
  });

  it('withholds guidance when the blend fails validation', () => {
    const coach = createPersonaModelCoach({ myraFloor: 0.1, cooldownMs: 60_000, validateResponse: () => false });
    coach.observe(assessment());
    expect(coach.choose('supportive')).toEqual({ status: 'response-rejected' });
  });
});

describe('PersonaOrchestrator', () => {
  it('uses the real CDE assessment and asks for consent before producing any response', async () => {
    const validateResponse = vi.fn(() => true);
    const advocate = session({ validateResponse });
    const cde = new CrisisEngine('test-session', { sentimentAnalyzer: null });
    expect(advocate.observe(await cde.assess('just checking in, all good here today')))
      .toEqual({ status: 'idle' });
    expect(advocate.choose('supportive')).toEqual({ status: 'idle' });
    const detected = await cde.assess("Everything is falling apart. I can't cope. I feel overwhelmed.");
    expect(detected.primaryIndicators).toContain('overwhelm');
    expect(advocate.observe(detected)).toMatchObject({
      status: 'awaiting-consent',
      trigger: 'overwhelm',
      choices: ['supportive', 'silent', 'directive', 'dismiss'],
    });
    expect(validateResponse).not.toHaveBeenCalled();
    const blend = response(advocate.choose('supportive'));
    expect(blend.contributions[0]).toMatchObject({ persona: 'ash', intent: 'validate-exhaustion' });
    expect(blend.contributions).toContainEqual(expect.objectContaining({ persona: 'echo' }));
    expect(blend.text).not.toMatch(/\b(ash|sol|echo|kai|myra)\b/i);
    expect(validateResponse).toHaveBeenCalledOnce();
  });

  it('uses typed state, static preferences, feedback, and decay across turns', () => {
    function runTransitions() {
      const advocate = session({ preferences: { preferredPersonas: ['sol'] } });
      advocate.observe(assessment());
      const opening = response(advocate.choose('supportive'));
      const action = response(advocate.observe(assessment(), { state: 'task-stuck', feedback: 'want-action' }));
      const next = response(advocate.observe(assessment(['hyperfocus_loop']), { state: 'looping' }));
      return { advocate, opening, action, next };
    }

    const { advocate, opening, action, next } = runTransitions();
    expect(action.contributions[0].persona).toBe('sol');
    expect(action.weights.sol).toBeGreaterThan(opening.weights.sol);
    expect(next.weights.kai).toBeGreaterThan(action.weights.kai);
    expect(next.weights.sol).toBeLessThan(action.weights.sol);
    const encouraged = response(advocate.observe(assessment(['hyperfocus_loop']), { feedback: 'helpful' }));
    const { advocate: control } = runTransitions();
    const unencouraged = response(control.observe(assessment(['hyperfocus_loop'])));
    expect(encouraged.weights[next.contributions[0].persona])
      .toBeGreaterThan(unencouraged.weights[next.contributions[0].persona]);
  });

  it('applies static preferences independently of turn feedback', () => {
    const neutral = session();
    const preferred = session({ preferences: { preferredPersonas: ['echo'] } });
    neutral.observe(assessment());
    preferred.observe(assessment());
    expect(response(preferred.choose('supportive')).weights.echo)
      .toBeGreaterThan(response(neutral.choose('supportive')).weights.echo);
  });

  it('starts a negative self-talk trigger with Echo and Kai contributions', () => {
    const advocate = session();
    expect(advocate.observe(assessment(['negative_self_talk'])))
      .toMatchObject({ trigger: 'self-blame' });
    const blend = response(advocate.choose('supportive'));
    expect(blend.contributions[0]).toMatchObject({ persona: 'echo', intent: 'soften-self-blame' });
    expect(blend.contributions).toContainEqual(expect.objectContaining({
      persona: 'kai',
      intent: 'offer-a-way-out-of-the-loop',
    }));
  });

  it('enforces the normalized Myra floor, preserves exclusions, and selects at most three contributors', () => {
    const advocate = session({ myraFloor: 0.2, preferences: { excludedPersonas: ['echo'] } });
    advocate.observe(assessment(['hyperfocus_loop']));
    const first = response(advocate.choose('directive'));
    const later = response(advocate.observe(assessment(['task_avoidance']), { feedback: 'want-action' }));
    for (const turn of [first, later]) {
      expect(Object.values(turn.weights).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 12);
      expect(turn.weights.myra).toBeGreaterThanOrEqual(0.2);
      expect(turn.weights.echo).toBe(0);
      expect(turn.contributions.length).toBeLessThanOrEqual(3);
      expect(turn.contributions.map(item => item.persona)).not.toContain('echo');
    }
    expect(() => session({ preferences: { excludedPersonas: ['myra'] } })).toThrow(/myra/i);
    expect(() => session({ myraFloor: 0 })).toThrow(/floor/i);
    expect(() => session({ cooldownMs: Number.NaN })).toThrow(/cooldown/i);
    expect(() => session({ enabled: false, preferences: { excludedPersonas: ['myra'] } })).not.toThrow();
  });

  it('uses a single minimal Myra response in Silent Mode', () => {
    const advocate = session();
    advocate.observe(assessment(['shutdown']));
    const entry = response(advocate.choose('silent'));
    const followUp = response(advocate.observe(assessment(['task_avoidance']), { feedback: 'want-action' }));
    for (const turn of [entry, followUp]) {
      expect(turn.tone).toBe('silent');
      expect(turn.contributions.map(item => item.persona)).toEqual(['myra']);
      expect(turn.text.split(/\s+/).length).toBeLessThanOrEqual(4);
    }
  });

  it('honors dismissal and cooldown even when distress persists or dismissal is repeated', () => {
    let now = 100;
    const advocate = session({ cooldownMs: 1_000, now: () => now });
    advocate.observe(assessment());
    expect(advocate.choose('dismiss')).toEqual({ status: 'cooldown', until: 1_100 });
    now = 1_099;
    expect(advocate.observe(assessment())).toEqual({ status: 'cooldown', until: 1_100 });
    expect(advocate.choose('dismiss')).toEqual({ status: 'cooldown', until: 1_100 });
    expect(advocate.choose('directive')).toEqual({ status: 'cooldown', until: 1_100 });
    now = 1_100;
    expect(advocate.choose('directive')).toEqual({ status: 'idle' });
    expect(advocate.observe(assessment())).toMatchObject({ status: 'awaiting-consent' });
    response(advocate.choose('directive'));
    expect(advocate.choose('dismiss')).toEqual({ status: 'cooldown', until: 2_100 });
  });

  it('surfaces emergency assessments without generating a response or canceling cooldown', () => {
    const validateResponse = vi.fn(() => true);
    const advocate = session({ validateResponse, now: () => 100 });
    advocate.observe(assessment());
    advocate.choose('dismiss');
    expect(advocate.observe(assessment(['SELF_HARM_RISK'], CrisisLevel.BLACK)))
      .toEqual({ status: 'escalation', level: CrisisLevel.BLACK });
    expect(advocate.observe(assessment())).toMatchObject({ status: 'cooldown' });
    expect(validateResponse).not.toHaveBeenCalled();
  });

  it('requires a fresh consent choice after an emergency supersedes a pending prompt', () => {
    const advocate = session();
    expect(advocate.observe(assessment())).toMatchObject({ status: 'awaiting-consent' });
    expect(advocate.observe(assessment([], CrisisLevel.BLACK))).toMatchObject({ status: 'escalation' });
    expect(advocate.choose('supportive')).toEqual({ status: 'idle' });
    expect(advocate.observe(assessment())).toMatchObject({ status: 'awaiting-consent' });
  });

  it('keeps opted-out sessions disabled and discards pending consent on opt-out', () => {
    const disabled = session({ enabled: false });
    expect(disabled.observe(assessment())).toEqual({ status: 'disabled' });
    const advocate = session();
    advocate.observe(assessment());
    advocate.disable();
    expect(advocate.choose('supportive')).toEqual({ status: 'disabled' });
    expect(advocate.observe(assessment())).toEqual({ status: 'disabled' });
  });

  it('withholds rejected output and handles validator failures without leaking text', () => {
    const validateResponse = vi.fn()
      .mockReturnValueOnce(false)
      .mockImplementationOnce(() => { throw new Error('policy unavailable'); })
      .mockReturnValueOnce(true);
    const advocate = session({ validateResponse });
    advocate.observe(assessment());
    expect(advocate.choose('supportive')).toEqual({ status: 'response-rejected' });
    expect(advocate.observe(assessment())).toEqual({ status: 'response-rejected' });
    const blend = response(advocate.observe(assessment()));
    expect(blend).toBe(validateResponse.mock.calls[2][0]);
    expect(Object.isFrozen(blend.weights)).toBe(true);
  });
});
