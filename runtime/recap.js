const verdicts = {
  allowed: 'Allowed by you',
  focused: 'On task',
  distracted: 'Off task',
  mixed: 'Mixed',
  uncertain: 'Unclear',
  unchecked: 'Unchecked',
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 1000) return '<1s';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return seconds + 's';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ' + (seconds % 60) + 's';
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

function metric(label, value) {
  const pair = element('div', 'recap-metric');
  pair.append(element('dt', '', label), element('dd', '', value));
  return pair;
}

function siteRow(site, expanded) {
  const status = Object.hasOwn(verdicts, site.status) ? site.status : 'unchecked';
  const row = element('li', 'recap-site');
  const details = element('details', 'recap-site-details');
  details.dataset.site = site.hostname;
  details.open = expanded.has(site.hostname);
  const summary = element('summary', 'recap-site-summary');
  const host = element('strong', 'recap-host', site.hostname);
  host.title = site.hostname;
  summary.append(
    host,
    element('span', 'recap-verdict recap-' + status, verdicts[status]),
    element('span', 'recap-site-time', duration(site.elapsedMs)),
  );
  const visits = site.visits ?? 0;
  const facts = [visits + (visits === 1 ? ' visit' : ' visits')];
  for (const [key, label] of [['focused', 'on task'], ['distracted', 'off task'], ['uncertain', 'unclear']]) {
    const count = site.decisions?.[key];
    if (count > 0) facts.push(count + ' ' + label);
  }
  if (status === 'unchecked') facts.push('No completed check');
  if (site.allowed) facts.push(status === 'allowed' ? 'Checks skipped for this site' : 'Also visited while whitelisted');
  details.append(summary, element('p', 'recap-site-facts', facts.join(' · ')));
  row.append(details);
  return row;
}

/** Render a completed history entry, including entries saved before site tracking. */
export function renderRecap(container, entry) {
  const sameEntry = entry && container.dataset.entry === entry.id;
  const expanded = new Set(sameEntry
    ? Array.from(container.querySelectorAll('details[data-site][open]'), node => node.dataset.site)
    : []);
  const moreOpen = sameEntry && Boolean(container.querySelector('.recap-more[open]'));
  container.replaceChildren();
  container.dataset.entry = entry?.id ?? '';
  if (!entry) return;

  const card = element('article', 'focus-recap');
  const heading = element('header', 'recap-heading');
  if (['pip', 'miso', 'boba'].includes(entry.skin)) {
    const portrait = element('img', 'recap-buddy');
    portrait.src = 'assets/buddies/' + entry.skin + '-idle.png';
    portrait.alt = '';
    heading.append(portrait);
  }
  const identity = element('div', 'recap-identity');
  if (Number.isFinite(entry.startedAt)) {
    const date = new Date(entry.startedAt);
    const when = element('time', 'recap-date', date.toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }));
    when.dateTime = date.toISOString();
    identity.append(when);
  }
  identity.append(element('h2', 'recap-task', entry.task));
  heading.append(identity);
  const metrics = element('dl', 'recap-metrics');
  metrics.append(metric('Session time', duration(entry.elapsedMs)));
  card.append(heading, metrics);
  container.append(card);

  if (!Array.isArray(entry.sites)) {
    metrics.append(metric('Check-ins', entry.checks ?? 0), metric('Nudges', entry.distractions ?? 0));
    card.append(element('p', 'recap-note', 'Website details were unavailable for this earlier session.'));
    return;
  }

  const sites = entry.sites;
  const siteTime = sites.reduce((sum, site) => sum + site.elapsedMs, 0);
  metrics.append(metric('Time on sites', duration(siteTime)), metric('Sites visited', sites.length));
  if (entry.recapPending) {
    const pending = element('p', 'recap-pending', 'Checking the last few pages…');
    pending.setAttribute('role', 'status');
    card.append(pending);
  }
  if (!sites.length) {
    card.append(element('p', 'recap-note', 'No website activity during this session.'));
    return;
  }

  const list = element('ul', 'recap-site-list');
  list.setAttribute('aria-label', 'Website activity');
  for (const site of sites.slice(0, 5)) list.append(siteRow(site, expanded));
  card.append(element('h3', 'recap-sites-heading', 'Website activity'), list);
  if (sites.length > 5) {
    const more = element('details', 'recap-more');
    more.open = moreOpen;
    const count = sites.length - 5;
    const summary = element('summary', '', count + (count === 1 ? ' more site' : ' more sites'));
    const rest = element('ul', 'recap-site-list');
    for (const site of sites.slice(5)) rest.append(siteRow(site, expanded));
    more.append(summary, rest);
    card.append(more);
  }
}
