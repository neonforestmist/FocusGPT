(() => {
  'use strict';

  // Each tab has its own isolated JavaScript world. Re-injection during an
  // extension update or a session start should leave its existing buddy alone.
  const installed = Symbol.for('focusgpt.page-buddy');
  if (globalThis[installed]) return;
  globalThis[installed] = true;
  // An older content script can still observe the page after an extension
  // reload. Its repair observer reattaches any disconnected host. Adopting
  // those hosts into an offscreen document retires them without triggering
  // that repair, including duplicates left by previous reloads.
  const staleHosts = document.querySelectorAll('div#focusgpt-page-buddy[data-focusgpt-overlay]');
  if (staleHosts.length) {
    const retired = document.implementation.createHTMLDocument('');
    for (const stale of staleHosts) retired.body.append(stale);
  }

  const skins = { pip: 'Pip', miso: 'Miso', boba: 'Boba' };
  const routines = {
    pip: { idle: ['pounce', 'look', 'stretch'], focused: 'victory-spin', distracted: 'paw-stamp' },
    miso: { idle: ['spring', 'stretch', 'hop'], focused: 'double-jump', distracted: 'foot-tap' },
    boba: { idle: ['figure-eight', 'look', 'shimmer'], focused: 'sky-loop', distracted: 'shiver' }
  };
  const size = 98;
  const pocketSize = 44;
  const edge = 24;
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all: initial !important; position: fixed !important; inset: 0 auto auto 0 !important;
      width: 98px !important; height: 100px !important; z-index: 2147483647 !important;
      pointer-events: none !important; display: block !important; color-scheme: light !important;
      isolation: isolate !important;
      transform: translate3d(var(--focusgpt-x, 0px), var(--focusgpt-y, 0px), 0) !important; }
    *, *::before, *::after { box-sizing: border-box; }
    .stage { width: 100%; height: 100%; position: relative; font: 700 11px/1.35 ui-monospace, monospace;
      color: #292428; --ink: #292428; --paper: #fff9e7; --accent: #d2c4fb; direction: ltr; text-align: center; }
    button { box-sizing: border-box; -webkit-appearance: none; appearance: none;
      font: inherit; letter-spacing: normal; color: var(--ink); cursor: pointer; -webkit-tap-highlight-color: transparent; }
    button:focus-visible { outline: 3px solid #7056bb; outline-offset: 3px; }
    button[hidden], [hidden] { display: none !important; }
    .buddy { position: absolute; inset: 2px 0 0; width: 98px; height: 96px; display: flex;
      align-items: center; justify-content: flex-end; flex-direction: column; gap: 0; padding: 0 0 19px;
      background: transparent; border: 0; pointer-events: auto; touch-action: none;
      cursor: grab; user-select: none; outline-offset: -5px; border-radius: 16px; }
    .stage.dragging .buddy, .stage.dragging .show-tab { cursor: grabbing; }
    .nameplate { position: absolute; left: 50%; bottom: 2px; width: max-content; display: flex;
      transform: translateX(-50%); pointer-events: none; }
    .tuck-glove { position: absolute; top: 50%; left: calc(100% + 2px); transform: translateY(-50%);
      display: grid; place-items: center; width: 27px; height: 27px; padding: 3px; border: 1.5px solid var(--ink);
      border-radius: 7px; box-shadow: 1px 2px var(--ink); color: var(--ink); background: #ede3ff;
      opacity: 0; pointer-events: none; touch-action: manipulation; }
    .tuck-glove svg { width: 17px; height: 17px; }
    .stage:hover .tuck-glove, .stage:has(:focus-visible) .tuck-glove { opacity: 1; pointer-events: auto; }
    .tuck-glove:hover { background: #dbcbf7; }
    @media (hover: none), (any-pointer: coarse) {
      .tuck-glove { opacity: 1; pointer-events: auto; width: 34px; height: 34px; }
    }
    .stage[data-phase=diving] .tuck-glove, .stage.dragging .tuck-glove { visibility: hidden; }
    .stage[data-phase=tucked] .nameplate { display: none; }
    .pet-effects { position: absolute; inset: 0; pointer-events: none; }
    .pet-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .shadow { position: absolute; bottom: 15px; left: 24%; width: 52%; height: 7px;
      pointer-events: none; background: #32273e40; clip-path: polygon(10% 0,90% 0,90% 20%,100% 20%,100% 77%,89% 77%,89% 100%,10% 100%,10% 77%,0 77%,0 20%,10% 20%); }
    .motion { display: block; width: 78px; height: 75px; position: relative; transform-origin: 50% 90%; }
    .sprite { width: 100%; height: 100%; object-fit: contain; display: block; image-rendering: pixelated;
      pointer-events: none; -webkit-user-drag: none; transform-origin: 52% 92%;
      filter: drop-shadow(0 1px 0 #fff7da) drop-shadow(1px 0 0 #fff7da);
      animation: breathe 2.6s steps(3,end) infinite; }
    .tag, .show-tab { display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      min-height: 19px; white-space: nowrap; border: 1.5px solid var(--ink); border-radius: 8px; background: var(--paper);
      box-shadow: 1px 2px 0 var(--ink); padding: 0 7px; }
    .tag { pointer-events: none; font-size: 10px; }
    .show-tab { position: absolute; right: 0; bottom: 0; width: ${pocketSize}px; height: ${pocketSize}px; background: #ede7ff;
      padding: 7px; pointer-events: auto; touch-action: none; user-select: none; cursor: grab; }
    .show-tab svg { width: 25px; height: 25px; pointer-events: none; }
    .show-tab:hover { background: #dfd4fd; }
    .stage[data-angry=true] { --accent: #ffb9a9; }
    .stage[data-angry=true] .tag, .stage[data-angry=true] .show-tab { background: #ffe1cf; }
    .stage[data-angry=true] .sprite { animation: huff 1.6s steps(4,end) infinite;
      filter: drop-shadow(0 0 1px #fff0da) drop-shadow(0 0 3px #ff5548) drop-shadow(0 0 7px #e9443fa8); }
    .stage[data-angry=true] .show-tab { box-shadow: 1px 2px 0 var(--ink),0 0 7px #ec494bbd; }
    .stage[data-action=hop] .motion { animation: hop .72s steps(8,end); }
    .stage[data-action=look] .motion { animation: look 1.05s steps(4,end); }
    .stage[data-action=stretch] .motion { animation: stretch 1.12s steps(6,end); }
    .stage[data-skin=boba]:not([data-angry=true]) .sprite { animation: drift 2.5s ease-in-out infinite; }
    .stage[data-skin=miso]:not([data-angry=true]) .sprite { animation: ready 2.3s steps(4) infinite; }
    .stage[data-action=pounce] .motion { animation: pounce 1.1s steps(14,end); }
    .stage[data-action=spring] .motion { animation: spring .98s steps(12,end); }
    .stage[data-action=figure-eight] .motion { animation: figure-eight 1.9s ease-in-out; }
    .stage[data-action=shimmer] .motion { animation: shimmer 1.4s steps(8); }
    .stage[data-action=victory-spin] .motion { animation: victory-spin 1.25s steps(18,end); }
    .stage[data-action=double-jump] .motion { animation: double-jump 1.28s steps(18,end); }
    .stage[data-action=sky-loop] .motion { animation: sky-loop 1.28s ease-in-out; }
    .stage[data-action=paw-stamp] .motion { animation: paw-stamp .65s steps(8) 2; }
    .stage[data-action=foot-tap] .motion { animation: foot-tap .47s steps(7) 3; }
    .stage[data-action=shiver] .motion { animation: shiver .55s steps(9) 2; }
    .stage[data-action=puzzled] .motion { animation: look 1.05s steps(5); }
    .trick { display:none; position:absolute; inset:0; overflow:hidden; }
    .trick img { display:block; width:300%; height:100%; image-rendering:pixelated; }
    .stage[data-trick] .sprite { visibility:hidden; }
    .stage[data-trick] .trick { display:block; }
    .stage[data-trick] .trick img { animation:trick-frames .66s steps(1,end) 2; }
    .stage[data-phase=diving] .motion { animation: dive .55s cubic-bezier(.48,-.2,.75,.6) forwards; }
    .stage[data-phase=diving] .sprite { animation: none; }
    .stage[data-phase=diving] .tag { animation: closeTag .55s ease-in forwards; }
    .stage[data-phase=emerging] .motion { animation: emerge .46s steps(9,end); }
    .stage.dragging .motion { animation: none; transform-origin: 50% 24%;
      transform: translate(calc(-5px * var(--carry-sway,0)),calc(-9px + 4px * var(--carry-trail,0)))
        rotate(calc(17deg * var(--carry-sway,0))) scale(.94,1.07);
      transition: transform 155ms cubic-bezier(.2,.8,.34,1.12); }
    .stage.dragging .shadow { transform: scale(.7); opacity: .68; }
    .stage[data-landing] .motion { animation: carry-land 420ms ease-out both; }
    .stage.dragging .sprite, .stage[data-landing] .sprite { animation: none !important; }
    @keyframes carry-land {
      from { transform-origin: 50% 24%; transform: var(--drop-from,translateY(-9px)); }
      34% { transform-origin: 50% 93%; transform: translateY(1px) scale(1.13,.84); }
      61% { transform-origin: 50% 93%; transform: translateY(-4px) scale(.97,1.045); }
      83% { transform-origin: 50% 93%; transform: scale(1.035,.976); }
      to { transform-origin: 50% 93%; transform: none; }
    }
    .bubble { position: absolute; right: 5px; bottom: 101px; max-width: min(160px, 85vw); width: max-content;
      background: #fff7df; border: 1.5px solid var(--ink); border-radius: 10px 10px 3px 10px;
      box-shadow: 2px 2px 0 var(--ink); padding: 5px 8px; pointer-events: none; overflow-wrap: anywhere; }
    .stage.left .bubble { right: auto; left: 5px; }
    .stage.top .bubble { bottom: auto; top: 102px; border-radius: 4px 10px 10px 10px; }
    .spark { position: absolute; width: 13px; height: 13px; pointer-events: none; background: var(--color);
      clip-path: polygon(41% 0,59% 0,59% 29%,72% 29%,72% 41%,100% 41%,100% 59%,72% 59%,72% 72%,59% 72%,59% 100%,41% 100%,41% 72%,28% 72%,28% 59%,0 59%,0 41%,28% 41%,28% 29%,41% 29%);
      animation: scatter .62s steps(9,end) forwards; }
    @keyframes breathe { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2px) scale(1.015,.98); } }
    @keyframes huff { 0%, 78%, 100% { transform: none; } 80%, 90% { transform: translateX(2px) rotate(2deg); } 85%, 95% { transform: translateX(-2px) rotate(-2deg); } }
    @keyframes hop { 0%,100% { transform: none; } 20% { transform: scale(1.12,.9); } 50% { transform: translateY(-11px) rotate(-4deg); } 80% { transform: scale(1.06,.95); } }
    @keyframes look { 0%,100% { transform: none; } 32%,72% { transform: translateX(-3px) rotate(-7deg); } }
    @keyframes stretch { 0%,100% { transform: none; } 32%,65% { transform: scale(.94,1.08) rotate(3deg); } }
    @keyframes dive { 0% { transform: none; } 27% { transform: translate(-5px,-12px) rotate(-12deg); } 70% { transform: translate(2px,10px) rotate(35deg) scale(.76); } 100% { transform: translate(6px,23px) rotate(68deg) scale(.05); opacity: 0; } }
    @keyframes closeTag { 55% { transform: scaleX(1.08); } 85% { transform: scaleX(.82); } }
    @keyframes emerge { 0% { transform: translateY(14px) scale(.12); } 70% { transform: translateY(-8px) scale(1.05); } 100% { transform: none; } }
    @keyframes ready { 0%,65%,100% { transform:none; } 78% { transform:scale(1.06,.92); } 92% { transform:translateY(-2px) scale(.97,1.03); } }
    @keyframes drift { 0%,100% { transform:translateY(0) rotate(-2deg); } 50% { transform:translateY(-6px) rotate(3deg); } }
    @keyframes pounce { 0%,100% { transform:none; } 22% { transform:translateX(-7px) scale(1.12,.78) rotate(-6deg); } 54% { transform:translate(13px,-19px) scale(.93,1.08) rotate(8deg); } 78% { transform:translateX(7px) scale(1.09,.88); } }
    @keyframes spring { 0%,100% { transform:none; } 20% { transform:scale(1.24,.66); } 42% { transform:translateY(-26px) scale(.8,1.2); } 68% { transform:translateY(-16px) rotate(6deg); } 86% { transform:scale(1.18,.78); } }
    @keyframes figure-eight { 0%,100% { transform:none; } 23% { transform:translate(-9px,-9px) rotate(-11deg); } 52% { transform:translate(0,-4px); } 76% { transform:translate(9px,-15px) rotate(11deg); } }
    @keyframes shimmer { 35% { transform:rotate(-5deg) scale(.93,1.09); opacity:.65; } 70% { transform:rotate(5deg) scale(1.07,.96); } }
    @keyframes victory-spin { 0%,100% { transform:none; } 18% { transform:scale(1.15,.8); } 50% { transform:translateY(-24px) rotate(-18deg) scaleX(-1); } 75% { transform:translateY(-8px) rotate(8deg); } 87% { transform:scale(1.14,.86); } }
    @keyframes double-jump { 0%,100% { transform:none; } 12%,53%,91% { transform:scale(1.17,.8); } 32% { transform:translate(-6px,-18px) rotate(-6deg); } 74% { transform:translate(7px,-29px) rotate(9deg); } }
    @keyframes sky-loop { 0%,100% { transform:none; } 27% { transform:translate(10px,-9px) rotate(40deg); } 60% { transform:translate(-5px,-23px) rotate(285deg); } 87% { transform:translateY(-5px) rotate(355deg); } }
    @keyframes paw-stamp { 15%,78% { transform:rotate(-8deg) translateY(-4px); } 42%,92% { transform:rotate(5deg) scale(1.12,.87); } }
    @keyframes foot-tap { 20% { transform:scale(1.19,.79) rotate(-4deg); } 48% { transform:translate(2px,-5px) rotate(6deg); } 77% { transform:scale(1.07,.91); } }
    @keyframes shiver { 20%,64% { transform:translate(-4px,-3px) rotate(-10deg); } 40%,85% { transform:translate(4px,-3px) rotate(10deg); } }
    @keyframes trick-frames { 0%,100% { transform:none; } 23%,79% { transform:translateX(-33.3333%); } 46% { transform:translateX(-66.6667%); } }
    .pause-screen { position:fixed; inset:0; width:100%; height:100%; max-width:none; max-height:none;
      border:0; padding:0; margin:0; color:#30223c; background:#b5abc7; pointer-events:auto;
      overscroll-behavior:contain; overflow:auto; text-align:center; direction:ltr; font:500 16px/1.4 system-ui,sans-serif; }
    .pause-screen::backdrop { background:#302e48; }
    .pause-screen:not([open]) { display:none; }
    .garden { min-height:100%; position:relative; display:grid; place-items:center; isolation:isolate;
      padding:74px 16px 38px; background:#b5abc7 linear-gradient(#bec4e2,#cdbbd9 58%,#95b58d); }
    .garden-art { position:absolute; inset:0; z-index:-2; width:100%; height:100%;
      object-fit:cover; object-position:50% 56%; image-rendering:pixelated; pointer-events:none; }
    .garden::after { content:''; position:absolute; inset:0; z-index:-1; pointer-events:none;
      background:linear-gradient(180deg,#1b23432b,transparent 27%,transparent 73%,#172d3a38); }
    .garden-brand { position:absolute; top:clamp(13px,3vw,32px); left:clamp(13px,3vw,36px);
      display:inline-flex; align-items:center; gap:8px; padding:6px 11px; border:2px solid #362c43; border-radius:5px;
      background:#fff9e8; box-shadow:2px 3px 0 #362c43; font:700 18px/1.15 'FocusGPT Pixel',ui-monospace,monospace; }
    .garden-brand svg { width:19px;height:19px; }
    .encounter { display:grid; justify-items:center; width:min(410px,100%); }
    .guard { display:grid; place-items:end center; position:relative; width:160px; height:145px;
      margin-bottom:15px; isolation:isolate; }
    .guard::after { content:''; position:absolute; z-index:-1; bottom:1px; left:26%; width:48%; height:10px;
      background:#31223c56; clip-path:polygon(12% 0,88% 0,88% 22%,100% 22%,100% 76%,88% 76%,88% 100%,12% 100%,12% 76%,0 76%,0 22%,12% 22%); }
    .guard img { display:block; width:144px; height:144px; object-fit:contain; image-rendering:pixelated;
      transform-origin:center 89%; filter:drop-shadow(1px 1px 0 #fff6d9) drop-shadow(0 0 4px #ff584b) drop-shadow(0 0 10px #dd383899); }
    .pause-screen[data-skin=pip] .guard img { animation:guard-cat 3.1s steps(7) infinite; }
    .pause-screen[data-skin=miso] .guard img { animation:guard-frog 2.6s steps(9) infinite; }
    .pause-screen[data-skin=boba] .guard img { animation:drift 2.1s ease-in-out infinite; }
    .pause-card { width:100%; padding:21px clamp(15px,4vw,32px) 19px; border:3px solid #382d40;
      background:#fffbee; box-shadow:inset 0 0 0 3px #e7decf,4px 5px 0 #382d40; border-radius:9px; }
    .pause-heading { margin:0; font:700 clamp(27px,4.5vw,38px)/1.08 'FocusGPT Pixel',ui-monospace,monospace; letter-spacing:-.03em; }
    .pause-heading:focus { outline:none; }
    .lock-line { margin:10px 0 19px; color:#51435a; font-size:15px; line-height:1.45; overflow-wrap:anywhere; }
    .choices { display:grid; gap:9px; justify-items:center; }
    .choices button { pointer-events:auto; min-height:43px; max-width:100%; padding:8px 13px; color:#33283d;
      font:650 14px/1.35 system-ui,sans-serif; touch-action:manipulation; overflow-wrap:anywhere; }
    .choices .leave-tab { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-width:min(220px,100%);
      background:#cebbf4; border:2px solid #382d40; border-radius:6px; box-shadow:2px 3px 0 #382d40; }
    .leave-tab svg { width:15px; height:15px; }
    .choices .leave-tab:hover { background:#dbc9ff; }
    .choices .leave-tab:active { transform:translate(1px,2px); box-shadow:1px 1px 0 #382d40; }
    .choices .bypass { background:transparent; border:0; min-height:34px; color:#5c426f; text-decoration:underline;
      text-decoration-thickness:1px; text-underline-offset:3px; }
    .choices button:disabled { cursor:wait; opacity:.65; }
    .lock-error { margin:9px 0 0; color:#792a28; font-size:13px; }
    @keyframes guard-cat { 0%,75%,100%{transform:none} 81%,94%{transform:rotate(-5deg) translateY(-3px)} 87%{transform:scale(1.05,.94)} }
    @keyframes guard-frog { 0%,63%,100%{transform:none} 72%,92%{transform:scale(1.12,.86)} 82%{transform:translateY(-8px) scale(.94,1.05)} }
    @media (max-height:540px) { .garden { padding:49px 15px 15px; } .guard { height:80px; margin-bottom:8px; } .guard img { height:82px; width:82px; }
      .pause-card { padding:13px 16px 11px; } .lock-line { margin:6px 0 11px; } }
    @media (max-width:300px) { .garden { padding-inline:10px; } .choices button { font-size:13px; } .guard { width:100px; } }
    @keyframes scatter { from { transform: translate(0,0) scale(.7); opacity: 1; } 35% { opacity: 1; } to { transform: translate(var(--dx),var(--dy)) scale(.16); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .stage *, .stage *::before, .stage *::after, .pause-screen * { animation: none !important; }
      .stage.dragging .motion, .stage.dragging .shadow { transform: none; transition: none; }
    }
  `);

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let petReducedMotion = reduceMotion.matches;
  const viewport = window.visualViewport;
  let host, stage, buddy, motion, sprite, tagName, tuckGlove, showTab, bubble, trick;
  let petting, petStatus, petBounce, petTimer;
  let lastPetSound = -Infinity;
  let pauseScreen, closeButton, bypassButton, lockMessage, lockTitle, guard, lockError;
  let activeLock, previousFocus, fontRequested;
  let session, position, drag, idleTimer, phaseTimer, keyTimer, trickTimer;
  const decodedTricks = new Map();
  let left = 0, top = 0, suppressClick = false, lastSpark = 0;
  let lastAction = 0;
  const pageChanges = new MutationObserver(() => {
    // Page builders sometimes replace the root's children during navigation.
    if (!host) return;
    if (!chrome.runtime?.id || host.ownerDocument !== document) { remove(); return; }
    if (!host.isConnected && document.documentElement) document.documentElement.append(host);
  });

  async function send(type, fields = {}) {
    try { return await chrome.runtime.sendMessage({ type, ...fields }); }
    catch { return null; }
  }

  function bounds() {
    // The pocket sits at the host's bottom right. Clamp the visible control
    // to the page margins so it can still reach every edge when tucked.
    const tucked = stage?.dataset.phase === 'tucked';
    const width = tucked ? pocketSize : size;
    const height = tucked ? pocketSize : 100;
    const freeX = Math.max(0, (viewport?.width ?? innerWidth) - width);
    const freeY = Math.max(0, (viewport?.height ?? innerHeight) - height);
    const insetX = Math.min(edge, freeX / 2);
    const insetY = Math.min(edge, freeY / 2);
    return {
      left: (viewport?.offsetLeft ?? 0) + insetX - (size - width),
      top: (viewport?.offsetTop ?? 0) + insetY - (100 - height),
      x: freeX - 2 * insetX, y: freeY - 2 * insetY
    };
  }

  function place(next = position) {
    if (!host) return;
    const limit = bounds();
    left = limit.left + Math.round((next?.x ?? 1) * limit.x);
    top = limit.top + Math.round((next?.y ?? 1) * limit.y);
    // Keep the transform in the shadow stylesheet. Its !important host reset
    // outranks outer inline styles for ordinary CSS properties in Chrome.
    host.style.setProperty('--focusgpt-x', left + 'px', 'important');
    host.style.setProperty('--focusgpt-y', top + 'px', 'important');
    stage.style.setProperty('--page-x', left + 'px');
    stage.style.setProperty('--page-y', top + 'px');
    stage.classList.toggle('left', left < 70);
    stage.classList.toggle('top', top < 65);
  }

  function move(x, y) {
    const limit = bounds();
    position = {
      x: limit.x ? clamp((x - limit.left) / limit.x, 0, 1) : 0,
      y: limit.y ? clamp((y - limit.top) / limit.y, 0, 1) : 0
    };
    place();
  }

  function spark(x, y) {
    if (reduceMotion.matches || !stage) return;
    const dot = document.createElement('span');
    dot.className = 'spark';
    dot.setAttribute('aria-hidden', 'true');
    const colors = ['#b29bee', '#ffc557', '#f39eb8'];
    dot.style.setProperty('--color', colors[Math.floor(Math.random() * colors.length)]);
    dot.style.setProperty('--dx', `${(Math.random() - .5) * 45}px`);
    dot.style.setProperty('--dy', `${-12 - Math.random() * 26}px`);
    // A sparkle stays where it was shed as the buddy moves past it.
    dot.style.left = `calc(${left + x}px - var(--page-x))`;
    dot.style.top = `calc(${top + y}px - var(--page-y))`;
    stage.append(dot);
    setTimeout(() => dot.remove(), 680);
  }

  function sparkleBurst() {
    for (let index = 0; index < 7; index++) {
      spark(15 + Math.random() * 58, 24 + Math.random() * 45);
    }
  }

  function scheduleIdle() {
    clearTimeout(idleTimer);
    if (!session || session.tucked || session.locked || document.hidden || reduceMotion.matches) return;
    idleTimer = setTimeout(() => {
      if (host && !drag && session.mood !== 'angry') {
        const actions = routines[session.skin].idle;
        stage.dataset.action = actions[lastAction++ % actions.length];
        if (!['look', 'stretch'].includes(stage.dataset.action)) {
          spark(72, 41);
          spark(17, 53);
        }
      }
      scheduleIdle();
    }, 5500 + Math.random() * 5500);
  }

  function restoreFocus(button) {
    button.focus({ preventScroll: true });
  }

  function showPose() {
    const pose = stage.dataset.phase === 'diving' ? 'dive' : session.mood === 'angry' ? 'angry' : 'idle';
    const url = chrome.runtime.getURL(`assets/buddies/${session.skin}-${pose}.png`);
    if (sprite.src !== url) sprite.src = url;
  }

  function clearTrick() {
    clearTimeout(trickTimer);
    if (stage) delete stage.dataset.trick;
  }

  function clearPet() {
    clearTimeout(petTimer);
    petReducedMotion = reduceMotion.matches;
    petting?.reset();
    petBounce?.cancel();
    petBounce = null;
    if (stage) delete stage.dataset.petLevel;
    if (petStatus?.textContent) petStatus.textContent = '';
  }

  function petBuddy(trusted) {
    if (!session || session.tucked || session.locked || drag) return;
    const now = performance.now();
    if (trusted && session.soundEnabled !== false && now - lastPetSound >= 320) {
      lastPetSound = now;
      void send('SFX', {cue:'pet'});
    }
    if (petReducedMotion !== reduceMotion.matches) clearPet();
    clearTimeout(petTimer);
    clearTrick();
    delete stage.dataset.landing;
    delete stage.dataset.action;
    const level = petting.tap();
    stage.dataset.petLevel = String(level);
    const name = skins[session.skin];
    const message = level === 3 ? `A rainbow for ${name}!` : level === 2 ? `Confetti for ${name}!` :
      { pip: 'Pip purrs.', miso: 'Miso chirps.', boba: 'Boba glows.' }[session.skin];
    if (petStatus.textContent !== message) petStatus.textContent = message;
    if (!reduceMotion.matches) {
      const from = getComputedStyle(motion).transform;
      petBounce?.cancel();
      const tilt = { pip: -6, miso: 3, boba: 8 }[session.skin];
      petBounce = motion.animate([
        { transform: from },
        { transform: 'translateY(1px) scale(1.09,.89)', offset: .15 },
        { transform: `translateY(-${7 + 4 * level}px) rotate(${tilt}deg) scale(.97,1.06)`, offset: .45 },
        { transform: 'scale(1.055,.94)', offset: .79 },
        { transform: 'none' },
      ], { id: 'focusgpt-pet', duration: 400, easing: 'ease-in-out' });
    }
    petTimer = setTimeout(clearPet, 1500);
    scheduleIdle();
  }

  async function celebrate(skin, checkAt) {
    const url = chrome.runtime.getURL(`assets/buddies/${skin}-trick.png`);
    if (!decodedTricks.has(skin)) {
      const sheet = new Image();
      sheet.src = url;
      decodedTricks.set(skin, sheet.decode().then(() => sheet.naturalWidth === 3 * sheet.naturalHeight, () => false));
    }
    if (!await decodedTricks.get(skin) || !stage || session?.skin !== skin || session.checkAt !== checkAt ||
        session.verdict !== 'focused' || session.tucked || session.locked || drag || reduceMotion.matches) return;
    trick.src = url;
    stage.dataset.trick = '';
    trickTimer = setTimeout(clearTrick, 1320);
  }

  function verdictMotion(state) {
    if (!state.announce || !state.verdict || state.tucked || state.locked || drag || document.hidden || reduceMotion.matches) return;
    delete stage.dataset.landing;
    const routine = routines[session.skin];
    stage.dataset.action = routine[state.verdict] || 'puzzled';
    sparkleBurst();
    if (state.verdict === 'focused') void celebrate(session.skin, state.checkAt);
    scheduleIdle();
  }

  function showTucked(next, animate) {
    const transition = animate && !reduceMotion.matches;
    clearTimeout(phaseTimer);
    clearPet();
    releaseCarry(false);
    delete stage.dataset.landing;
    const shadow = stage.getRootNode();
    const focused = [showTab, buddy, tuckGlove].includes(shadow.activeElement);
    delete stage.dataset.action;
    bubble.hidden = true;
    if (next && transition) {
      stage.dataset.phase = 'diving';
      showPose();
      sparkleBurst();
      phaseTimer = setTimeout(() => {
        buddy.hidden = true;
        showTab.hidden = false;
        stage.dataset.phase = 'tucked';
        place();
        if (focused) restoreFocus(showTab);
      }, 550);
    } else {
      buddy.hidden = next;
      showTab.hidden = !next;
      stage.dataset.phase = next ? 'tucked' : transition ? 'emerging' : 'visible';
      place();
      showPose();
      if (focused) restoreFocus(next ? showTab : buddy);
      if (!next && transition) {
        sparkleBurst();
        phaseTimer = setTimeout(() => { stage.dataset.phase = 'visible'; }, 470);
      }
    }
    scheduleIdle();
  }

  function setTucked(value) {
    if (!session || session.tucked === value) return;
    void send('TUCK', { tucked: value }).then(reply => {
      if (reply?.ok && reply.state) render(reply.state);
    });
  }

  function startDrag(event) {
    const control = event.currentTarget;
    if (event.button !== 0 || !event.isPrimary || drag || !session || session.locked || (control === showTab) !== Boolean(session.tucked)) return;
    delete stage.dataset.landing;
    drag = { id: event.pointerId, control, x: event.clientX, y: event.clientY, left, top, moved: false,
      sampleX: event.clientX, sampleY: event.clientY, sampleAt: event.timeStamp };
    if (control === buddy) drag.hold = setTimeout(pickUp,140);
    suppressClick = false;
    control.setPointerCapture(event.pointerId);
  }

  function pickUp() {
    if (!drag || stage.classList.contains('dragging')) return;
    suppressClick = true;
    clearTimeout(drag.hold);
    stage.classList.add('dragging');
    if (drag.control === showTab) return;
    clearPet();
    clearTrick();
    delete stage.dataset.action;
    spark(24,39);
    spark(71,48);
  }

  function updateDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) pickUp();
    drag.moved = true;
    move(drag.left + dx, drag.top + dy);
    if (drag.control === showTab) return;
    if (!reduceMotion.matches) {
      const dt = clamp(event.timeStamp - drag.sampleAt, 12, 90);
      stage.style.setProperty('--carry-sway', clamp((event.clientX - drag.sampleX) / dt,-1.6,1.6));
      stage.style.setProperty('--carry-trail', clamp((drag.sampleY - event.clientY) / dt,-1.4,1.4));
      clearTimeout(drag.still);
      drag.still = setTimeout(restSwing, 110);
    }
    drag.sampleX = event.clientX;
    drag.sampleY = event.clientY;
    drag.sampleAt = event.timeStamp;
    if (performance.now() - lastSpark > 65) {
      spark(30 + Math.random() * 28, 44 + Math.random() * 16);
      lastSpark = performance.now();
    }
  }

  function restSwing() {
    stage.style.removeProperty('--carry-sway');
    stage.style.removeProperty('--carry-trail');
  }

  function releaseCarry(land) {
    if (!drag) return;
    clearTimeout(drag.hold);
    clearTimeout(drag.still);
    const { control, id } = drag;
    if (control === buddy && land && !reduceMotion.matches) {
      stage.style.setProperty('--drop-from', getComputedStyle(motion).transform);
      stage.dataset.landing = '';
    }
    drag = null;
    stage.classList.remove('dragging');
    restSwing();
    if (control.hasPointerCapture(id)) control.releasePointerCapture(id);
  }

  function finishDrag(event) {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) void send('POSITION', { position });
    releaseCarry(suppressClick && event.type === 'pointerup');
  }

  function onKeys(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Home') {
      event.preventDefault();
      clearTimeout(keyTimer);
      keyTimer = null;
      position = { x: 1, y: 1 };
      place();
      void send('POSITION', { position });
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setTucked(true);
      return;
    }
    const shifts = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (!Object.hasOwn(shifts, event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 32 : 12;
    const [x, y] = shifts[event.key];
    move(left + x * step, top + y * step);
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => {
      keyTimer = null;
      void send('POSITION', { position });
    }, 120);
  }

  function trapKeys(event) {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); return; }
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const focused = pauseScreen.getRootNode().activeElement;
    const next = focused === closeButton ? bypassButton : focused === bypassButton ? closeButton
      : event.shiftKey ? bypassButton : closeButton;
    if (!next.disabled) restoreFocus(next);
  }

  async function lockAction(event, type) {
    if (!event.isTrusted || !activeLock || !pauseScreen?.open || closeButton.disabled) return;
    const request = activeLock;
    closeButton.disabled = bypassButton.disabled = true;
    const reply = await send(type, { lockToken: request.token, sessionId: request.sessionId });
    if (activeLock !== request) return;
    if (reply?.ok && reply.state) render(reply.state);
    if (activeLock !== request) return;
    closeButton.disabled = bypassButton.disabled = false;
    if (!reply?.ok) {
      lockError.hidden = false;
      lockError.textContent = 'This tab changed. Try again once the screen updates.';
    }
    refresh();
  }

  function closeLock(restore = true) {
    if (!activeLock) return;
    activeLock = null;
    if (pauseScreen.open) pauseScreen.close();
    stage.hidden = false;
    const target = previousFocus;
    previousFocus = null;
    if (restore && target?.isConnected && document.activeElement !== target) target.focus({ preventScroll:true });
    if (host?.isConnected && host.ownerDocument === document) onFullscreen();
    scheduleIdle();
  }

  function syncLock(state) {
    if (!state.locked || !state.lockToken || !state.sessionId) { closeLock(); return; }
    pauseScreen.dataset.skin = session.skin;
    const source = chrome.runtime.getURL(`assets/buddies/${session.skin}-angry.png`);
    if (guard.src !== source) guard.src = source;
    guard.alt = skins[session.skin];
    lockMessage.textContent = state.reaction || `${skins[session.skin]} thinks this page is pulling you away from your task.`;
    if (activeLock?.token === state.lockToken && activeLock.sessionId === state.sessionId && pauseScreen.open) return;
    if (!pauseScreen.open) {
      previousFocus = document.activeElement === host ? stage.getRootNode().activeElement : document.activeElement;
      if (host.matches(':popover-open')) host.hidePopover();
      host.removeAttribute('popover');
      stage.hidden = true;
      pauseScreen.querySelector('.garden-art').src = chrome.runtime.getURL('assets/lock-garden.webp');
      if (!fontRequested) {
        fontRequested = true;
        const face = new FontFace('FocusGPT Pixel', `url("${chrome.runtime.getURL('assets/fonts/pixelify.woff2')}")`, {weight:'400 700'});
        void face.load().then(loaded => document.fonts.add(loaded)).catch(() => {});
      }
      pauseScreen.showModal();
      restoreFocus(lockTitle);
    }
    activeLock = { token:state.lockToken, sessionId:state.sessionId, url:location.href };
    closeButton.disabled = bypassButton.disabled = false;
    lockError.hidden = true;
    clearTrick();
    clearTimeout(idleTimer);
  }

  function onNavigation() {
    if (activeLock && activeLock.url !== location.href) { closeLock(false); refresh(); }
  }

  function build() {
    host = document.createElement('div');
    host.id = 'focusgpt-page-buddy';
    host.dataset.focusgptOverlay = '';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.adoptedStyleSheets = [styles];
    // Only static extension-owned markup is parsed. Page titles, tasks and
    // provider output never enter the shadow tree as HTML.
    shadow.innerHTML = `<div class="stage">
      <button type="button" class="buddy">
        <span class="shadow"></span><span class="motion"><img class="sprite" alt="" draggable="false"><span class="trick" aria-hidden="true"><img alt="" draggable="false"></span></span>
      </button>
      <div class="pet-effects" aria-hidden="true"></div>
      <div class="nameplate"><span class="tag"></span>
        <button type="button" class="tuck-glove">
          <svg viewBox="0 0 16 17" fill="none" shape-rendering="crispEdges" aria-hidden="true" focusable="false">
            <path d="M5 9V4h2V2h2v2h2V3h2v2h2v6h-1v2h-2v2H6v-2H4v-2H2V8h2z" fill="#fff9e9" stroke="currentColor" stroke-width="1.25"/>
            <path d="M7 4v4m2-4v4m2-3v4M6 13h6" stroke="currentColor"/>
          </svg>
        </button>
      </div>
      <span class="pet-status" role="status" aria-live="polite" aria-atomic="true"></span>
      <button type="button" class="show-tab" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 8v5h12V8h-2V6H4v2H2Z" fill="#aa9ad1" stroke="currentColor"/><path d="M5 6V3l3 2 3-2v3M3 9h10" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>
      <div class="bubble" role="status" aria-live="polite" hidden></div>
    </div>
    <dialog class="pause-screen" aria-labelledby="focus-pause-title" aria-describedby="focus-pause-message">
      <div class="garden">
        <img class="garden-art" alt="" draggable="false">
        <div class="garden-brand">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M6 9V5h2V3h4v2h2v4" stroke="currentColor" stroke-width="2"/><path d="M3 8h14v9H3z" fill="#cdbaf2" stroke="currentColor" stroke-width="2"/><path d="M10 11v3" stroke="currentColor" stroke-width="2"/></svg>
          FocusGPT
        </div>
        <div class="encounter">
          <div class="guard"><img class="guard-sprite" alt="" draggable="false"></div>
          <section class="pause-card">
            <h2 class="pause-heading" id="focus-pause-title" tabindex="-1">Tab paused</h2>
            <p class="lock-line" id="focus-pause-message"></p>
            <div class="choices">
              <button type="button" class="leave-tab"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>Close this tab</button>
              <button type="button" class="bypass">Got it wrong? Press here to bypass</button>
            </div>
            <p class="lock-error" role="status" hidden></p>
          </section>
        </div>
      </div>
    </dialog>`;
    stage = shadow.querySelector('.stage');
    buddy = shadow.querySelector('.buddy');
    motion = shadow.querySelector('.motion');
    sprite = shadow.querySelector('.sprite');
    trick = shadow.querySelector('.trick img');
    tagName = shadow.querySelector('.tag');
    tuckGlove = shadow.querySelector('.tuck-glove');
    petStatus = shadow.querySelector('.pet-status');
    petting = globalThis[Symbol.for('focusgpt.petting')].mount(shadow.querySelector('.pet-effects'), reduceMotion);
    showTab = shadow.querySelector('.show-tab');
    bubble = shadow.querySelector('.bubble');
    pauseScreen = shadow.querySelector('.pause-screen');
    closeButton = shadow.querySelector('.leave-tab');
    bypassButton = shadow.querySelector('.bypass');
    lockMessage = shadow.querySelector('.lock-line');
    lockTitle = shadow.querySelector('.pause-heading');
    guard = shadow.querySelector('.guard-sprite');
    lockError = shadow.querySelector('.lock-error');
    pauseScreen.addEventListener('cancel', event => event.preventDefault());
    pauseScreen.addEventListener('keydown', trapKeys);
    for (const type of ['keyup','keypress','click','pointerdown','pointerup','mousedown','mouseup']) {
      pauseScreen.addEventListener(type, event => event.stopPropagation());
    }
    closeButton.addEventListener('click', event => void lockAction(event, 'CLOSE_LOCK'));
    bypassButton.addEventListener('click', event => void lockAction(event, 'BYPASS_LOCK'));
    motion.addEventListener('animationend', event => {
      if (event.target !== motion || !stage) return;
      if (event.animationName === 'carry-land') delete stage.dataset.landing;
      else delete stage.dataset.action;
    });
    for (const control of [buddy, showTab]) {
      control.addEventListener('pointerdown', startDrag);
      control.addEventListener('pointermove', updateDrag);
      control.addEventListener('pointerup', finishDrag);
      control.addEventListener('pointercancel', finishDrag);
      control.addEventListener('lostpointercapture', finishDrag);
      control.addEventListener('keydown', onKeys);
      control.addEventListener('click', event => {
        const carried = suppressClick && event.detail > 0;
        suppressClick = false;
        if (carried) return;
        if (control === showTab) setTucked(false);
        else petBuddy(event.isTrusted);
      });
    }
    tuckGlove.addEventListener('click', () => setTucked(true));
    tuckGlove.addEventListener('keydown', onKeys);
    document.documentElement.append(host);
    pageChanges.observe(document.documentElement, { childList: true });
    window.addEventListener('resize', onResize);
    viewport?.addEventListener('resize', onResize);
    viewport?.addEventListener('scroll', onResize);
    document.addEventListener('visibilitychange', scheduleIdle);
    document.addEventListener('fullscreenchange', onFullscreen);
    if (document.fullscreenElement) onFullscreen();
  }

  function onResize() { place(); }

  function onFullscreen() {
    if (pauseScreen?.open) return;
    // A video element cannot render child controls. Use Chrome's top layer
    // only while the site is fullscreen, so the buddy can still be tucked.
    if (document.fullscreenElement) {
      host.setAttribute('popover', 'manual');
      if (!host.matches(':popover-open')) host.showPopover();
    } else {
      if (host.matches(':popover-open')) host.hidePopover();
      host.removeAttribute('popover');
    }
    place();
  }

  function remove() {
    releaseCarry(false);
    closeLock();
    clearPet();
    clearTrick();
    clearTimeout(idleTimer);
    clearTimeout(phaseTimer);
    clearTimeout(keyTimer);
    keyTimer = null;
    pageChanges.disconnect();
    window.removeEventListener('resize', onResize);
    viewport?.removeEventListener('resize', onResize);
    viewport?.removeEventListener('scroll', onResize);
    document.removeEventListener('visibilitychange', scheduleIdle);
    document.removeEventListener('fullscreenchange', onFullscreen);
    host?.remove();
    session = host = stage = buddy = motion = sprite = tagName = tuckGlove = showTab = bubble = drag = null;
    petting = petStatus = null;
    pauseScreen = closeButton = bypassButton = lockTitle = lockMessage = guard = lockError = trick = null;
  }

  function render(state) {
    if (!state || (state.status !== 'running' && state.alwaysShowBuddy === false)) {
      remove();
      return;
    }
    const previous = session;
    session = { ...state, skin: Object.hasOwn(skins, state.skin) ? state.skin : 'pip' };
    if (!host) build();
    if (state.locked) { releaseCarry(false); delete stage.dataset.landing; }
    if (!drag && !keyTimer) position = state.position || null;
    place();
    const name = skins[session.skin];
    tagName.textContent = name;
    stage.dataset.skin = session.skin;
    const freshVerdict = !previous || previous.checkAt !== state.checkAt || previous.verdict !== state.verdict;
    if (freshVerdict || previous?.skin !== session.skin || session.tucked || session.locked) {
      clearTrick();
      clearPet();
    }

    buddy.setAttribute('aria-label', `Pet ${name}. Drag or use arrow keys to move. Home returns to the corner. Escape tucks away.`);
    buddy.title = `Pet ${name} · drag to move`;
    tuckGlove.setAttribute('aria-label', `Tuck ${name} away`);
    tuckGlove.title = `Tuck ${name} away`;
    showTab.setAttribute('aria-label', `Show ${name}`);
    showTab.setAttribute('aria-description', 'Drag or use arrow keys to move the pocket. Home returns it to the corner.');
    showTab.title = `Show ${name} · drag to move`;
    stage.dataset.angry = String(state.mood === 'angry');
    if (!previous || previous.tucked !== session.tucked) showTucked(session.tucked, Boolean(previous));
    else showPose();
    const reaction = state.tucked ? '' : state.reaction || '';
    bubble.setAttribute('aria-live', state.announce ? 'polite' : 'off');
    if (bubble.textContent !== reaction) bubble.textContent = reaction;
    bubble.hidden = !reaction;
    syncLock(state);
    if (freshVerdict) verdictMotion(state);
  }

  // A push can arrive before the initial request returns on a newly opened tab.
  let revision = 0;
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'OVERLAY_CHANGED') {
      revision++;
      render(message.state);
    }
  });
  function refresh() {
    const startedAt = ++revision;
    void send('OVERLAY_STATE').then(reply => {
      if (revision === startedAt && reply?.ok) render(reply.state);
    });
  }
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  reduceMotion.addEventListener('change', () => {
    if (stage && petReducedMotion !== reduceMotion.matches) clearPet();
    if (stage && reduceMotion.matches) { delete stage.dataset.landing; clearTrick(); }
    scheduleIdle();
  });
  window.addEventListener('pagehide', () => closeLock(false));
  window.navigation?.addEventListener('currententrychange', onNavigation);
  refresh();
})();
