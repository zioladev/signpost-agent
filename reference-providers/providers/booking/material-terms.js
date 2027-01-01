// providers/booking/material-terms.js — PROVIDER-SPECIFIC (challenge-period).
// `time` is a bound material field, so a single-field time change (10:00 -> 10:30)
// is a clean divergence at execution. Canonical ids + integer cents only.
export const SERVICES = {
  haircut:       { name: 'Haircut',            duration_min: 30, price_cents: 4500 },
  cut_and_beard: { name: 'Cut & Beard Trim',   duration_min: 60, price_cents: 6000 },
};
// Both 10:00 and 10:30 are offered, so the drift case uses two real, bookable slots.
export const SLOTS = ['09:30', '10:00', '10:30', '11:00'];

// A day that is on the calendar, written as YYYY-MM-DD. Anything else would be shown for approval as it is.
const dayOf = (date) => {
  const day = /^\d{4}-\d\d-\d\d$/.test(date) ? new Date(date + 'T00:00:00Z') : null;
  return day && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date) ? day : null;
};

export function bookingMaterialTerms({ service, date, time, stylist }) {
  const s = SERVICES[service];
  if (!s) throw new Error('unknown service: ' + service);
  if (!dayOf(date)) throw new Error('not a date as YYYY-MM-DD: ' + date);
  return { service, stylist: stylist || 'standard', date, time, duration_min: s.duration_min, currency: 'USD', total_cents: s.price_cents };
}

export const money = (cents) => '$' + (cents / 100).toFixed(2);

// The day and time as a person reads them. Only for display: what is bound stays as it was sent.
export function whenOf({ date, time }) {
  const day = dayOf(date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const [h, m] = time.split(':').map(Number);
  return `${day} · ${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
