import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getSystemTelemetry } from './telemetry.js';
import { launchApplication, closeApplication, executePowerAction } from './controller.js';

const execFileAsync = promisify(execFile);
const OLLAMA_URL = process.env.YOURPC_OLLAMA_URL || 'http://127.0.0.1:11434';
const OLLAMA_MODEL = process.env.YOURPC_OLLAMA_MODEL || 'qwen2.5:0.5b';

function normalize(value) {
  return String(value || '').normalize('NFKC')
    .replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .trim().replace(/[!?.,;:]+$/g, '').replace(/\s+/g, ' ');
}
function stripPolite(value) {
  return value
    .replace(/^(?:hey|hi)[,!.]?\s+/i, '')
    .replace(/^(?:(?:i\s+)?(?:want|need)\s+you\s+to\s+|(?:can|could|would)\s+you\s+|(?:please|kindly)\s+)+/i, '')
    .replace(/\b(?:please|kindly|for me|right now|on my pc|on my computer)\b/ig, '')
    .replace(/\s+/g, ' ').trim();
}
function safeUrl(value) {
  let candidate = String(value || '').trim().replace(/[),.!?]+$/g, '');
  if (!/^https?:\/\//i.test(candidate)) candidate = 'https://' + candidate;
  try { const url = new URL(candidate); return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url.toString() : null; } catch { return null; }
}
function youtubeSearch(query) {
  const clean = String(query || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 250) return { action: 'invalid' };
  return { action: 'browse', url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(clean), destination: 'YouTube search for ' + clean };
}

