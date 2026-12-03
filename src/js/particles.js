const coreCanvas = document.getElementById('coreCanvas');
const ctx = coreCanvas.getContext('2d', { alpha: true });

const PI2 = Math.PI * 2;

// ---------------------------------------------------------------------------
// Configuração de desempenho
// Hardware alvo: Intel Celeron N4020 / UHD 600 / ~4 GB RAM.
// ---------------------------------------------------------------------------
const TARGET_COUNT = 3600;   // partículas-alvo (ajustadas em tempo real)
const MIN_COUNT = 2000;      // piso abaixo do qual não reduzimos mais
const CONNECTION_NODES = 700;
const NEIGHBORS = 2;

// ---------------------------------------------------------------------------
// Paleta: ciano, azul elétrico, azul-claro, branco azulado
// ---------------------------------------------------------------------------
const PALETTE = [
  [0, 229, 255],    // ciano
  [30, 120, 255],   // azul elétrico
  [127, 216, 255],  // azul-claro
  [221, 244, 255],  // branco azulado
];

// ---------------------------------------------------------------------------
// Estados visuais do núcleo (somente parâmetros de animação).
// Use setState(name) com um dos nomes abaixo.
// ---------------------------------------------------------------------------
const STATES = {
  idle:       { speed: 0.6, intensity: 0.85, breath: 0.035, impulses: 1, impulseSpeed: 0.00016, flick: 0.12 },
  processing: { speed: 1.8, intensity: 1.05, breath: 0.05,  impulses: 3, impulseSpeed: 0.00042, flick: 0.22 },
  responding: { speed: 1.0, intensity: 1.0,  breath: 0.12,  impulses: 2, impulseSpeed: 0.00026, flick: 0.15 },
  error:      { speed: 0.5, intensity: 0.7,  breath: 0.02,  impulses: 1, impulseSpeed: 0.00012, flick: 0.35 },
};

// Parâmetros atuais (interpolados suavemente até o estado alvo)
let cur = { ...STATES.idle };
let target = STATES.idle;

// Canais de impulso: uma "frente de luz" viajando pela anatomia
const IMPULSE_SLOTS = 3;
const impulses = [];
for (let i = 0; i < IMPULSE_SLOTS; i++) {
  impulses.push({ ax: 0, ay: 0, az: 0, offset: Math.random(), amp: 0 });
}

// Rotação lenta oscilante (mantém a anatomia sempre legível)
const ROT_AMP = 0.55;
const ROT_SPEED = 0.00005;
const TILT_X = 0.18;

// ---------------------------------------------------------------------------
// Estado de execução
// ---------------------------------------------------------------------------
let width, height, centerX, centerY, scale;
let dpr = 1;
let total = 0;               // partículas geradas
let active = 0;              // partículas desenhadas (reduzidas se o hardware pedir)

// Buffers reutilizados a cada frame (sem alocar objetos no loop)
let bx, by, bz;              // posição base 3D (anatômica, não rotacionada)
let kind;                    // 0 córtex, 1 interior, 2 cerebelo, 3 tronco, 4 secundária
let baseA, pSize, phase, flickSpd, oscSpd, boost, colorIdx;
let sx, sy, sa, sk;          // projeção de tela por frame
let connA, connB, connCount = 0;
let sprites = [];

let time = 0;
let lastTime = 0;
let animId = null;
let perfFrames = 0;
let perfTime = 0;
let running = false;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }

function randomDir() {
  const u = Math.random() * 2 - 1;
  const s = Math.sqrt(1 - u * u);
  const a = Math.random() * PI2;
  return [s * Math.cos(a), u, s * Math.sin(a)];
}

