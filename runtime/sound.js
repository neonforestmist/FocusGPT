// The worker is the only source of playback commands. No page gesture or
// website media permission is required for Chrome's AUDIO_PLAYBACK document.
const documentPath = 'runtime/audio.html';
const target = 'focusgpt-audio';
const cues = new Set(['alarm', 'lock', 'start', 'pause', 'finish', 'pet', 'button']);
let opening;
let generation = 0;

function existing() {
  return chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL(documentPath)],
  }).then(contexts => contexts.length > 0);
}

function ensureDocument() {
  if (!opening) {
    opening = (async () => {
      if (!await existing()) await chrome.offscreen.createDocument({
        url: documentPath, reasons: ['AUDIO_PLAYBACK'],
        justification: 'Play short FocusGPT cues, including off-task alerts before a webpage has been clicked.',
      });
    })().finally(() => { opening = null; });
  }
  return opening;
}

export async function playSound(cue, enabled = true) {
  if (!enabled || !cues.has(cue) || !chrome.offscreen) return;
  const requested = Date.now();
  const stamp = generation;
  try {
    await ensureDocument();
    if (stamp !== generation || Date.now() - requested > 1500) return;
    await chrome.runtime.sendMessage({ target, cue, requested });
  } catch { /* An unloading extension or closing offscreen document can drop a cue. */ }
}

export async function stopSound() {
  generation++;
  if (!chrome.offscreen) return;
  try {
    if (opening) await opening;
    if (await existing()) await chrome.runtime.sendMessage({ target, cue: 'stop' });
  } catch { /* A document already closed by Chrome is silent. */ }
}
