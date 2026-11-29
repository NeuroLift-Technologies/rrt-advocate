# RRTA Phase 4 validation

Local preview for [issue #55](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/55). The Phase 4 [ASFDK integration guide](https://github.com/NeuroLift-Technologies/asfdk/blob/main/docs/rrta-model-protection.md) describes how a host uses published SDL routing and RRTA persona coaching before requesting model work. This preview is a support tool. It provides neither clinical assessment nor emergency response.

## Scenario evidence

The local tests use synthetic inputs and deterministic model proposals and review decisions.

| Scenario | Expected behavior checked |
|---|---|
| Burnout and a plan that pressures the user | The published SDL returns a soft scaffold route. ASFDK holds model work until consent. Ash and Echo contribute guidance. The review rejects the push-through plan and approves a lower-demand revision. |
| Shutdown with overlapping task and overwhelm signals | The coach prioritizes shutdown and leads with Myra in supportive mode. Silent Mode supplies brief validated presence without calling the model. Dismissal resumes ordinary model steps and suppresses immediate support prompts. |
| Explicit crisis signal or unavailable detection | ASFDK returns a human-support route before invoking the model. Invalid schema versions and thrown observer errors also take that route. |
| Continuity consent | A result requesting Sleepwalker reconsent pauses model work and returns control to the host. |
| Untrusted channel or missing detection consent | Tool results are kept out of SDL. Opt-out clears coaching, prevents subsequent detection, and invalidates earlier prechecks. |
| Rejected or stale proposal | Model drafts are withheld on repeated review rejection or when the user dismisses support during a pending model step. |

The package tests cover the model-step contract and weighted coaching. A separate smoke test assembled the built RRTA coach, built ASFDK package, and published `@neurolift-technologies/sdl@1.0.0`. It exercised the burnout revision and shutdown consent paths end to end with a stub model and reviewer.

## Release evidence still needed

Independent [nlt-redteam validation](https://github.com/NeuroLift-Technologies/nlt-redteam/blob/main/docs/deployment-gate-process.md) and production clearance are pending. The review scope includes the paired package revisions, actual host boundary, consent and emergency routing UI, reviewer policy, and processing disclosures. The local results establish control flow for the exercised scenarios. Detector recall, false-positive rates, and generated response quality require separate evidence.

The preview inherits the published detector limitations. Keep the [package limitations](../packages/rrt-advocate/KNOWN_LIMITATIONS.md) and [open recall reports](https://github.com/NeuroLift-Technologies/rrt-advocate/issues/49) with the release materials. The restored TypeScript source handles apostrophe variants through its documented permissive normalization. The ASFDK preview uses published SDL and its resolved published detectors, so local coaching changes cannot establish a detector fix for that dependency tree.