export function parseAssistantIntent(input) {
  const original = normalize(input);
  if (!original || original.length > 1200) return { action: 'invalid' };
  const text = stripPolite(original).toLowerCase();
  if (!text) return { action: 'chat' };

  if (/^(?:(?:play|go to|switch to|skip to)\s+)?(?:the\s+)?(?:next|previous|prev)\s+(?:youtube\s+)?video(?:\s+on\s+(?:google\s+)?chrome)?$/i.test(text) || /^(?:play\s+)?(?:next|previous|prev)\s+(?:youtube\s+)?video(?:\s+on\s+(?:google\s+)?chrome)?$/i.test(text)) {
    const direction = /previous|prev/i.test(text) ? 'previous' : 'next';
    return { action: 'youtube-control', direction };
  }
  if (/^(?:play|resume)(?:\s+the)?(?:\s+current)?(?:\s+youtube)?\s+video(?:\s+on\s+(?:google\s+)?chrome)?$/i.test(text)) return { action: 'youtube-control', direction: 'play' };
  if (/^(?:pause|stop)(?:\s+the)?(?:\s+current)?(?:\s+youtube)?\s+video(?:\s+on\s+(?:google\s+)?chrome)?$/i.test(text)) return { action: 'youtube-control', direction: 'pause' };
  const youtubeShortcutRules = [
    [/^(?:rewind|go back)\s+(?:the\s+)?(?:youtube\s+)?video\s+(?:by\s+)?10\s+seconds?$/, 'rewind'],
    [/^(?:forward|skip ahead|fast forward)\s+(?:the\s+)?(?:youtube\s+)?video\s+(?:by\s+)?10\s+seconds?$/, 'forward'],
    [/^(?:mute|unmute)(?:\s+(?:the\s+)?youtube\s+video)?$/, 'mute'],
    [/^(?:increase|raise|turn up)(?:\s+(?:the\s+)?youtube)?\s+volume$/, 'volume-up'],
    [/^(?:decrease|lower|turn down)(?:\s+(?:the\s+)?youtube)?\s+volume$/, 'volume-down'],
    [/^(?:toggle\s+)?(?:youtube\s+)?fullscreen$/, 'fullscreen'],
    [/^(?:toggle\s+)?(?:youtube\s+)?(?:video\s+)?(?:playback|play\s*\/\s*pause)$/, 'play-pause']
  ];
  for (const [pattern, direction] of youtubeShortcutRules) if (pattern.test(text)) return { action: 'youtube-control', direction };
  const browserRules = [
    [/^(?:go\s+)?back\s+in\s+chrome$/, 'back'],
    [/^(?:go\s+)?forward\s+in\s+chrome$/, 'forward'],
    [/^(?:refresh|reload)(?:\s+(?:the\s+)?chrome\s+page)?$/, 'refresh'],
    [/^stop\s+(?:the\s+)?chrome\s+page\s+loading$/, 'stop'],
    [/^(?:open|create)\s+(?:a\s+)?new\s+chrome\s+tab$/, 'new-tab'],
    [/^switch\s+to\s+next\s+chrome\s+tab$/, 'next-tab'],
    [/^switch\s+to\s+previous\s+chrome\s+tab$/, 'previous-tab'],
    [/^reopen\s+(?:the\s+)?last\s+closed\s+chrome\s+tab$/, 'reopen-tab'],
    [/^close\s+(?:the\s+)?current\s+chrome\s+tab$/, 'close-tab']
  ];
  for (const [pattern, direction] of browserRules) if (pattern.test(text)) return { action: 'browser-control', direction };
  if (/^(?:play|click|open)\s+(?:the\s+)?(?:first|second|third|next|previous|last|number\s+\d+)\s*(?:video|result|one)?$/i.test(text)) {
    return { action: 'unsupported', text: 'I can open YouTube search results, but I cannot yet inspect the page or select a numbered video reliably.' };
  }
  let match = text.match(/^(?:play|find|show me|search(?: youtube)? for)\s+(.+?)(?:\s+on youtube)?$/i);
  if (match && /\b(?:youtube|video|videos|cartoon|play)\b/.test(text)) return youtubeSearch(match[1].replace(/^the\s+/i, '').trim());
  match = text.match(/^(?:search(?:\s+the\s+(?:web|internet))?|google|look\s+up|find)\s+(?:for\s+)?(.+)$/i);
  if (match) return { action: 'browse', url: 'https://www.google.com/search?q=' + encodeURIComponent(match[1].trim()) };
  match = text.match(/^(?:what\s+is|who\s+is|where\s+is)\s+(.+)$/i);
  if (match) return { action: 'browse', url: 'https://www.google.com/search?q=' + encodeURIComponent(match[1].trim()) };

  if (/^(?:open|go to|take me to|navigate to|visit|browse to)\s+(?:the\s+)?(?:website\s+|site\s+)?(?:youtube|you tube)(?:\s+(?:website|site))?$/.test(text)) return { action: 'browse', url: 'https://www.youtube.com/' };
  if (/^(?:open|go to|take me to|navigate to|visit)\s+(?:the\s+)?(?:google|gmail|facebook|instagram|wikipedia)(?:\s+(?:website|site))?$/.test(text)) {
    const site = text.match(/(?:google|gmail|facebook|instagram|wikipedia)/)[0];
    const hosts = { google: 'www.google.com', gmail: 'mail.google.com', facebook: 'www.facebook.com', instagram: 'www.instagram.com', wikipedia: 'www.wikipedia.org' };
    return { action: 'browse', url: 'https://' + hosts[site] + '/' };
  }
  const urlMatch = text.match(/^(?:open|go to|take me to|navigate to|visit|browse to)\s+(?:the\s+)?(?:website\s+|site\s+)?(https?:\/\/[^\s]+|[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?)$/i);
  if (urlMatch) { const url = safeUrl(urlMatch[1]); return url ? { action: 'browse', url } : { action: 'invalid' }; }

  if (/^(?:show|check|get|tell me|what is|what's|whats)\s+(?:(?:my|the)\s+)?(?:pc|computer|system)\s+(?:status|health|info|information|performance|details)$|^(?:pc|computer|system)\s+(?:status|health|performance)$|^(?:how is|how's|what's happening on)\s+(?:my\s+)?(?:pc|computer)$|^what's happening$/.test(text)) return { action: 'status' };

  const launchMatch = text.match(/^(?:open|launch|start|run|bring up)\s+(?:(?:the|my)\s+)?(.+)$/);
  if (launchMatch) {
    const target = launchMatch[1].replace(/\s+(?:app|application|program|browser)$/i, '').trim();
    const apps = [
      [/^(?:chrome|google chrome)$/i, 'chrome'],
      [/^(?:microsoft edge|edge)$/i, 'edge'],
      [/^(?:browser|web browser)$/i, 'chrome'],
      [/^(?:calculator|calc)$/i, 'calculator'],
      [/^(?:notepad|text editor)$/i, 'notepad'],
      [/^(?:task manager|taskmgr|process manager)$/i, 'taskmgr']
    ];
    for (const [pattern, app] of apps) if (pattern.test(target)) return { action: 'launch', app };
  }
  const closeMatch = text.match(/^(?:close|quit|exit)\s+(?:(?:the|my)\s+)?(.+)$/);
  if (closeMatch) {
    const target = closeMatch[1].replace(/\s+(?:app|application|program|browser)$/i, '').trim();
    const apps = [
      [/^(?:chrome|google chrome)$/i, 'chrome'],
      [/^(?:microsoft edge|edge)$/i, 'edge'],
      [/^(?:calculator|calc)$/i, 'calculator'],
      [/^(?:notepad|text editor)$/i, 'notepad'],
      [/^(?:task manager|taskmgr|process manager)$/i, 'taskmgr']
    ];
    for (const [pattern, app] of apps) if (pattern.test(target)) return { action: 'close', app };
  }

  if (/^(?:lock|secure)\s+(?:(?:my|the)\s+)?(?:pc|computer|workstation|windows|screen)$|^lock (?:my )?(?:screen|workstation)$/.test(text)) return { action: 'lock' };
  if (/^(?:restart|reboot)\s+(?:(?:my|the)\s+)?(?:pc|computer|windows|machine)$/.test(text)) return { action: 'confirm', operation: 'restart' };
  if (/^(?:shut down|shutdown|turn off|power off)\s+(?:(?:my|the)\s+)?(?:pc|computer|windows|machine)$/.test(text)) return { action: 'confirm', operation: 'shutdown' };
  const confirm = text.match(/^(?:confirm|yes,? do it|proceed with)\s+(restart|reboot|shutdown|shut down)$/);
  if (confirm) return { action: 'power', operation: /restart|reboot/.test(confirm[1]) ? 'restart' : 'shutdown' };
  return { action: 'chat' };
}

async function askLocalModel(prompt) {
  const response = await fetch(new URL('/api/chat', OLLAMA_URL), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ model: OLLAMA_MODEL, stream: false, messages: [
      { role: 'system', content: 'You are the Your PC assistant. Help the owner operate their paired Windows PC. Be concise, ask one clarifying question when an instruction is ambiguous, and clearly say when a task is not supported. You cannot see the screen or inspect web pages unless a tool result is provided. Never claim an action was completed unless the system confirms it. Never output shell commands.' },
      { role: 'user', content: prompt }
    ], options: { temperature: 0.2, num_predict: 220 } })
  });
  if (!response.ok) throw new Error('Local AI returned HTTP ' + response.status);
  const data = await response.json();
  const answer = String(data.message?.content || data.response || '').trim();
  if (!answer) throw new Error('Local AI returned an empty response');
  return answer.slice(0, 3000);
}
async function openBrowser(url) {
  // Pass URL explicitly through the child environment; PowerShell -Command does not reliably populate $args here.
  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$p = Start-Process -FilePath 'chrome.exe' -ArgumentList @($env:YOURPC_BROWSER_URL) -PassThru -ErrorAction Stop; Start-Sleep -Milliseconds 300; $running = @(Get-Process -Name chrome -ErrorAction SilentlyContinue); if ($running.Count -eq 0 -and $p.HasExited -and $p.ExitCode -ne 0) { throw 'Google Chrome failed to open URL' }; 'CHROME_OPENED'"
  ], { windowsHide: true, timeout: 10000, maxBuffer: 8192, env: { ...process.env, YOURPC_BROWSER_URL: url } });
  if (!stdout.includes('CHROME_OPENED')) throw new Error('Could not verify Google Chrome opened the URL');
  return { success: true, url, verified: true };
}

