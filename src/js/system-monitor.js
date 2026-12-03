const els = {
  cpu: { value: document.getElementById('monCpuValue'), fill: document.getElementById('monCpuFill'), item: document.getElementById('monCpu') },
  ram: { value: document.getElementById('monRamValue'), fill: document.getElementById('monRamFill'), item: document.getElementById('monRam') },
  disk: { value: document.getElementById('monDiskValue'), fill: document.getElementById('monDiskFill'), item: document.getElementById('monDisk') },
};

let timers = {};

function set(key, pct) {
  const el = els[key];
  if (!el) return;

  if (pct === null || pct === undefined || Number.isNaN(pct)) {
    el.value.textContent = 'indisp.';
    el.fill.style.width = '0%';
    el.item.classList.add('unavailable');
    return;
  }

  const rounded = Math.round(pct);
  el.value.textContent = rounded + '%';
  el.fill.style.width = rounded + '%';
  el.item.classList.remove('unavailable');
}

async function poll(key, getter, intervalMs) {
  while (true) {
    try {
      const pct = await getter();
      set(key, pct);
    } catch (err) {
      set(key, null);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

let started = false;

function start() {
  if (started) return;
  started = true;

  const caio = window.caio;
  if (!caio) {
    set('cpu', null);
    set('ram', null);
    set('disk', null);
    return;
  }

  poll('cpu', caio.getCpu, 1000);
  poll('ram', caio.getRam, 1000);
  poll('disk', caio.getDisk, 4000);
}

function stop() {
  started = false;
}

export { start, stop };
