import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAssistantIntent, handleAssistantRequest, splitSteps } from '../apps/windows-agent/src/assistant.js';

test('assistant maps safe app launch requests to allow-listed applications', () => {
  assert.deepEqual(parseAssistantIntent('Open Chrome'), { action: 'launch', app: 'chrome' });
  assert.deepEqual(parseAssistantIntent('launch calculator'), { action: 'launch', app: 'calculator' });
});

test('assistant maps web search and validates browser URLs', () => {
  const search = parseAssistantIntent('search the web for weather in Lahore');
  assert.equal(search.action, 'browse');
  assert.match(search.url, /^https:\/\/www\.google\.com\/search\?q=/);
  assert.equal(parseAssistantIntent('open javascript:alert(1)').action, 'chat');
  assert.equal(parseAssistantIntent('visit example.com').url, 'https://example.com/');
});

test('dangerous power actions require a separate confirmation instruction', () => {
  assert.equal(parseAssistantIntent('shutdown my computer').action, 'confirm');
  assert.deepEqual(parseAssistantIntent('confirm shutdown'), { action: 'power', operation: 'shutdown' });
});

test('system status is recognized deterministically', () => {
  assert.equal(parseAssistantIntent('show my PC status').action, 'status');
});


test('assistant understands natural variations of safe commands', () => {
  assert.deepEqual(parseAssistantIntent('Can you start Google Chrome for me?'), { action: 'launch', app: 'chrome' });
  assert.deepEqual(parseAssistantIntent('Take me to YouTube'), { action: 'browse', url: 'https://www.youtube.com/' });
  assert.equal(parseAssistantIntent("What's happening on my PC?" ).action, 'status');
  assert.deepEqual(parseAssistantIntent('Please close Chrome'), { action: 'close', app: 'chrome' });
});

test('assistant accepts conversational voice phrasing and Microsoft Edge', () => {
  assert.deepEqual(parseAssistantIntent('Hey, could you please open Microsoft Edge for me?'), { action: 'launch', app: 'edge' });
  assert.deepEqual(parseAssistantIntent('I want you to start Google Chrome'), { action: 'launch', app: 'chrome' });
  assert.deepEqual(parseAssistantIntent('Please close Microsoft Edge'), { action: 'close', app: 'edge' });
});

test('assistant routes natural YouTube play requests to a relevant search', () => {
  const result = parseAssistantIntent('Please play the latest supercar cartoon on YouTube');
  assert.equal(result.action, 'browse');
  assert.match(result.url, /^https:\/\/www\.youtube\.com\/results\?search_query=/);
  assert.match(decodeURIComponent(result.url), /supercar/);
});

test('assistant preserves the complete YouTube topic in search requests', () => {
  const result = parseAssistantIntent('Please play the latest supercar cartoon on YouTube');
  assert.match(decodeURIComponent(result.url), /latest supercar cartoon/);
});

test('assistant routes next and previous YouTube video commands to Chrome controls', () => {
  assert.deepEqual(parseAssistantIntent('Play the next video on Google Chrome'), { action: 'youtube-control', direction: 'next' });
  assert.deepEqual(parseAssistantIntent('previous video on Google Chrome'), { action: 'youtube-control', direction: 'previous' });
  assert.deepEqual(parseAssistantIntent('play next video'), { action: 'youtube-control', direction: 'next' });
  assert.deepEqual(parseAssistantIntent('play current YouTube video on Google Chrome'), { action: 'youtube-control', direction: 'play' });
  assert.deepEqual(parseAssistantIntent('pause current YouTube video on Google Chrome'), { action: 'youtube-control', direction: 'pause' });
});

test('assistant maps YouTube seeking, mute, fullscreen, and explicit playback toggle', () => {
  assert.deepEqual(parseAssistantIntent('toggle YouTube playback'), { action: 'youtube-control', direction: 'play-pause' });
  assert.deepEqual(parseAssistantIntent('rewind YouTube video 10 seconds'), { action: 'youtube-control', direction: 'rewind' });
  assert.deepEqual(parseAssistantIntent('forward YouTube video 10 seconds'), { action: 'youtube-control', direction: 'forward' });
  assert.deepEqual(parseAssistantIntent('mute YouTube video'), { action: 'youtube-control', direction: 'mute' });
  assert.deepEqual(parseAssistantIntent('increase YouTube volume'), { action: 'youtube-control', direction: 'volume-up' });
  assert.deepEqual(parseAssistantIntent('decrease YouTube volume'), { action: 'youtube-control', direction: 'volume-down' });
  assert.deepEqual(parseAssistantIntent('toggle YouTube fullscreen'), { action: 'youtube-control', direction: 'fullscreen' });
});

test('assistant maps Chrome navigation and tab commands', () => {
  assert.deepEqual(parseAssistantIntent('go back in Chrome'), { action: 'browser-control', direction: 'back' });
  assert.deepEqual(parseAssistantIntent('go forward in Chrome'), { action: 'browser-control', direction: 'forward' });
  assert.deepEqual(parseAssistantIntent('refresh Chrome page'), { action: 'browser-control', direction: 'refresh' });
  assert.deepEqual(parseAssistantIntent('stop Chrome page loading'), { action: 'browser-control', direction: 'stop' });
  assert.deepEqual(parseAssistantIntent('open a new Chrome tab'), { action: 'browser-control', direction: 'new-tab' });
  assert.deepEqual(parseAssistantIntent('switch to next Chrome tab'), { action: 'browser-control', direction: 'next-tab' });
  assert.deepEqual(parseAssistantIntent('switch to previous Chrome tab'), { action: 'browser-control', direction: 'previous-tab' });
  assert.deepEqual(parseAssistantIntent('reopen the last closed Chrome tab'), { action: 'browser-control', direction: 'reopen-tab' });
  assert.deepEqual(parseAssistantIntent('close the current Chrome tab'), { action: 'browser-control', direction: 'close-tab' });
});

test('assistant does not split the word next out of video navigation commands', () => {
  assert.deepEqual(splitSteps('Play the next video on Google Chrome'), ['Play the next video on Google Chrome']);
});

test('assistant does not pretend it can select numbered video results', () => {
  assert.equal(parseAssistantIntent('play the first video').action, 'unsupported');
});
