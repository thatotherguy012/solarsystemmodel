// the sheet, the card and the command bar keep clear of the clock whatever its height; the lanes line up with the strip
(() => {
  const { $, app } = window.__proto; const bb = $('#bottombar'), strip = $('.fx-strip'), lanes = $('.fx-lanes');
  const fit = () => {
    const h = bb.offsetHeight, l = strip.getBoundingClientRect().left - bb.getBoundingClientRect().left; bb.style.setProperty('--gu', `${l - 6}px`); bb.style.setProperty('--tw', `${strip.clientWidth}px`);
    app.style.setProperty('--clock', `${h + 12}px`);
  };
  new ResizeObserver(fit).observe(bb); new ResizeObserver(fit).observe(strip); fit();
  const st = document.createElement('style');
  st.textContent = `#app.fx #sidebar { bottom: calc(var(--clock) + 28px); } #app.fx #inspector, #app.fx #be-there-panel { max-height: calc(100% - 54px - var(--clock) - 28px); } #app.fx .command-bar { bottom: calc(var(--clock) + 26px) !important; } #app.fx .toasts { bottom: calc(var(--clock) + 74px); } @media (max-width: 1420px) { #app.fx .overlay-info { bottom: calc(var(--clock) + 6px); } }`;
  document.head.append(st); void lanes;
})();
