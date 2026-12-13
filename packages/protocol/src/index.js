/**
 * Standard protocol specifications for Your-PC communications.
 */

export const ProtocolVersions = {
  CURRENT: '1.0.0',
};

export const MessageTypes = {
  // Handshake & Pairing
  PING: 'PING',
  PONG: 'PONG',
  AGENT_REGISTER: 'AGENT_REGISTER',
  AGENT_REGISTER_ACK: 'AGENT_REGISTER_ACK',
  CLIENT_PAIR_REQUEST: 'CLIENT_PAIR_REQUEST',
  CLIENT_PAIR_VERIFY: 'CLIENT_PAIR_VERIFY',
  PAIR_RESULT: 'PAIR_RESULT',

  // Telemetry & Metrics
  SYSTEM_METRICS_SUBSCRIBE: 'SYSTEM_METRICS_SUBSCRIBE',
  SYSTEM_METRICS_UNSUBSCRIBE: 'SYSTEM_METRICS_UNSUBSCRIBE',
  SYSTEM_METRICS_REPORT: 'SYSTEM_METRICS_REPORT',

  // Remote Input Controls
  INPUT_MOUSE_MOVE: 'INPUT_MOUSE_MOVE',
  INPUT_MOUSE_CLICK: 'INPUT_MOUSE_CLICK',
  INPUT_MOUSE_SCROLL: 'INPUT_MOUSE_SCROLL',
  INPUT_KEYBOARD_TYPE: 'INPUT_KEYBOARD_TYPE',
  INPUT_KEYBOARD_KEY: 'INPUT_KEYBOARD_KEY',
  CLIPBOARD_READ: 'CLIPBOARD_READ',
  CLIPBOARD_WRITE: 'CLIPBOARD_WRITE',
  CLIPBOARD_RESULT: 'CLIPBOARD_RESULT',

  // App & Process Management
  APP_LAUNCH: 'APP_LAUNCH',
  APP_CLOSE: 'APP_CLOSE',
  BROWSER_INFO_REQUEST: 'BROWSER_INFO_REQUEST',
  BROWSER_INFO_RESPONSE: 'BROWSER_INFO_RESPONSE',
  PROCESS_LIST_REQUEST: 'PROCESS_LIST_REQUEST',
  PROCESS_LIST_RESPONSE: 'PROCESS_LIST_RESPONSE',
  PROCESS_KILL_REQUEST: 'PROCESS_KILL_REQUEST',
  PROCESS_KILL_RESPONSE: 'PROCESS_KILL_RESPONSE',

  // Terminal & Command Execution
  CMD_EXECUTE: 'CMD_EXECUTE',
  CMD_RESPONSE: 'CMD_RESPONSE',
  POWERSHELL_EXECUTE: 'POWERSHELL_EXECUTE',
  POWERSHELL_RESPONSE: 'POWERSHELL_RESPONSE',

  // File Management
  FILE_LIST_REQUEST: 'FILE_LIST_REQUEST',
  FILE_LIST_RESPONSE: 'FILE_LIST_RESPONSE',
  FILE_READ_REQUEST: 'FILE_READ_REQUEST',
  FILE_READ_RESPONSE: 'FILE_READ_RESPONSE',
  FILE_WRITE_REQUEST: 'FILE_WRITE_REQUEST',
  FILE_WRITE_RESPONSE: 'FILE_WRITE_RESPONSE',
  FILE_DELETE_REQUEST: 'FILE_DELETE_REQUEST',
  FILE_DELETE_RESPONSE: 'FILE_DELETE_RESPONSE',
  FILE_MKDIR_REQUEST: 'FILE_MKDIR_REQUEST',
  FILE_MKDIR_RESPONSE: 'FILE_MKDIR_RESPONSE',
  FILE_RENAME_REQUEST: 'FILE_RENAME_REQUEST',
  FILE_RENAME_RESPONSE: 'FILE_RENAME_RESPONSE',
  FILE_COPY_REQUEST: 'FILE_COPY_REQUEST',
  FILE_COPY_RESPONSE: 'FILE_COPY_RESPONSE',

  // Power Management
  POWER_LOCK: 'POWER_LOCK',
  POWER_RESTART: 'POWER_RESTART',
  POWER_SHUTDOWN: 'POWER_SHUTDOWN',
  POWER_RESPONSE: 'POWER_RESPONSE',

  // Audio / Volume
  VOLUME_SET: 'VOLUME_SET',
  VOLUME_GET: 'VOLUME_GET',
  VOLUME_RESPONSE: 'VOLUME_RESPONSE',

  // Built-in Your PC AI assistant
  AI_AGENT_REQUEST: 'AI_AGENT_REQUEST',
  AI_AGENT_RESPONSE: 'AI_AGENT_RESPONSE',

  // Diagnostics & Connection Doctor
  DOCTOR_RUN_TESTS: 'DOCTOR_RUN_TESTS',
  DOCTOR_REPORT: 'DOCTOR_REPORT',

  // General Error
  PROTOCOL_ERROR: 'PROTOCOL_ERROR'
};

export const CommandRiskLevel = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  PROHIBITED: 'PROHIBITED'
};

export const DiagnosticStatus = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  WARNING: 'WARNING',
  NOT_TESTED: 'NOT_TESTED'
};

/**
 * Validates message format conformance.
 */
export function validateEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object') {
    return { valid: false, error: 'Envelope must be an object' };
  }
  if (!envelope.id || typeof envelope.id !== 'string') {
    return { valid: false, error: 'Message ID is required' };
  }
  if (!envelope.type || typeof envelope.type !== 'string') {
    return { valid: false, error: 'Message Type is required' };
  }
  if (typeof envelope.timestamp !== 'number') {
    return { valid: false, error: 'Timestamp (numeric epoch) is required' };
  }
  return { valid: true };
}

/**
 * Generates standard protocol envelope.
 */
export function createEnvelope(type, payload = {}, correlationId = null) {
  return {
    id: 'msg_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now().toString(36),
    type,
    correlationId,
    timestamp: Date.now(),
    payload
  };
}
