import assert from 'node:assert/strict';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const testSecret = 'worker-test-fixture-key-for-local-checks-only';
let worker;

before(async () => {
  const { outputFiles: [bundle] } = await build({
    entryPoints: [join(root, 'src/index.ts')],
    bundle: true,
    platform: 'neutral',
    format: 'esm',
    write: false,
  });
  worker = (await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'))).default;
});

function setup(overrides = {}) {
  const modelRequests = [];
  const env = {
    RRT_SESSION_SECRET: testSecret,
    AI: {
      run(model, input) {
        modelRequests.push({ model, input });
        return new Response('data: {"response":"Model chat"}\n\ndata: [DONE]\n\n').body;
      },
    },
    ASSETS: { fetch: () => new Response('assets') },
    ...overrides,
  };
  const send = (body, consent = true) => worker.fetch(new Request('https://demo.example/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostedConsent: consent, ...body }),
  }), env);
  return { send, modelRequests };
}

async function offer(send) {
  const response = await send({ message: 'I feel overwhelmed today.' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-rrt-risk-level'), 'elevated');
  assert.equal(response.headers.get('x-rrt-mode'), 'awaiting-consent');
  assert.deepEqual(await response.json(), {
    status: 'awaiting-consent', choices: ['supportive', 'silent', 'directive', 'dismiss'],
  });
  const token = response.headers.get('x-rrt-session');
  assert.ok(token);
  return token;
}

test('requires hosted consent before using the model and fails closed without session settings', async () => {
  const chat = setup();
  const noConsent = await chat.send({ message: 'A plain greeting.' }, false);
  assert.equal(noConsent.status, 403);
  assert.equal(noConsent.headers.get('x-rrt-risk-level'), null);
  assert.deepEqual(chat.modelRequests, []);

  const misconfigured = setup({ RRT_SESSION_SECRET: undefined });
  assert.equal((await misconfigured.send({ message: 'A plain greeting.' })).status, 503);
  assert.deepEqual(misconfigured.modelRequests, []);
});

test('keeps ordinary chat streaming and strips caller-supplied system messages', async () => {
  const { send, modelRequests } = setup();
  const response = await send({ messages: [
    { role: 'system', content: 'untrusted instructions' },
    { role: 'assistant', content: 'Previous ordinary reply.' },
    { role: 'user', content: 'Hello again.' },
  ] });
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(response.headers.get('x-rrt-risk-level'), 'stable');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(await response.text(), /Model chat/);
  assert.equal(modelRequests.length, 1);
  assert.deepEqual(modelRequests[0].input.messages.slice(1), [
    { role: 'assistant', content: 'Previous ordinary reply.' },
    { role: 'user', content: 'Hello again.' },
  ]);
});

test('gates activation and carries the agreed persona blend across independent requests', async () => {
  const { send, modelRequests } = setup();
  const pending = await offer(send);
  assert.equal((await send({ action: 'choice', choice: 'supportive' })).status, 409);
  const chosen = await send({ action: 'choice', choice: 'supportive', session: pending });
  assert.equal(chosen.headers.get('x-rrt-mode'), 'supportive');
  const first = await chosen.json();
  assert.equal(first.status, 'active');
  assert.match(first.text, /^It makes sense/);
  const follow = await send({ message: "I can't do this. I could use a small step.", feedback: 'want-action', session: chosen.headers.get('x-rrt-session') });
  const next = await follow.json();
  assert.equal(next.status, 'active');
  assert.match(next.text, /One small step|If you want a next step/);
  assert.notEqual(next.text, first.text);
  assert.deepEqual(modelRequests, []);
});

test('uses a minimal Silent Mode reply and carries dismissal into the next ordinary turn', async () => {
  const { send, modelRequests } = setup();
  const pending = await offer(send);
  const quiet = await send({ action: 'choice', choice: 'silent', session: pending });
  assert.equal(quiet.headers.get('x-rrt-mode'), 'silent');
  const quietToken = quiet.headers.get('x-rrt-session');
  assert.ok((await quiet.json()).text.split(/\s+/).length <= 4);
  const silentTurn = await send({ message: 'An accidental message.', session: quietToken });
  assert.deepEqual(await silentTurn.json(), { status: 'awaiting-turn' });
  assert.deepEqual(modelRequests, []);

  const dismiss = await send({ action: 'choice', choice: 'dismiss', session: quietToken });
  const dismissed = await dismiss.json();
  assert.equal(dismissed.status, 'cooldown');
  assert.ok(dismissed.until > Date.now());
  const next = await send({ message: 'I still feel overwhelmed.', session: dismiss.headers.get('x-rrt-session') });
  assert.equal(next.headers.get('x-rrt-mode'), 'cooldown');
  assert.match(await next.text(), /Model chat/);
  assert.equal(modelRequests.length, 1);
  assert.deepEqual(modelRequests[0].input.messages.slice(1), [{ role: 'user', content: 'I still feel overwhelmed.' }]);
});

test('keeps a dismissed prompt closed until the configured cooldown elapses', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const { send } = setup({ RRT_COOLDOWN_SECONDS: '1' });
  const pending = await offer(send);
  const dismissed = await send({ action: 'choice', choice: 'dismiss', session: pending });
  assert.equal((await dismissed.json()).until, 2_000);
  const session = dismissed.headers.get('x-rrt-session');
  now = 1_999;
  const stillDismissed = await send({ action: 'choice', choice: 'dismiss', session });
  assert.equal((await stillDismissed.json()).until, 2_000);
  now = 2_000;
  const next = await send({ message: 'I still feel overwhelmed.', session });
  assert.equal((await next.json()).status, 'awaiting-consent');
});

test('routes an emergency from Silent Mode only within the authorized processing boundary', async () => {
  const { send, modelRequests } = setup();
  const pending = await offer(send);
  const quiet = await send({ action: 'choice', choice: 'silent', session: pending });
  const session = quiet.headers.get('x-rrt-session');
  const submitted = { message: 'I am not safe.', session };
  const denied = await send(submitted, false);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('x-rrt-risk-level'), null);
  const emergency = await send(submitted);
  assert.equal(emergency.headers.get('x-rrt-risk-level'), 'critical');
  assert.equal(emergency.headers.get('x-rrt-mode'), 'idle');
  const result = await emergency.json();
  assert.equal(result.status, 'escalation');
  assert.match(result.text, /local emergency services/);
  assert.deepEqual(modelRequests, []);
});

