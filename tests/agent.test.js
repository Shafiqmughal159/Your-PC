import test from 'node:test';
import assert from 'node:assert/strict';
import { getSystemTelemetry } from '../apps/windows-agent/src/telemetry.js';
import { runDiagnostics } from '../apps/windows-agent/src/doctor.js';
import { executeTerminalCommand } from '../apps/windows-agent/src/controller.js';
import { killProcess } from '../apps/windows-agent/src/telemetry.js';

test('Windows Agent: Real System Telemetry', async () => {
  const telemetry = await getSystemTelemetry();
  assert.equal(telemetry.os.platform, 'Windows');
  assert.ok(telemetry.cpu.cores > 0, 'CPU cores detected');
  assert.ok(telemetry.memory.totalBytes > 0, 'Memory detected');
  assert.ok(Array.isArray(telemetry.disks), 'Disks list returned');
});

test('Windows Agent: Connection Doctor Diagnostics', async () => {
  const doctor = await runDiagnostics({ backendUrl: 'http://localhost:4000', isPaired: false });
  assert.ok(Array.isArray(doctor.results), 'Diagnostics returns results array');
  const agentCheck = doctor.results.find(result => result.id === 'agent_status');
  assert.equal(agentCheck.status, 'PASS');
  const inputApi = doctor.results.find(result => result.id === 'input_control');
  assert.ok(inputApi, 'Windows input API diagnostic is present');
  assert.equal(inputApi.status, 'PASS', inputApi.message);
  assert.match(inputApi.title, /Mouse Input API/);
  const remoteRelay = doctor.results.find(result => result.id === 'remote_relay_worldwide');
  assert.equal(remoteRelay.status, 'NOT_TESTED');
});

test('Windows Agent: High-risk shell commands require explicit confirmation', async () => {
  const result = await executeTerminalCommand('powershell', 'Remove-Item important.txt', false);
  assert.equal(result.requiresConfirmation, true);
  assert.equal(result.riskLevel, 'HIGH');
});

test('Windows Agent: Critical system process IDs cannot be terminated', async () => {
  await assert.rejects(() => killProcess(4), /non-system process ID/);
});