const CHROME_SHORTCUTS = {
  previous: '+p', next: '+n', play: 'k', pause: 'k', 'play-pause': 'k',
  rewind: 'j', forward: 'l', mute: 'm', 'volume-up': '{UP}', 'volume-down': '{DOWN}', fullscreen: 'f',
  back: '%{LEFT}', forwardPage: '%{RIGHT}', refresh: '^{r}', stop: '{ESC}',
  'new-tab': '^{t}', 'next-tab': '^{TAB}', 'previous-tab': '^+{TAB}',
  'reopen-tab': '^+{t}', 'close-tab': '^{w}'
};

async function sendChromeShortcut(direction) {
  const key = CHROME_SHORTCUTS[direction];
  if (!key) throw new Error('Unsupported Chrome control');
  const script = "$chrome = Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending | Select-Object -First 1; if (-not $chrome) { throw 'Google Chrome is not running or has no open window'; }; $shell = New-Object -ComObject WScript.Shell; if (-not $shell.AppActivate([int]$chrome.Id)) { throw 'Could not activate Google Chrome'; }; Start-Sleep -Milliseconds 150; $shell.SendKeys('" + key + "');";
  await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10000, maxBuffer: 8192 });
  return { success: true, direction };
}

async function controlYouTubeVideo(direction) {
  return sendChromeShortcut(direction);
}

