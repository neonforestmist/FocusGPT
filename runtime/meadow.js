import './petting.js';

// Position is shared with the on-page buddy as a fraction of available space.
export function mountMeadow(scene, actor, button, savePosition, sparkle) {
  let position = { x: 1, y: 1 };
  let drag = null;
  let skipClick = false;
  let lastSpark = 0;
  let skin = '';
  let lastVerdict = '';
  let accentTimer;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const drawing = button.querySelector('img');
  const tricks = new Map();
  const trick = document.createElement('span');
  trick.className = 'meadow-trick';
  trick.setAttribute('aria-hidden', 'true');
  button.append(trick);
  const effects = document.createElement('span');
  effects.className = 'pet-effects';
  effects.setAttribute('aria-hidden', 'true');
  button.append(effects);
  const petting = globalThis[Symbol.for('focusgpt.petting')].mount(effects, reduced);
  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

  function preloadTrick(name) {
    if (tricks.has(name)) return;
    const image = new Image();
    tricks.set(name, null);
    image.src = 'assets/buddies/' + name + '-trick.png';
    image.decode().then(() => {
      if (image.naturalWidth === 3 * image.naturalHeight) tricks.set(name, image);
    }).catch(() => {});
  }

  function stopAccent() {
    clearTimeout(accentTimer);
    delete button.dataset.accent;
    trick.hidden = true;
    for (const mote of button.querySelectorAll('.meadow-mote')) mote.remove();
  }

  function accent(event) {
    stopAccent();
    if (drag || reduced.matches || scene.classList.contains('tucked') || !actor.getClientRects().length) return;
    delete button.dataset.landing;
    const dance = tricks.get(skin);
    if (dance && (event === 'pet' || event === 'focused')) {
      trick.style.backgroundImage = 'url("' + dance.src + '")';
      trick.hidden = false;
    }
    // Flush the previous accent so two taps in close succession each get a fresh pose.
    void button.offsetWidth;
    button.dataset.accent = event;
    const count = event === 'pet' ? 0 : event === 'uncertain' ? 3 : 5;
    for (let index = 0; index < count; index++) {
      const mote = document.createElement('i');
      mote.className = 'meadow-mote';
      mote.setAttribute('aria-hidden', 'true');
      const angle = (-155 + (130 * index) / (count - 1)) * Math.PI / 180;
      const reach = 16 + Math.random() * 10;
      mote.style.setProperty('--origin-x', (50 + Math.cos(angle) * 30) + '%');
      mote.style.setProperty('--origin-y', (50 + Math.sin(angle) * 23) + '%');
      mote.style.setProperty('--travel-x', Math.cos(angle) * reach + 'px');
      mote.style.setProperty('--travel-y', Math.sin(angle) * reach + 'px');
      mote.style.animationDelay = (index % 3) * 50 + 'ms';
      button.append(mote);
    }
    accentTimer = setTimeout(stopAccent, 1060);
  }

  function setMood(nextSkin, mood, checkAt) {
    if (scene.classList.contains('tucked')) {
      releaseCarry(false);
      petting.reset();
      delete button.dataset.landing;
    }
    if (skin !== nextSkin) {
      stopAccent();
      petting.reset();
      skin = nextSkin;
      scene.dataset.buddy = skin;
      preloadTrick(skin);
    }
    if (scene.dataset.meadowMood !== mood) stopAccent();
    scene.dataset.meadowMood = mood;
    const hasVerdict = ['focused', 'distracted', 'uncertain'].includes(mood) && checkAt;
    const key = hasVerdict ? [skin, mood, checkAt].join('/') : '';
    if (key && key !== lastVerdict && Math.abs(Date.now() - checkAt) < 6000) accent(mood);
    lastVerdict = key;
  }
  trick.hidden = true;
  reduced.addEventListener('change', () => {
    petting.reset();
    if (reduced.matches) { stopAccent(); delete button.dataset.landing; }
  });

  function paint() {
    actor.style.setProperty('--buddy-x', position.x);
    actor.style.setProperty('--buddy-y', position.y);
    actor.dataset.align = position.x > 0.66 ? 'right' : position.x < 0.34 ? 'left' : 'center';
  }
  function sparkAtBuddy() {
    if (reduced.matches) return;
    const pet = button.getBoundingClientRect();
    const area = scene.getBoundingClientRect();
    if (!area.width || !area.height) return;
    const x = (pet.left + (0.2 + Math.random() * 0.6) * pet.width - area.left) / area.width;
    const y = (pet.top + (0.45 + Math.random() * 0.5) * pet.height - area.top) / area.height;
    sparkle(x * 100, y * 100);
  }
  function pickUp() {
    if (!drag || button.hasAttribute('data-dragging')) return;
    skipClick = true;
    clearTimeout(drag.hold);
    petting.reset();
    stopAccent();
    button.dataset.dragging = '';
    sparkAtBuddy();
    sparkAtBuddy();
  }
  function restSwing() {
    button.style.removeProperty('--carry-sway');
    button.style.removeProperty('--carry-trail');
  }
  function move(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) pickUp();
    drag.moved = true;
    if (!reduced.matches) {
      const dt = clamp(event.timeStamp - drag.sampleAt, 12, 90);
      button.style.setProperty('--carry-sway', clamp((event.clientX - drag.sampleX) / dt, -1.6, 1.6));
      button.style.setProperty('--carry-trail', clamp((drag.sampleY - event.clientY) / dt, -1.4, 1.4));
      clearTimeout(drag.still);
      drag.still = setTimeout(restSwing,110);
    }
    drag.sampleX = event.clientX;
    drag.sampleY = event.clientY;
    drag.sampleAt = event.timeStamp;
    position = {
      x: clamp(drag.start.x + dx / Math.max(1, scene.clientWidth - actor.offsetWidth - 32)),
      y: clamp(drag.start.y + dy / Math.max(1, scene.clientHeight - actor.offsetHeight - 24)),
    };
    paint();
    if (performance.now() - lastSpark > 70) {
      sparkAtBuddy();
      lastSpark = performance.now();
    }
  }
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || scene.classList.contains('tucked')) return;
    skipClick = false;
    delete button.dataset.landing;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, start: { ...position }, moved: false,
      sampleX: event.clientX, sampleY: event.clientY, sampleAt: event.timeStamp, hold: setTimeout(pickUp,140) };
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', move);
  function releaseCarry(land) {
    if (!drag) return;
    clearTimeout(drag.hold);
    clearTimeout(drag.still);
    if (land && !reduced.matches) {
      button.style.setProperty('--drop-from',getComputedStyle(drawing).transform);
      button.dataset.landing = '';
    }
    const pointer = drag.id;
    drag = null;
    delete button.dataset.dragging;
    restSwing();
    if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
  }
  function finish(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const moved = drag.moved;
    releaseCarry(skipClick && event.type === 'pointerup');
    if (moved) savePosition(position);
  }
  drawing.addEventListener('animationend', event => {
    if (event.animationName === 'meadow-land') delete button.dataset.landing;
  });
  button.addEventListener('pointerup', finish);
  button.addEventListener('pointercancel', finish);
  button.addEventListener('lostpointercapture', finish);
  button.addEventListener('keydown', (event) => {
    const deltas = {
      ArrowLeft: [-0.07, 0],
      ArrowRight: [0.07, 0],
      ArrowUp: [0, -0.12],
      ArrowDown: [0, 0.12],
    };
    if (event.key !== 'Home' && !Object.hasOwn(deltas, event.key)) return;
    event.preventDefault();
    const [dx, dy] = deltas[event.key] || [0, 0];
    position =
      event.key === 'Home' ? { x: 1, y: 1 } : { x: clamp(position.x + dx), y: clamp(position.y + dy) };
    paint();
    savePosition(position);
  });
  paint();
  return {
    setMood,
    celebrate() {
      accent('pet');
      petting.tap();
    },
    setPosition(next) {
      if (drag) return;
      position = next || { x: 1, y: 1 };
      paint();
    },
    suppressClick(event) {
      const skip = skipClick && event.detail > 0;
      skipClick = false;
      return skip;
    },
    sparkAtBuddy,
  };
}