// ---------------------------------------------------------------------------
// Anatomia: superfície do cérebro como função radial de uma direção unitária.
// Ponto da superfície = d * brainRadius(d).
// ---------------------------------------------------------------------------
function cerebrumRadius(dx, dy, dz) {
  // Elipsoide base do cérebro (largura, altura, comprimento)
  const A = 1.0, B = 0.78, C = 1.12;
  const rEll = 1 / Math.sqrt((dx / A) ** 2 + (dy / B) ** 2 + (dz / C) ** 2);

  let m = 1;

  // Giros: dobras "ridged" (|sin|) criam cristas e sulcos nítidos, não ondas suaves
  const f1 = 9.0 * dx + 3.0 * Math.sin(5.5 * dz) + 2.0 * Math.sin(7.0 * dy);
  const f2 = 12.0 * dy + 2.5 * Math.sin(6.0 * dx) + 3.0 * Math.sin(4.0 * dz);
  const f3 = 14.0 * dz - 3.0 * Math.sin(8.0 * dy) + 2.0 * Math.sin(6.0 * dx);
  m += 0.075 * (Math.abs(Math.sin(f1)) - 0.55);
  m += 0.06 * (Math.abs(Math.sin(f2)) - 0.55);
  m += 0.035 * (Math.abs(Math.sin(f3)) - 0.55);

  // Fissura inter-hemisférica: fenda profunda e visível no topo e na frente
  const top = clamp((dy + 0.2) / 0.45, 0, 1);
  m *= 1 - 0.55 * Math.exp(-((dx / 0.11) ** 2)) * top;

  // Cisura de Sylvius: sulcos laterais horizontais nos flancos
  const side = clamp((Math.abs(dx) - 0.28) / 0.22, 0, 1);
  m *= 1 - 0.28 * side * Math.exp(-(((dy + 0.05) / 0.07) ** 2));

  // Base achatada e lobos temporais
  const bot = clamp((-0.2 - dy) / 0.4, 0, 1);
  m *= 1 - 0.22 * bot;

  // Frente mais arredondada, parte traseira mais estreita
  m *= 1 - 0.1 * clamp(-dz, 0, 1);

  return rEll * m;
}

// Cerebelo: elipsoide menor atrás e embaixo, com estrias finas
const CB = { x: 0, y: -0.5, z: -0.72, a: 0.44, b: 0.2, c: 0.27 };
function cerebellumRadius(dx, dy, dz) {
  const r = 1 / Math.sqrt((dx / CB.a) ** 2 + (dy / CB.b) ** 2 + (dz / CB.c) ** 2);
  const stripes = 1 + 0.035 * Math.sin(30 * dy + 4 * dx);
  return r * stripes;
}

