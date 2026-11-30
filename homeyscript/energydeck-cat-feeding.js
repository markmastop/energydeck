// The only writer for the shared EnergyDeck cat feeding state.
const command = args[0] || 'preview';
if (!['preview', 'remind', 'Lieke', 'Saar', 'feed'].includes(command)) throw new Error('Unknown cat feeding command');

const now = new Date();
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function localTime(date) {
  const p = Object.fromEntries(clock.formatToParts(date).map(({ type, value }) => [type, value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}
const today = localTime(now);
const dayNumber = date => Date.parse(`${date}T00:00:00Z`) / 86400000;
const other = person => person === 'Lieke' ? 'Saar' : 'Lieke';
const lock = 'energydeck-cat-feeding-write-lock';
const writing = ['Lieke', 'Saar', 'feed'].includes(command);
if (writing) {
  // Different start Flows can arrive together. Keep the read/modify/write under
  // one HomeyScript lock so assigning a turn cannot erase a simultaneous feed.
  for (let attempts = 0; Number(global.get(lock)) > Date.now(); attempts++) {
    if (attempts === 20) throw new Error('Cat feeding update busy');
    await wait(100);
  }
  global.set(lock, Date.now() + 30000);
}

try {
  const matches = Object.values(await Homey.logic.getVariables())
    .filter(v => v.name === 'EnergyDeck Cat Feeding' && v.type === 'string');
  if (matches.length !== 1) throw new Error('Expected one EnergyDeck Cat Feeding text variable');
  const variable = await Homey.logic.getVariable({ id: matches[0].id });
  const state = JSON.parse(variable.value);
  const blank = state && Object.keys(state).length === 0;
  if (!blank && (state?.version !== 1 || !['Lieke', 'Saar'].includes(state.anchorPerson) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(state.anchorDate) || !Number.isFinite(dayNumber(state.anchorDate)) ||
      (state.fedAt !== null && (typeof state.fedAt !== 'string' || !Number.isFinite(Date.parse(state.fedAt))))))
    throw new Error('Invalid shared cat feeding state');

  const person = blank ? null : (dayNumber(today.date) - dayNumber(state.anchorDate)) % 2 === 0
    ? state.anchorPerson : other(state.anchorPerson);
  const fedToday = Boolean(state.fedAt && localTime(new Date(state.fedAt)).date === today.date);
  if (command === 'preview') return { date: today.date, person, fedToday, reminderDue: Boolean(person && !fedToday) };
  if (command === 'remind') return Boolean(person && !fedToday);
  if (command === 'feed' && (!person || today.minute < 17 * 60)) throw new Error('The evening meal cannot be checked off yet');
  if (command === 'feed' ? fedToday : person === command) return { changed: false };

  const next = command === 'feed'
    ? { ...state, fedAt: now.toISOString() }
    : { version: 1, anchorDate: today.date, anchorPerson: command, fedAt: state.fedAt ?? null };
  await Homey.logic.updateVariable({ id: variable.id, variable: { value: JSON.stringify(next) } });
  return { changed: true };
} finally {
  if (writing) global.set(lock, null);
}
