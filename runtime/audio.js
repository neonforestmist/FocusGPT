// Use one player. A distraction can interrupt a button or pet sound; a press
// during an alarm never buries it or joins a queue to play afterwards.
const sounds = {
  alarm:  { file: 'error_005', volume: .43, priority: 3, cooldown: 1200 },
  lock:   { file: 'error_003', volume: .47, priority: 4, cooldown: 1200 },
  start:  { file: 'confirmation_001', volume: .28, priority: 2, cooldown: 250 },
  pause:  { file: 'minimize_001', volume: .25, priority: 2, cooldown: 250 },
  finish: { file: 'confirmation_004', volume: .32, priority: 2, cooldown: 250 },
  pet:    { file: 'pluck_002', volume: .20, priority: 1, cooldown: 320 },
  button: { file: 'click_001', volume: .18, priority: 1, cooldown: 100 },
};
const player = document.querySelector('#cue');
const heard = new Map();
let priority = 0;
let playId = 0;

function stop() {
  playId++;
  priority = 0;
  player.pause();
  player.removeAttribute('src');
  player.load();
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.target !== 'focusgpt-audio' || sender.id !== chrome.runtime.id || sender.tab ||
      sender.url !== chrome.runtime.getURL('runtime/background.js')) return;
  if (message.cue === 'stop') { stop(); return; }
  if (!Object.hasOwn(sounds, message.cue) || !Number.isFinite(message.requested) || Date.now() - message.requested > 1500) return;
  const sound = sounds[message.cue];
  const now = performance.now();
  if (now - (heard.get(message.cue) ?? -Infinity) < sound.cooldown) return;
  if (priority > sound.priority || (priority === sound.priority && priority === 1)) return;
  const id = ++playId;
  heard.set(message.cue, now);
  priority = sound.priority;
  player.pause();
  player.src = chrome.runtime.getURL('assets/sounds/' + sound.file + '.ogg');
  player.volume = sound.volume;
  player.play().catch(() => { if (playId === id) priority = 0; });
});

player.addEventListener('ended', () => { if (player.ended) priority = 0; });
player.addEventListener('error', () => { if (player.error) priority = 0; });