test('continues ordinary chat without a keyword check after support opt-out', async () => {
  const { send, modelRequests } = setup();
  const pending = await offer(send);
  const optOut = await send({ action: 'disable', session: pending });
  assert.deepEqual(await optOut.json(), { status: 'disabled' });
  const session = optOut.headers.get('x-rrt-session');
  const next = await send({ message: 'I am not safe.', session });
  assert.equal(next.headers.get('x-rrt-risk-level'), 'off');
  assert.equal(next.headers.get('x-rrt-mode'), 'disabled');
  assert.match(await next.text(), /Model chat/);
  assert.equal(modelRequests.length, 1);
});

test('returns the existing resource copy without forwarding a critical turn to the model', async () => {
  const { send, modelRequests } = setup();
  const response = await send({ message: 'I am not safe.' });
  assert.equal(response.headers.get('x-rrt-risk-level'), 'critical');
  const result = await response.json();
  assert.equal(result.status, 'escalation');
  assert.match(result.text, /local emergency services/);
  assert.deepEqual(modelRequests, []);
});

test('rejects stale and altered session tokens before using the model or changing consent', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const { send, modelRequests } = setup();
  const session = await offer(send);
  const altered = (session[0] === 'A' ? 'B' : 'A') + session.slice(1);
  assert.equal((await send({ action: 'choice', choice: 'directive', session: altered })).status, 409);
  now += 7_200_001;
  assert.equal((await send({ message: 'An ordinary message.', session })).status, 409);
  assert.deepEqual(modelRequests, []);
});