// ---------------------------------------------------------------------------
// Geração das partículas seguindo a anatomia
// ---------------------------------------------------------------------------
function buildBrain(count) {
  total = count;
  active = count;

  bx = new Float32Array(count);
  by = new Float32Array(count);
  bz = new Float32Array(count);
  kind = new Uint8Array(count);
  baseA = new Float32Array(count);
  pSize = new Float32Array(count);
  phase = new Float32Array(count);
  flickSpd = new Float32Array(count);
  oscSpd = new Float32Array(count);
  boost = new Float32Array(count);
  colorIdx = new Uint8Array(count);

  sx = new Float32Array(count);
  sy = new Float32Array(count);
  sa = new Float32Array(count);
  sk = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const r = Math.random();
    let x, y, z, k;

    if (r < 0.7) {
      // Córtex: casca do hemisfério, mais densa perto da superfície
      const d = randomDir();
      const rho = cerebrumRadius(d[0], d[1], d[2]);
      const depth = Math.pow(Math.random(), 3) * 0.09;
      const q = rho * (1 - depth);
      x = d[0] * q; y = d[1] * q; z = d[2] * q;
      k = 0;
    } else if (r < 0.82) {
      // Massa interna dos hemisférios
      const d = randomDir();
      const rho = cerebrumRadius(d[0], d[1], d[2]);
      const q = rho * 0.8 * Math.cbrt(Math.random());
      x = d[0] * q; y = d[1] * q; z = d[2] * q;
      k = 1;
    } else if (r < 0.91) {
      // Cerebelo (casca com estrias)
      const d = randomDir();
      const rho = cerebellumRadius(d[0], d[1], d[2]) * (1 - Math.pow(Math.random(), 3) * 0.12);
      x = CB.x + d[0] * rho;
      y = CB.y + d[1] * rho;
      z = CB.z + d[2] * rho;
      k = 2;
    } else if (r < 0.95) {
      // Tronco encefálico: cilindro suave descendo a partir do centro-traseiro
      const t = Math.random();
      const a = Math.random() * PI2;
      const rad = 0.12 * (1 - 0.3 * t) * Math.sqrt(Math.random());
      x = Math.cos(a) * rad;
      y = lerp(-0.42, -1.05, t);
      z = -0.25 + Math.sin(a) * rad - 0.08 * t;
      k = 3;
    } else {
      // Partículas secundárias: pequenas, logo acima da superfície
      const d = randomDir();
      const rho = cerebrumRadius(d[0], d[1], d[2]) * (1.03 + 0.1 * Math.random());
      x = d[0] * rho; y = d[1] * rho; z = d[2] * rho;
      k = 4;
    }

    bx[i] = x; by[i] = y; bz[i] = z;
    kind[i] = k;

    const isBright = Math.random() < 0.08;
    boost[i] = isBright ? 1.6 : 1;

    switch (k) {
      case 0:
        baseA[i] = 0.3 + Math.random() * 0.55;
        pSize[i] = 0.8 + Math.random() * 1.1;
        break;
      case 1:
        baseA[i] = 0.12 + Math.random() * 0.3;
        pSize[i] = 0.5 + Math.random() * 0.8;
        break;
      case 2:
        baseA[i] = 0.3 + Math.random() * 0.45;
        pSize[i] = 0.7 + Math.random() * 0.9;
        break;
      case 3:
        baseA[i] = 0.25 + Math.random() * 0.4;
        pSize[i] = 0.6 + Math.random() * 0.8;
        break;
      default:
        baseA[i] = 0.15 + Math.random() * 0.25;
        pSize[i] = 0.4 + Math.random() * 0.5;
    }

    phase[i] = Math.random() * PI2;
    flickSpd[i] = 0.0008 + Math.random() * 0.0022;
    oscSpd[i] = 0.0004 + Math.random() * 0.0012;

    // Cor: mais ciano/azul no córtex, mais branco nas partículas brilhantes
    const cr = Math.random();
    colorIdx[i] = boost[i] > 1 ? (Math.random() < 0.5 ? 3 : 0)
                : cr < 0.42 ? 0 : cr < 0.7 ? 1 : cr < 0.92 ? 2 : 3;
  }

  buildConnections();
}

// Conexões luminosas discretas: cada nó da amostra liga-se aos vizinhos
// mais próximos (calculado uma vez; a geometria gira junto com o cérebro).
function buildConnections() {
  const nodes = [];
  for (let i = 0; i < total && nodes.length < CONNECTION_NODES; i++) {
    if (kind[i] === 0) nodes.push(i);
  }

  const pairs = [];
  for (let ii = 0; ii < nodes.length; ii++) {
    const i = nodes[ii];
    const best = [];
    for (let jj = 0; jj < nodes.length; jj++) {
      if (jj === ii) continue;
      const j = nodes[jj];
      const dx = bx[i] - bx[j], dy = by[i] - by[j], dz = bz[i] - bz[j];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (best.length < NEIGHBORS) {
        best.push([d2, j]);
        best.sort((a, b) => a[0] - b[0]);
      } else if (d2 < best[NEIGHBORS - 1][0]) {
        best[NEIGHBORS - 1] = [d2, j];
        best.sort((a, b) => a[0] - b[0]);
      }
    }
    for (const [, j] of best) {
      if (i < j) pairs.push([i, j]);
    }
  }

  connCount = pairs.length;
  connA = new Uint32Array(connCount);
  connB = new Uint32Array(connCount);
  for (let c = 0; c < connCount; c++) {
    connA[c] = pairs[c][0];
    connB[c] = pairs[c][1];
  }
}

