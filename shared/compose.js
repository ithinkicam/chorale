export async function pressKey({ key, shift, text, address, hc }) {
  if (key !== "Enter") return { action: "none", clear: false };
  if (shift) return { action: "newline", clear: false };
  if (text.trim() === "") return { action: "none", clear: false };
  await hc(["send", address, text]);
  return { action: "send", clear: true };
}
