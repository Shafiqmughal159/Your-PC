import qrcode from 'qrcode';
import os from 'node:os';

/**
 * Generates a terminal QR code and a DataURL PNG for the pairing flow.
 * The QR payload contains a short-lived, single-use pairing code.
 */
export async function generatePairingQr({ serverUrl, pairingCode, expiresAt, certFingerprint = '', pcName = '' }) {
  const params = new URLSearchParams({
    server: serverUrl,
    code: pairingCode,
    exp: String(expiresAt),
    fp: certFingerprint,
    name: pcName || os.hostname(),
    v: '1'
  });
  const qrString = `yourpc://pair?${params.toString()}`;

  let terminalQr = '';
  try {
    terminalQr = await qrcode.toString(qrString, { type: 'terminal', small: true });
  } catch (err) {
    terminalQr = `[QR generation error: ${err.message}]`;
  }

  let dataUrl = '';
  try {
    dataUrl = await qrcode.toDataURL(qrString, { errorCorrectionLevel: 'M', margin: 2 });
  } catch {
    dataUrl = '';
  }

  return { qrString, terminalQr, dataUrl };
}

/** Formats the visible Windows console instructions for first-time pairing. */
export function formatPairingBanner({ pcName, hostIp, pairingCode, expiresAt, terminalQr }) {
  const code = String(pairingCode || '').trim().toUpperCase();
  const expSeconds = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
  const expMinutes = Math.floor(expSeconds / 60);
  const expRemSec = expSeconds % 60;
  const timeStr = `${expMinutes}m ${expRemSec < 10 ? '0' : ''}${expRemSec}s`;

  return [
    '================================================================================',
    '                           YOUR PC - WINDOWS AGENT                              ',
    '                     Secure Local Pairing & Remote Control                      ',
    '================================================================================',
    ` Computer Name : ${pcName}`,
    ` LAN IP        : ${hostIp}`,
    ` Status        : READY FOR PAIRING (Online)`,
    '--------------------------------------------------------------------------------',
    ' ENTER THIS 8-CHARACTER CODE IN THE YOUR PC PHONE APP:',
    ` >>> PAIRING CODE : [  ${code || 'NOT AVAILABLE'}  ] <<<`,
    ` Code Expires In  : ${timeStr} (single-use; auto-invalidates on expiry)`,
    '--------------------------------------------------------------------------------',
    ' On your phone: open Your PC > Pair PC, then enter the code above.',
    ' Or scan this QR code with the Your PC Android app:',
    '',
    terminalQr || '[QR code unavailable; enter the eight-character code above.]',
    '',
    ' No Internet access required. Both devices must be on the same trusted Wi-Fi / LAN.',
    '================================================================================'
  ].join('\n');
}