// ---------------------------------------------------------------------------
// Sprites pré-renderizados (um por cor): drawImage é bem mais barato que arc()
// ---------------------------------------------------------------------------
function buildSprites() {
  sprites = PALETTE.map(([r, g, b]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g2 = c.getContext('2d');
    const grd = g2.createRadialGradient(16, 16, 0, 16, 16, 16);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.22, `rgba(${r},${g},${b},0.95)`);
    grd.addColorStop(0.55, `rgba(${r},${g},${b},0.3)`);
    grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
    g2.fillStyle = grd;
    g2.fillRect(0, 0, 32, 32);
    return c;
  });
}

// ---------------------------------------------------------------------------
// Canvas / responsividade
// ---------------------------------------------------------------------------
function resize() {
  const rect = coreCanvas.getBoundingClientRect();
  width = rect.width;
  height = rect.height;
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);

  coreCanvas.width = Math.max(width * dpr, 1);
  coreCanvas.height = Math.max(height * dpr, 1);
  coreCanvas.style.width = width + 'px';
  coreCanvas.style.height = height + 'px';

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  centerX = width / 2;
  centerY = height / 2;
  // Cérebro ocupa ~80% da menor dimensão do container
  scale = Math.min(width, height) * 0.42;
}

// ---------------------------------------------------------------------------
// Estados e impulsos
// ---------------------------------------------------------------------------
function setState(name) {
  if (STATES[name]) target = STATES[name];
}

function updateImpulseAxes() {
  for (const s of impulses) {
    const d = randomDir();
    s.ax = d[0]; s.ay = d[1]; s.az = d[2];
  }
}

function adjustPerf(frameMs) {
  perfFrames++;
  perfTime += frameMs;
  if (perfFrames < 60) return;
  const avg = perfTime / perfFrames;
  perfFrames = 0;
  perfTime = 0;

  if (avg > 24 && active > MIN_COUNT) {
    active = Math.max(MIN_COUNT, Math.floor(active * 0.85));
  } else if (avg < 14 && active < total) {
    active = Math.min(total, Math.floor(active * 1.05) + 1);
  }
}