async function controlChrome(direction) {
  const shortcut = direction === 'forward' ? 'forwardPage' : direction;
  return sendChromeShortcut(shortcut);
}
export function splitSteps(prompt) {
  const value = stripPolite(normalize(prompt));
  const compound = value.match(/^(close|quit|exit)\s+(?:the\s+)?(microsoft\s+edge|edge|chrome|google chrome)\s+and\s+(microsoft\s+edge|edge|chrome|google chrome)$/i);
  if (compound) return [compound[1] + ' ' + compound[2], compound[1] + ' ' + compound[3]];
  // Do not split on the word "next": it is part of common video-navigation commands.
  return value.split(/\s+(?:and\s+then|then|after that)\s+|\s+and\s+(?=(?:open|launch|start|run|close|quit|exit|go to|visit|play|search|show|check|lock)\b)/i).map(s => s.trim()).filter(Boolean);
}

export async function handleAssistantRequest(prompt) {
  const steps = splitSteps(prompt);
  if (steps.length > 1) {
    if (steps.length > 5) return { text: 'Please send no more than five actions at a time.', success: false };
    const completed = [];
    for (let index = 0; index < steps.length; index++) {
      const intent = parseAssistantIntent(steps[index]);
      if (intent.action === 'chat' || intent.action === 'invalid') return { text: 'I completed ' + completed.length + ' step(s), but could not identify step ' + (index + 1) + ': "' + steps[index] + '". Please rephrase that step.', success: false };
      const result = await handleAssistantRequest(steps[index]);
      if (result.requiresConfirmation) return { ...result, text: (completed.length ? 'Completed: ' + completed.join('; ') + '. ' : '') + result.text };
      if (result.success === false) return { ...result, text: 'Stopped at step ' + (index + 1) + '. ' + result.text };
      completed.push(result.text);
    }
    return { text: 'Completed all ' + completed.length + ' steps. ' + completed.join(' '), success: true, action: 'sequence' };
  }
  const intent = parseAssistantIntent(prompt);
  if (intent.action === 'unsupported') return { text: intent.text, success: false, action: 'unsupported' };
  if (intent.action === 'invalid') return { text: 'Please enter a valid instruction of up to 1,200 characters.', success: false };
  try {
    if (intent.action === 'browse') { await openBrowser(intent.url); return { text: 'Opened ' + (intent.destination || intent.url) + ' in Chrome.', action: 'browse', success: true }; }
    if (intent.action === 'youtube-control') { await controlYouTubeVideo(intent.direction); const descriptions = { previous: 'previous video', next: 'next video', play: 'play/pause toggle', pause: 'play/pause toggle', 'play-pause': 'play/pause toggle', rewind: 'rewind 10 seconds', forward: 'forward 10 seconds', mute: 'mute toggle', fullscreen: 'fullscreen toggle' }; return { text: 'Sent the ' + (descriptions[intent.direction] || intent.direction) + ' shortcut to the active Chrome window. Make sure the YouTube player is focused.', action: 'youtube-control', success: true, data: { direction: intent.direction } }; }
    if (intent.action === 'browser-control') { await controlChrome(intent.direction); return { text: 'Sent the ' + intent.direction + ' command to the active Chrome window.', action: 'browser-control', success: true, data: { direction: intent.direction } }; }
    if (intent.action === 'launch') { await launchApplication(intent.app); return { text: 'Opened ' + intent.app + ' on your Windows PC.', action: 'launch', success: true }; }
    if (intent.action === 'close') { const result = await closeApplication(intent.app); return { text: result.alreadyClosed ? intent.app + ' was already closed.' : 'Closed ' + intent.app + ' and verified it is no longer running.', action: 'close', success: true, data: result }; }
    if (intent.action === 'status') {
      const metrics = await getSystemTelemetry(); const cpu = metrics.cpu?.usagePercent ?? 'unknown'; const ram = metrics.memory?.usagePercent ?? 'unknown'; const disk = metrics.disks?.[0];
      return { text: 'Your PC is online. CPU usage: ' + cpu + '%. RAM usage: ' + ram + '%.' + (disk ? ' ' + disk.drive + ' storage is ' + disk.usedPercent + '% used with ' + disk.freeGB + ' GB free.' : ''), action: 'status', success: true, data: metrics };
    }
    if (intent.action === 'lock') { await executePowerAction('lock', true); return { text: 'Your Windows workstation is being locked.', action: 'lock', success: true }; }
    if (intent.action === 'confirm') return { text: 'This will ' + intent.operation + ' Windows. Confirm only if you want to proceed.', requiresConfirmation: true, confirmationPrompt: 'confirm ' + intent.operation };
    if (intent.action === 'power') { await executePowerAction(intent.operation, true); return { text: 'Windows ' + intent.operation + ' has been requested.', action: intent.operation, success: true }; }
    return { text: await askLocalModel(normalize(prompt)), action: 'chat', success: true };
  } catch (error) { return { text: 'I could not complete that request: ' + String(error.message || error).slice(0, 400), success: false }; }
}
