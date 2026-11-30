const AMSTERDAM_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
});
const PEOPLE = ['Lieke', 'Saar'];
const other = person => PEOPLE[1 - PEOPLE.indexOf(person)];

export function feedingClock(now) {
  const parts = Object.fromEntries(AMSTERDAM_CLOCK.formatToParts(now)
    .map(({ type, value }) => [type, Number(value)]));
  // UTC here only numbers Amsterdam calendar dates, so DST cannot skip a turn.
  return { day: Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000,
    minute: parts.hour * 60 + parts.minute };
}

export function feedingView(saved, { day, minute }) {
  const assigned = PEOPLE.includes(saved?.person) && Number.isInteger(saved.day);
  if (!assigned) return { state: 'neutral', person: null };
  const person = (day - saved.day) % 2 === 0 ? saved.person : other(saved.person);
  const fed = saved.fedDay === day && Number.isInteger(saved.fedMinute) && saved.fedMinute >= 0 && saved.fedMinute < 1440;
  return { person, next: other(person), fedMinute: fed ? saved.fedMinute : null,
    state: fed ? 'fed' : minute >= 19 * 60 ? 'overdue' : minute >= 17 * 60 ? 'due' : 'neutral' };
}

export function feedingAction(saved, clock, action) {
  const { person, state } = feedingView(saved, clock);
  if (!person && PEOPLE.includes(action)) return { day: clock.day, person: action };
  if (person && action === 'swap') return { ...saved, day: clock.day, person: other(person) };
  if (action === 'feed' && (state === 'due' || state === 'overdue'))
    return { ...saved, fedDay: clock.day, fedMinute: clock.minute };
  return saved;
}

export function initializeCatFeeding(card, t) {
  const storageKey = 'energydeck-cat-feeding';
  const hint = card.querySelector('.cat-feeding-hint');
  const name = card.querySelector('.cat-feeding-name');
  const done = card.querySelector('.cat-feeding-done');
  const fedAt = card.querySelector('.cat-feeding-time');
  const choices = card.querySelector('.cat-feeding-choices');
  let saved, saveFailed = false, hold;
  function load() {
    try { saved = JSON.parse(localStorage.getItem(storageKey)); }
    catch { saved = null; }
  }
  function render() {
    const view = feedingView(saved, feedingClock(new Date()));
    card.dataset.state = view.state;
    choices.hidden = Boolean(view.person);
    name.hidden = !view.person;
    name.textContent = view.person;
    name.setAttribute('aria-label', t('catFeedingSwap').replace('{name}', view.person ?? ''));
    name.title = t('catFeedingHold');
    done.hidden = view.state !== 'due' && view.state !== 'overdue';
    fedAt.hidden = view.state !== 'fed';
    const text = saveFailed ? t('catFeedingSaveFailed') : view.person
      ? t('catFeedingNext').replace('{name}', view.next) : t('catFeedingChoose');
    if (hint.textContent !== text) hint.textContent = text;
    if (view.state === 'fed') {
      const hhmm = [Math.floor(view.fedMinute / 60), view.fedMinute % 60].map(n => String(n).padStart(2, '0')).join(':');
      fedAt.textContent = t('catFeedingFedAt').replace('{time}', hhmm);
    }
  }
  function update(action) {
    if (!saveFailed) load();
    const next = feedingAction(saved, feedingClock(new Date()), action);
    if (next !== saved) {
      saved = next;
      try { localStorage.setItem(storageKey, JSON.stringify(saved)); saveFailed = false; }
      catch { saveFailed = true; }
    }
    render();
  }
  choices.addEventListener('click', event => update(event.target.dataset.person));
  done.addEventListener('click', () => update('feed'));
  name.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0) hold = setTimeout(() => update('swap'), 600);
  });
  for (const event of ['pointerup', 'pointerleave', 'pointercancel'])
    name.addEventListener(event, () => clearTimeout(hold));
  name.addEventListener('contextmenu', event => event.preventDefault());
  // Keyboard and assistive technology activate the same control without a pointer hold.
  name.addEventListener('click', event => { if (event.detail === 0) update('swap'); });
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) { load(); saveFailed = false; render(); }
  });
  load();
  setInterval(() => { if (!document.hidden) render(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  return render;
}