// ---------------------------------------------------------------------------
// Loop principal
// ---------------------------------------------------------------------------
function draw() {
  if (!running) return;

  const now = performance.now();
  const delta = Math.min(now - lastTime, 50);
  lastTime = now;
  time += delta * cur.speed;

  // Suaviza transição entre estados
  const k = 1 - Math.pow(0.97, delta / 16);
  cur.speed = lerp(cur.speed, target.speed, k);
  cur.intensity = lerp(cur.intensity, target.intensity, k);
  cur.breath = lerp(cur.breath, target.breath, k);
  cur.impulseSpeed = lerp(cur.impulseSpeed, target.impulseSpeed, k);
  cur.flick = lerp(cur.flick, target.flick, k);

  // Canais de impulso: quantos ficam ativos conforme o estado
  for (let i = 0; i < IMPULSE_SLOTS; i++) {
    const s = impulses[i];
    const goal = i < target.impulses ? 1 : 0;
    s.amp = lerp(s.amp || 0, goal, k);
  }

  ctx.clearRect(0, 0, width, height);

  const cy = Math.cos(ROT_AMP * Math.sin(time * ROT_SPEED));
  const sy_ = Math.sin(ROT_AMP * Math.sin(time * ROT_SPEED));
  const cxr = Math.cos(TILT_X + 0.06 * Math.sin(time * ROT_SPEED * 0.8));
  const sxr = Math.sin(TILT_X + 0.06 * Math.sin(time * ROT_SPEED * 0.8));

  const breath = 1 + cur.breath * Math.sin(time * 0.0009);
  const globalLight = cur.intensity * (1 + 0.08 * Math.sin(time * 0.0012));

  const S = scale * breath;
  const hw = width / 2 + 6, hh = height / 2 + 6;

  // --- pass 1: projeção + brilho de cada partícula ---
  for (let i = 0; i < active; i++) {
    const oscil = 1 + 0.008 * Math.sin(time * oscSpd[i] + phase[i]);
    const x = bx[i] * oscil;
    const y = (by[i] - 0.1) * oscil;   // centraliza verticalmente
    const z = bz[i] * oscil;

    // rotação em Y, depois leve inclinação em X
    const x1 = x * cy + z * sy_;
    const z1 = -x * sy_ + z * cy;
    const y1 = y * cxr - z1 * sxr;
    const z2 = y * sxr + z1 * cxr;

    // perspectiva suave
    const persp = 1 / (1 - 0.18 * z2);
    sk[i] = persp;
    sx[i] = centerX + x1 * persp * S;
    sy[i] = centerY - y1 * persp * S;  // Y do cérebro cresce para cima

    // profundidade: frente mais brilhante
    const depth = clamp(0.35 + 0.65 * (z2 + 1.2) / 2.4, 0.2, 1);

    // cintilação individual
    const flick = 1 + cur.flick * Math.sin(time * flickSpd[i] + phase[i]);

    // impulsos: frente de luz percorrendo a anatomia (usa coordenadas base)
    let imp = 0;
    for (let s = 0; s < IMPULSE_SLOTS; s++) {
      const sl = impulses[s];
      if (sl.amp < 0.01) continue;
      const frac = (time * cur.impulseSpeed + sl.offset) % 1;
      const front = frac * 2.8 - 1.4;
      const proj = bx[i] * sl.ax + by[i] * sl.ay + bz[i] * sl.az;
      const dd = (proj - front) / 0.1;
      imp += Math.exp(-dd * dd) * sl.amp;
    }

    const kindMul = kind[i] === 0 ? 1 : kind[i] === 1 ? 0.45 : kind[i] === 2 ? 0.85
                  : kind[i] === 3 ? 0.75 : 0.35;

    let a = baseA[i] * kindMul * depth * flick * globalLight * boost[i] * (1 + 1.4 * imp);
    sa[i] = a > 1 ? 1 : a;
  }

  // --- pass 2: conexões discretas ---
  ctx.globalCompositeOperation = 'source-over';
  ctx.beginPath();
  for (let c = 0; c < connCount; c++) {
    const a = connA[c], b = connB[c];
    if (a >= active || b >= active) continue;
    ctx.moveTo(sx[a], sy[a]);
    ctx.lineTo(sx[b], sy[b]);
  }
  ctx.strokeStyle = `rgba(0, 190, 255, ${0.07 * cur.intensity})`;
  ctx.lineWidth = 0.6;
  ctx.stroke();

  // --- pass 3: partículas (aditivo, para o brilho holográfico) ---
  ctx.globalCompositeOperation = 'lighter';
  const sizeScale = clamp(Math.min(width, height) / 720, 0.7, 1.5);

  for (let i = 0; i < active; i++) {
    const a = sa[i];
    if (a < 0.03) continue;
    const x = sx[i], y = sy[i];
    if (x < -10 || x > width + 10 || y < -10 || y > height + 10) continue;

    const r = pSize[i] * sk[i] * sizeScale;
    const spr = sprites[colorIdx[i]];

    ctx.globalAlpha = a;
    // glow maior para partículas mais intensas
    const g = r * (a > 0.6 ? 2.6 : 1.8);
    ctx.drawImage(spr, x - g, y - g, g * 2, g * 2);
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  adjustPerf(delta);
  animId = requestAnimationFrame(draw);
}

// ---------------------------------------------------------------------------
// API pública (mesma assinatura de antes: start / stop; setState é novo)
// ---------------------------------------------------------------------------
function start() {
  if (running) return;
  running = true;
  resize();
  buildSprites();
  buildBrain(TARGET_COUNT);
  updateImpulseAxes();
  lastTime = performance.now();
  animId = requestAnimationFrame(draw);
}

function stop() {
  running = false;
  if (animId) cancelAnimationFrame(animId);
  animId = null;
}

window.addEventListener('resize', resize);

export { start, stop, setState };
