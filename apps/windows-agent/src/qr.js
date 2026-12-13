import qrcode from 'qrcode';
import os from 'node:os';

/**
 * Generates an ASCII QR Code string for terminal console display
 * and a DataURL PNG string for web rendering.
 *
 * Payload format:
 * yourpc://pair?server=<lan_https_url>&code=<pairing_code>&exp=<expiry_timestamp>&fp=<cert_fingerprint>&v=1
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

  // Generate ASCII terminal string
  let terminalQr = '';
  try {
    terminalQr = await qrcode.toString(qrString, { type: 'terminal', small: true });
  } catch (err) {
    terminalQr = `[QR generation error: ${err.message}]`;
  }

  // Generate PNG DataURL for web pairing screen
  let dataUrl = '';
  try {
    dataUrl = await qrcode.toDataURL(qrString, { errorCorrectionLevel: 'M', margin: 2 });
  } catch (err) {
    dataUrl = '';
  }

  return {
    qrString,
    terminalQr,
    dataUrl
  };
}

/**
 * Formats a clean, readable Windows pairing banner
 */
export function formatPairingBanner({ pcName, hostIp, pairingCode, expiresAt, terminalQr }) {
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
    ` >>> PAIRING CODE : [  ${pairingCode}  ] <<<`,
    ` Code Expires In  : ${timeStr} (Auto-invalidates on use or expiry)`,
    '--------------------------------------------------------------------------------',
    ' Scan this QR code with Your PC Android App to pair instantly:',
    '',
    terminalQr,
    '',
    ' No Internet access required. Both devices must be on the same Wi-Fi / LAN.',
    '================================================================================'
  ].join('\n');
}
