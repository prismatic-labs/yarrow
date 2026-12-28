// A label for what is under the pointer or keyboard focus on a log map: for a dot, the organisation, then its
// country, sector and days; for a shaded country, its name and how many of the log's sources were written there.
for (const box of document.querySelectorAll<HTMLElement>(".logmap-scroll")) {
  const tip = box.querySelector<HTMLElement>(".lm-tip");
  if (!tip) continue;
  const show = (a: SVGElement) => {
    const line = (tag: string, text = "") => Object.assign(document.createElement(tag), { textContent: text });
    tip.replaceChildren(line("b", a.dataset.name), line("span", a.dataset.detail));
    tip.hidden = false;
    const dot = a.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    const x = dot.left + dot.width / 2 - frame.left + box.scrollLeft;
    const left = Math.min(Math.max(x - tip.offsetWidth / 2, 6), box.scrollWidth - tip.offsetWidth - 6);
    const above = dot.top - frame.top - tip.offsetHeight - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above >= 4 ? above : dot.bottom - frame.top + 8}px`;
  };
  const hide = () => (tip.hidden = true);
  // Dots, and the shaded countries under them.
  const dotOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<SVGElement>("svg a, svg path[data-name]") : null);
  box.addEventListener("pointerover", (e) => { const a = dotOf(e.target); if (a) show(a); });
  box.addEventListener("pointerout", (e) => { if (!dotOf(e.relatedTarget)) hide(); });
  box.addEventListener("focusin", (e) => { const a = dotOf(e.target); if (a) show(a); });
  box.addEventListener("focusout", hide);
}
