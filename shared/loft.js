const MINUTE = 60000;
const DAY = 86400000;
const RAD = Math.PI / 180;

const GLASS = {
  violet: ["#5b3f86", "#8f6bc0", "#e0b84f", "#2f5aa8"],
  rose: ["#c25a8a", "#eaa6c4", "#e0b84f", "#7b5c9e"],
  white: ["#e3cc7a", "#fff2c2", "#c43b3b", "#2f7a4a"],
  green: ["#3f7a4a", "#7fb36a", "#e0b84f", "#2f5aa8"],
  red: ["#b0393f", "#e2683a", "#f0b23c", "#7a1f2a"],
  black: ["#3a3a44", "#5c5c6a", "#8f6bc0", "#2d2a3a"],
};

const LIGHTS = {
  dawn: { name: "dawn", wall: "#2a2438", glow: 0.55 },
  day: { name: "day", wall: "#3a3f52", glow: 1 },
  dusk: { name: "dusk", wall: "#2b2232", glow: 0.5 },
  night: { name: "night", wall: "#141826", glow: 0.12 },
};

const VIOLET_WAX = "#6e4f92";
const ROSE_WAX = "#d98fb0";
const WHITE_WAX = "#efe6cf";

const URGENCY = { blocked: 4, done: 3, working: 2, idle: 1 };

export function sunTimes(date, { latitude, longitude }) {
  const y = date.getFullYear(), m = date.getMonth(), d = date.getDate();
  const midnight = Date.UTC(y, m, d);
  const dayOfYear = Math.round((midnight - Date.UTC(y, 0, 1)) / DAY) + 1;
  const g = (2 * Math.PI / 365) * (dayOfYear - 1);
  const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const lat = latitude * RAD;
  const cosHa = Math.cos(90.833 * RAD) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl);
  const ha = Math.acos(Math.min(1, Math.max(-1, cosHa))) / RAD;
  return {
    sunrise: midnight + (720 - 4 * (longitude + ha) - eqtime) * MINUTE,
    sunset: midnight + (720 - 4 * (longitude - ha) - eqtime) * MINUTE,
  };
}

export function light(now, { sunrise, sunset }) {
  if (now >= sunrise - 30 * MINUTE && now < sunrise + 60 * MINUTE) return LIGHTS.dawn;
  if (now >= sunset - 60 * MINUTE && now < sunset + 30 * MINUTE) return LIGHTS.dusk;
  if (now >= sunrise && now < sunset) return LIGHTS.day;
  return LIGHTS.night;
}

export function candles(now, { sunrise, sunset }, observance, adventWeek = null) {
  const dark = now < sunrise || now >= sunset;
  const advent = adventWeek != null && /Advent|Gaudete/.test(observance?.name ?? "");
  return [0, 1, 2, 3].map((i) => {
    const rose = advent && i === 2;
    return {
      wax: advent ? (rose ? ROSE_WAX : VIOLET_WAX) : WHITE_WAX,
      rose,
      lit: dark && (!advent || i < adventWeek),
    };
  });
}

export function glassColours(colour) {
  return GLASS[colour] ?? GLASS.green;
}

export function choir(list) {
  return [...list].sort((a, b) => (URGENCY[b.status] ?? 0) - (URGENCY[a.status] ?? 0)).slice(0, 4);
}
