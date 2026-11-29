// Only the reduced JPEG leaves this function. Raw captures and decoded bitmaps are never persisted.
export const visualPermission = { origins: ['<all_urls>'] };
export const maxImageChars = 350_000;

export function validVisualImage(value) {
  return typeof value === 'string' && value.length <= maxImageChars &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value);
}

function imageBlob(dataUrl) {
  const bytes = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  return new Blob([Uint8Array.from(bytes, c => c.charCodeAt(0))], { type: 'image/jpeg' });
}

export async function reduceCapture(raw) {
  const bitmap = await createImageBitmap(imageBlob(raw));
  try {
    const ratio = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * ratio)), Math.max(1, Math.round(bitmap.height * ratio)));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.62 });
    if (!jpeg.size || jpeg.size * 4 / 3 + 30 > maxImageChars) return null;
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    let encoded = '';
    for (let i = 0; i < bytes.length; i += 8192) encoded += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return 'data:image/jpeg;base64,' + btoa(encoded);
  } finally {
    bitmap.close();
  }
}

export async function captureForDecision(tab, stillCurrent, signal, api = chrome, reduce = reduceCapture) {
  try {
    // Split View could include another site's pixels; send text metadata for split tabs.
    if (!Number.isInteger(tab.windowId) || tab.incognito || tab.discarded || tab.splitViewId >= 0 || signal.aborted) return null;
    if (!await api.permissions.contains(visualPermission) || !await stillCurrent()) return null;
    if (signal.aborted) return null;
    const raw = await api.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 68 });
    if (signal.aborted || !await stillCurrent()) return null;
    const image = await reduce(raw);
    if (signal.aborted || !validVisualImage(image) || !await api.permissions.contains(visualPermission) || !await stillCurrent()) return null;
    return image;
  } catch {
    return null;
  }
}
