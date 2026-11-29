// The desk imports this script and the content script loads it in its isolated world.
(() => {
  const key = Symbol.for('focusgpt.petting');
  if (globalThis[key]) return;

  const colors = ['#ff91b3', '#ffd078', '#fff1ac', '#87e0bd', '#91c8ff', '#c7a5fa'];
  const heart = 'M-4-2h1v-1h2v1h2v-1h2v1h1v3H3v1H2v1H1v1h-2V3h-1V2h-1V1h-1Z';
  const star = 'M0-5 1.4-1.4 5 0 1.4 1.4 0 5-1.4 1.4-5 0-1.4-1.4Z';
  const confetti = 'M-1.7-3.5h3.4v7h-3.4Z';
  const cloud = 'M-10 0h3v-4h4v-3h5v2h4v4h4v5H7v2H-7V4h-3Z';
  function svg(parent, tag, attributes) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    parent.append(node);
    return node;
  }

  function mount(layer, reduced) {
    const canvas = svg(layer, 'svg', {
      viewBox: '0 0 100 100', width: '100%', height: '100%',
      overflow: 'visible', 'aria-hidden': 'true', 'pointer-events': 'none',
    });
    let lastTap = -Infinity;
    let taps = 0;
    let lastBurst = -Infinity;
    const timers = new Map();

    function remove(group) {
      clearTimeout(timers.get(group));
      timers.delete(group);
      for (const animation of group.getAnimations({ subtree: true })) animation.cancel();
      group.remove();
      if (!canvas.childElementCount) delete layer.dataset.tier;
    }
    function reset() {
      for (const group of timers.keys()) remove(group);
      taps = 0;
      lastTap = lastBurst = -Infinity;
      delete layer.dataset.tier;
    }
    function expire(group, ms) {
      clearTimeout(timers.get(group));
      timers.set(group, setTimeout(() => remove(group), ms));
    }

    function rainbow() {
      const existing = canvas.querySelector('.pet-rainbow');
      if (existing) { expire(existing, 1400); return; }
      const group = svg(canvas, 'g', {class: 'pet-rainbow'});
      // Concentric stair-step bands and blushing clouds stay legible at sprite scale.
      for (let i = 0; i < colors.length; i++) {
        const x = 13 + i * 2;
        const y = -3 + i * 2;
        svg(group, 'path', {
          d: 'M' + x + ' 24V' + (y + 14) + 'h5v-6h6v-5h7v-3H' + (69 - i * 2) + 'v3h7v5h6v6h5V24',
          fill: 'none', stroke: colors[i], 'stroke-width': 2.8,
        });
      }
      for (const x of [17, 83]) {
        const end = svg(group, 'g', {transform: 'translate(' + x + ' 24)'});
        svg(end, 'path', {d: cloud, fill: '#fff8e8', stroke: '#896086', 'stroke-width': 1.2});
        svg(end, 'path', {d: 'M-6 1h3m6 0h3', stroke: '#f6a6b4', 'stroke-width': 2});
      }
      if (!reduced.matches) group.animate([
        {opacity: 0, transform: 'translateY(5px)'},
        {opacity: 1, transform: 'translateY(0)'},
      ], {duration: 180, easing: 'ease-out'});
      expire(group, 1400);
    }

    function burst(tier) {
      // Keep at most two short sprays, even under sustained tapping.
      const sprays = canvas.querySelectorAll('.pet-heart, .pet-confetti');
      if (sprays.length >= (reduced.matches ? 1 : 2)) remove(sprays[0]);
      const single = tier === 1;
      const group = svg(canvas, 'g', {class: single ? 'pet-heart' : 'pet-confetti'});
      const count = reduced.matches ? (single ? 1 : 3) : single ? 3 : 11;
      for (let i = 0; i < count; i++) {
        const part = count === 1 ? 0 : i / (count - 1);
        const side = part * 2 - 1;
        const x = reduced.matches ? 16 + part * 68 : 50 + side * 19;
        const y = reduced.matches ? 21 : 53 + Math.random() * 8;
        const origin = svg(group, 'g', {transform: 'translate(' + x + ' ' + y + ')'});
        const particle = svg(origin, 'path', {
          d: single || i % 5 === 0 ? heart : i % 3 === 0 ? confetti : star,
          fill: single ? '#ff9ab7' : colors[i % colors.length],
          stroke: '#825074', 'stroke-width': .7, 'stroke-linejoin': 'round',
        });
        if (reduced.matches) continue;
        const dx = side * (single ? 23 : 44) + Math.random() * 7 - 3.5;
        const dy = -(single ? 24 : 31) - Math.random() * 18;
        const spin = single ? side * 12 : side * 80;
        particle.animate([
          {opacity: 0, transform: 'scale(.45)'},
          {opacity: 1, offset: .12},
          {opacity: 1, transform: 'translate(' + dx * .7 + 'px,' + dy + 'px) rotate(' + spin * .4 + 'deg)', offset: .5},
          {opacity: 0, transform: 'translate(' + dx + 'px,' + (single ? dy - 7 : 13) + 'px) rotate(' + spin + 'deg) scale(.7)'},
        ], {duration: 710 + Math.random() * 200, delay: (i % 4) * 25, easing: 'ease-out', fill: 'both'});
      }
      expire(group, reduced.matches ? 850 : 1010);
    }

    function tap() {
      const now = performance.now();
      taps = now - lastTap <= 900 ? Math.min(taps + 1, 6) : 1;
      lastTap = now;
      const tier = taps >= 6 ? 3 : taps >= 3 ? 2 : 1;
      const label = ['heart', 'confetti', 'rainbow'][tier - 1];
      if (now - lastBurst >= 90 || layer.dataset.tier !== label) {
        burst(tier);
        lastBurst = now;
      }
      if (tier === 3) rainbow();
      layer.dataset.tier = label;
      return tier;
    }
    return { tap, reset };
  }
  globalThis[key] = { mount };
})();
