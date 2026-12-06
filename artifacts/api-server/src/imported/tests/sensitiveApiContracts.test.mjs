import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEmailSendRequest, parseEmailProviderId } from '../lib/emailApiContracts.ts';
import { getRequestUser } from "../lib/serverAuth.ts";
import { bindRequestSession } from "../../lib/request-session.ts";
import { parseTranscriptionResult, TRANSCRIPTION_AUDIO_FIELD, transcriptionFileName } from '../lib/transcriptionContracts.ts';
import { parseRadarApiResponse } from '../lib/radarApiContracts.ts';
import { normalizeDocument } from "../../lib/document-store.ts";

test('email endpoint contract accepts bounded payloads and rejects malformed input', () => {
  const valid = validateEmailSendRequest({
    to: ' user@example.com ',
    subject: ' Estimate ',
    text: 'The estimate is ready.',
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.deepEqual(valid.body, {
      to: 'user@example.com',
      subject: 'Estimate',
      text: 'The estimate is ready.',
    });
  }

  for (const value of [null, [], { to: 'bad', subject: 'Hi', text: 'Body' },
    { to: 'user@example.com', subject: '', text: 'Body' },
    { to: 'user@example.com', subject: 'Hi\nBcc: victim@example.com', text: 'Body' },
    { to: 'user@example.com', subject: 'x'.repeat(201), text: 'Body' },
    { to: 'user@example.com', subject: 'Hi', text: 'x'.repeat(20_001) }]) {
    assert.equal(validateEmailSendRequest(value).valid, false);
  }
});

test('provider response parsers only return bounded known fields', () => {
  assert.equal(parseEmailProviderId({ id: 'msg_123' }), 'msg_123');
  assert.equal(parseEmailProviderId({ id: 'x'.repeat(201) }), null);
  assert.equal(parseEmailProviderId({ message: 'secret provider detail' }), null);
  assert.deepEqual(parseTranscriptionResult({ text: 'Hello there.' }), { text: 'Hello there.' });
  for (const value of [null, [], { text: '' }, { text: 42 }, { text: 'x'.repeat(500_001) }]) {
    assert.equal(parseTranscriptionResult(value), null);
  }
  assert.equal(TRANSCRIPTION_AUDIO_FIELD, 'audio');
  assert.equal(transcriptionFileName('audio/webm;codecs=opus'), 'recording.webm');
  assert.equal(transcriptionFileName('audio/mp4'), 'recording.mp4');
  assert.equal(normalizeDocument({ at: new Date("2026-11-03T12:00:00.000Z") }).at, Date.parse("2026-11-03T12:00:00.000Z"));
});

test("only a server-bound session establishes identity, never a bearer/header/body owner", async () => {
  const request = new Request("https://example.invalid/api/chat", {
    method: "POST", headers: { Authorization: "Bearer fake", "x-user-id": "attacker", "Content-Type": "application/json" },
    body: JSON.stringify({ uid: "attacker" }),
  });
  assert.equal(await getRequestUser(request), null);
  bindRequestSession(request, { uid: "verified_user" });
  assert.deepEqual(await getRequestUser(request), { uid: "verified_user" });
});

test('Life Radar client response parser filters malformed loops and rejects bad roots', () => {
  assert.throws(() => parseRadarApiResponse(null), /Invalid Life Radar response/);
  assert.throws(() => parseRadarApiResponse({ openLoops: {} }), /Invalid Life Radar response/);
  assert.deepEqual(parseRadarApiResponse({
    openLoops: [
      { title: 'Call supplier', status: 'waiting', priority: 'medium', dueDate: '2026-10-30' },
      { title: 'Broken', status: 'unknown', priority: 'high' },
      null,
    ],
    resolveLoopIds: ['loop-1', {}, 'x'.repeat(121)],
  }), {
    openLoops: [{ title: 'Call supplier', status: 'waiting', priority: 'medium', dueDate: '2026-10-30' }],
    resolveLoopIds: ['loop-1'],
  });
});
