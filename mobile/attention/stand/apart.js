/**
 * Moves a new button down until it is well clear of `was`, the place on screen of the one that led to it. A stray
 * press there then lands on nothing, however late it is handled.
 */
export function keepApart(button, was, gap = 24) {
  let room = 0;
  // A button that glides to its new place would still be measured at the old one.
  button.style.transition = "none";
  // A sheet in the middle of the screen moves up as it grows, so one go gains only half of what was asked.
  for (let tries = 0; tries < 12; tries++) {
    const { top, bottom } = button.getBoundingClientRect();
    if (top >= was.bottom + gap || bottom <= was.top - gap) return;
    room += Math.ceil(was.bottom + gap - top);
    button.style.marginTop = room + "px";
  }
}
