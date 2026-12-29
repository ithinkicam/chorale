export const COLOURS = {
  violet: "#7b5c9e",
  rose: "#d98fb0",
  white: "#e3cc7a",
  green: "#5f8f5a",
  red: "#b0393f",
  black: "#55555c",
};

const DAY = 86400000;

function day(year, month, date) {
  return Date.UTC(year, month - 1, date);
}

function weekday(t) {
  return new Date(t).getUTCDay();
}

export function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const date = ((h + l - 7 * m + 114) % 31) + 1;
  return day(year, month, date);
}

export function adventSunday(year) {
  const christmasEve = day(year, 12, 24);
  const fourth = christmasEve - weekday(christmasEve) * DAY;
  return fourth - 21 * DAY;
}

function firstSundayAfter(t) {
  return t + (7 - weekday(t)) * DAY;
}

export function observance(year, month, date) {
  const t = day(year, month, date);
  const e = easter(year);
  const advent = adventSunday(year);
  const ash = e - 46 * DAY;
  const palm = e - 7 * DAY;
  const pentecost = e + 49 * DAY;
  const fixed = (m, d) => t === day(year, m, d);

  if (t >= advent) {
    if (fixed(12, 25) || t > day(year, 12, 25)) return { name: "Christmas", colour: "white" };
    if (t >= day(year, 12, 24)) return { name: "Christmas Eve", colour: "white" };
    if (t === advent + 14 * DAY) return { name: "Gaudete Sunday", colour: "rose" };
    return { name: "Advent", colour: "violet" };
  }
  if (t <= day(year, 1, 5)) return { name: "Christmas", colour: "white" };
  if (fixed(1, 6)) return { name: "The Epiphany", colour: "white" };
  if (t === firstSundayAfter(day(year, 1, 6))) return { name: "The Baptism of Our Lord", colour: "white" };
  if (fixed(2, 2) && t < ash) return { name: "The Presentation", colour: "white" };
  if (t === ash - 3 * DAY) return { name: "The Last Sunday after the Epiphany", colour: "white" };
  if (t < ash) return { name: "Season after the Epiphany", colour: "green" };
  if (t === ash) return { name: "Ash Wednesday", colour: "violet" };
  if (t === e - 21 * DAY) return { name: "Laetare Sunday", colour: "rose" };
  if (t < palm) return { name: "Lent", colour: "violet" };
  if (t <= e - 3 * DAY) return { name: "Holy Week", colour: "red" };
  if (t === e - 2 * DAY) return { name: "Good Friday", colour: "black" };
  if (t === e - DAY) return { name: "Holy Saturday", colour: "black" };
  if (t < pentecost) return { name: "Easter", colour: "white" };
  if (t === pentecost) return { name: "The Day of Pentecost", colour: "red" };
  if (t === pentecost + 7 * DAY) return { name: "Trinity Sunday", colour: "white" };
  if (fixed(8, 6)) return { name: "The Transfiguration", colour: "white" };
  if (fixed(11, 1)) return { name: "All Saints' Day", colour: "white" };
  return { name: "Season after Pentecost", colour: "green" };
}

export function robeColour(now = new Date()) {
  const o = observance(now.getFullYear(), now.getMonth() + 1, now.getDate());
  return COLOURS[o.colour];
}
