import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAssistantRequest, splitSteps } from '../apps/windows-agent/src/assistant.js';

test('assistant executes a bounded, deterministic two-step PC status sequence', async () => {
  const result = await handleAssistantRequest('show my PC status then show my PC status');
  assert.equal(result.success, true);
  assert.equal(result.action, 'sequence');
  assert.match(result.text, /Completed all 2 steps/);
});

test('assistant expands compound browser close commands into separate safe steps', () => {
  assert.deepEqual(splitSteps('close Microsoft Edge and Chrome'), ['close Microsoft Edge', 'close Chrome']);
});
