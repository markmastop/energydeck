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

export function sharedFeedingState(value) {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) return null;
  const anchor = typeof value?.anchorDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.anchorDate)
    ? Date.parse(`${value.anchorDate}T00:00:00Z`) : NaN;
  if (value?.version !== 1 || !PEOPLE.includes(value.anchorPerson) || !Number.isFinite(anchor) ||
      new Date(anchor).toISOString().slice(0, 10) !== value.anchorDate ||
      (value.fedAt !== null && (typeof value.fedAt !== 'string' || !Number.isFinite(Date.parse(value.fedAt)))))
    throw new Error('Invalid Homey cat feeding state');
  const fed = value.fedAt === null ? null : feedingClock(new Date(value.fedAt));
  return { day: anchor / 86400000, person: value.anchorPerson, fedDay: fed?.day, fedMinute: fed?.minute };
}

export function feedingView(saved, { day, minute }) {
  const assigned = PEOPLE.includes(saved?.person) && Number.isInteger(saved.day);
  if (!assigned) return { state: 'neutral', person: null };
  const person = (day - saved.day) % 2 === 0 ? saved.person : other(saved.person);
  const fed = saved.fedDay === day && Number.isInteger(saved.fedMinute) && saved.fedMinute >= 0 && saved.fedMinute < 1440;
  return { person, next: other(person), fedMinute: fed ? saved.fedMinute : null,
    state: fed ? 'fed' : minute >= 19 * 60 ? 'overdue' : minute >= 17 * 60 ? 'due' : 'neutral' };
}

export function feedingNeedsAttention(state, minute) {
  return minute >= 18 * 60 && (state === 'due' || state === 'overdue');
}

export function feedingAction(saved, clock, action) {
  const { person, state } = feedingView(saved, clock);
  if (!person && PEOPLE.includes(action)) return { day: clock.day, person: action };
  if (person && action === 'swap') return { ...saved, day: clock.day, person: other(person) };
  if (action === 'feed' && (state === 'due' || state === 'overdue'))
    return { ...saved, fedDay: clock.day, fedMinute: clock.minute };
  return saved;
}

export function initializeCatFeeding(card, t, api) {
  const storageKey = 'energydeck-cat-feeding';
  const hint = card.querySelector('.cat-feeding-hint');
  const name = card.querySelector('.cat-feeding-name');
  const done = card.querySelector('.cat-feeding-done');
  const fedAt = card.querySelector('.cat-feeding-time');
  const choices = card.querySelector('.cat-feeding-choices');
  let saved, saveFailed = false, hold;
  let shared = null, available = false, loading = false, updating = false, lastRefresh = 0;
  async function refresh() {
    if (loading) return;
    loading = true;
    lastRefresh = Date.now();
    try {
      const response = await api('/api/cat-feeding');
      if (!response.ok) throw new Error('cat feeding unavailable');
      const result = await response.json();
      shared = result.shared;
      if (shared) saved = result.state;
      else if (!saveFailed) load();
      available = true;
    } catch {
      available = false;
    } finally {
      loading = false;
      render();
    }
  }
  function load() {
    try { saved = JSON.parse(localStorage.getItem(storageKey)); }
    catch { saved = null; }
  }
  function render() {
    const clock = feedingClock(new Date());
    const view = feedingView(saved, clock);
    card.dataset.state = view.state;
    card.dataset.attention = String(available && feedingNeedsAttention(view.state, clock.minute));
    const canEdit = shared !== null && (shared === false || available) && !updating;
    choices.hidden = Boolean(view.person) || !canEdit;
    name.disabled = !canEdit;
    const canFeed = view.state === 'due' || view.state === 'overdue';
    done.disabled = !canEdit || !canFeed;
    done.textContent = t(view.state === 'neutral' ? 'catFeedingCheckWait' : 'catFeedingCheck');
    name.hidden = !view.person;
    name.textContent = view.person;
    name.setAttribute('aria-label', t('catFeedingSwap').replace('{name}', view.person ?? ''));
    name.title = t('catFeedingHold');
    done.hidden = !view.person || view.state === 'fed';
    fedAt.hidden = view.state !== 'fed';
    const text = updating ? t('catFeedingSyncing') : saveFailed ? t('catFeedingSaveFailed') :
      (shared !== false && !available) ? t('catFeedingHomeyUnavailable') : view.person
      ? t('catFeedingNext').replace('{name}', view.next) : t('catFeedingChoose');
    if (hint.textContent !== text) hint.textContent = text;
    if (view.state === 'fed') {
      const hhmm = [Math.floor(view.fedMinute / 60), view.fedMinute % 60].map(n => String(n).padStart(2, '0')).join(':');
      fedAt.textContent = t('catFeedingFedAt').replace('{time}', hhmm);
    }
  }
  async function update(action) {
    if (shared === null || updating || (shared && !available)) return;
    if (shared) {
      const clock = feedingClock(new Date());
      const view = feedingView(saved, clock);
      if (feedingAction(saved, clock, action) === saved) return;
      const command = action === 'swap' ? view.next : action;
      updating = true;
      saveFailed = false;
      render();
      try {
        const result = await api('/api/cat-feeding', { action: command });
        if (!result.ok) throw new Error('cat feeding update failed');
        for (let i = 0; i < 5; i++) {
          await new Promise(resolve => setTimeout(resolve, 500));
          await refresh();
          const actual = feedingView(saved, clock);
          if (available && (command === 'feed' ? actual.state === 'fed' : actual.person === command)) return;
        }
        saveFailed = true;
      } catch {
        saveFailed = true;
      } finally {
        updating = false;
        render();
      }
      return;
    }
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
    if (shared === false && (event.key === storageKey || event.key === null)) { load(); saveFailed = false; render(); }
  });
  const refreshVisible = () => {
    if (!document.hidden && !card.closest('[hidden]') && !updating && Date.now() - lastRefresh >= 10000) refresh();
  };
  setInterval(refreshVisible, 10000);
  setInterval(() => { if (!document.hidden) render(); }, 1000);
  document.addEventListener('visibilitychange', refreshVisible);
  return { render, refresh: refreshVisible };
}
