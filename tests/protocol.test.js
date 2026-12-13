import test from 'node:test';
import assert from 'node:assert';
import {
  validateEnvelope,
  createEnvelope,
  MessageTypes
} from '../packages/protocol/dist/index.js';

test('Protocol: Envelope creation and validation', () => {
  const envelope = createEnvelope(MessageTypes.PING, { test: 123 });
  assert.strictEqual(envelope.type, MessageTypes.PING);
  assert.ok(envelope.id.startsWith('msg_'));
  assert.strictEqual(typeof envelope.timestamp, 'number');

  const check = validateEnvelope(envelope);
  assert.strictEqual(check.valid, true);

  const invalid = validateEnvelope({ id: 'msg_1' });
  assert.strictEqual(invalid.valid, false);
});
