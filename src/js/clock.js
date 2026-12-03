const timeEl = document.getElementById('clockTime');
const dateEl = document.getElementById('clockDate');

const optionsTime = { hour: '2-digit', minute: '2-digit', hour12: false };
const optionsDate = { weekday: 'short', day: 'numeric', month: 'long' };

let animId;

function format() {
  const now = new Date();
  timeEl.textContent = now.toLocaleTimeString('pt-BR', optionsTime);
  dateEl.textContent = now.toLocaleDateString('pt-BR', optionsDate);
}

function tick() {
  format();
  animId = requestAnimationFrame(() => {
    const now = Date.now();
    const msToNextSecond = 1000 - (now % 1000);
    setTimeout(tick, msToNextSecond);
  });
}

function start() {
  format();
  tick();
}

function stop() {
  if (animId) cancelAnimationFrame(animId);
}

export { start, stop };
