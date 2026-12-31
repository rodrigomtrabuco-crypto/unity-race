// ===== 02 · procedural textures ===========================================
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function texFrom(canvas, repeat) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}

// Facade: concrete + window grid. Returns { map, emissive }.
function makeFacade() {
  const S = 256, cols = 9, rows = 11;
  const map = makeCanvas(S, S), emi = makeCanvas(S, S);
  const m = map.getContext('2d'), e = emi.getContext('2d');
  const base = 158 + Math.random() * 44;
  m.fillStyle = `rgb(${base | 0},${(base + 6) | 0},${(base + 16) | 0})`;
  m.fillRect(0, 0, S, S);
  // concrete grain
  for (let i = 0; i < 2600; i++) {
    const v = 90 + Math.random() * 90;
    m.fillStyle = `rgba(${v},${v},${v + 8},${0.05 + Math.random() * 0.1})`;
    m.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 3, 1 + Math.random() * 3);
  }
  // floor bands
  for (let r = 0; r < rows; r++) {
    m.fillStyle = 'rgba(46,54,68,0.18)';
    m.fillRect(0, (r / rows) * S, S, 2);
  }
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S);
  const cw = S / cols, ch = S / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + cw * 0.22, y = r * ch + ch * 0.22;
      const w = cw * 0.56, h = ch * 0.5;
      m.fillStyle = '#1a2432';
      m.fillRect(x, y, w, h);
      m.fillStyle = 'rgba(150,170,195,0.18)';
      m.fillRect(x, y, w, 1.5);
      if (Math.random() < 0.42) {
        const warm = Math.random() < 0.6;
        const col = warm ? [255, 214, 150] : [176, 216, 255];
        const a = 0.55 + Math.random() * 0.45;
        e.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${a})`;
        e.fillRect(x, y, w, h);
        m.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.22 * a})`;
        m.fillRect(x, y, w, h);
      }
    }
  }
  return { map: texFrom(map), emissive: texFrom(emi) };
}

// Neon billboard strip.
function makeSign() {
  const W = 512, H = 128;
  const c = makeCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = '#05070c'; x.fillRect(0, 0, W, H);
  const grad = x.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#1b2a4d'); grad.addColorStop(0.5, '#0a1224'); grad.addColorStop(1, '#1b2a4d');
  x.fillStyle = grad; x.fillRect(4, 4, W - 8, H - 8);
  x.strokeStyle = 'rgba(90,150,255,0.85)'; x.lineWidth = 4; x.strokeRect(6, 6, W - 12, H - 12);
  x.font = '800 62px ui-sans-serif,system-ui,Arial';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.shadowColor = '#59a8ff'; x.shadowBlur = 22;
  x.fillStyle = '#eaf4ff'; x.fillText('UNITY', W / 2, H / 2 + 2);
  x.shadowBlur = 0;
  x.fillStyle = 'rgba(24,214,196,0.9)';
  x.fillRect(30, H - 26, W - 60, 3);
  return texFrom(c);
}

// Radial glow used for light pools and underglow.
function makeGlow() {
  const S = 128, c = makeCanvas(S, S), x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,240,210,0.55)');
  g.addColorStop(1, 'rgba(255,235,200,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Tileable value noise for wet-road ripples.
function makeNoise() {
  const S = 128, c = makeCanvas(S, S), x = c.getContext('2d');
  const img = x.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = 120 + Math.random() * 135;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  // soften by drawing scaled-down copies back up
  const s2 = makeCanvas(32, 32), c2 = s2.getContext('2d');
  c2.drawImage(c, 0, 0, 32, 32);
  x.globalAlpha = 0.75; x.drawImage(s2, 0, 0, S, S); x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// Soft vertical rain streak.
function makeRainSprite() {
  const W = 8, H = 64, c = makeCanvas(W, H), x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(200,225,255,0)');
  g.addColorStop(0.5, 'rgba(200,225,255,0.85)');
  g.addColorStop(1, 'rgba(200,225,255,0)');
  x.fillStyle = g; x.fillRect(2, 0, 3, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Asphalt with lane markings, used when the planar reflection is off.
function makeRoadTexture() {
  const W = 256, H = 512, c = makeCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = '#1a2028'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 5000; i++) {
    const v = 20 + Math.random() * 45;
    x.fillStyle = `rgba(${v},${v + 3},${v + 8},${0.25 + Math.random() * 0.4})`;
    x.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  const m = W / 28;                        // pixels per metre across the road
  const line = (xm, wm) => { x.fillStyle = '#d9e2ec'; x.fillRect(xm * m - wm * m / 2, 0, wm * m, H); };
  line(0.8, 0.32); line(27.2, 0.32);       // edge lines
  const dashH = (7 / 40) * H;              // 7 m of dash in a 40 m tile
  for (const xm of [7, 14, 21]) {
    x.fillStyle = '#cfd8e2';
    x.fillRect(xm * m - 0.16 * m / 2, 0, 0.16 * m, dashH);
  }
  const t = texFrom(c, true);
  t.repeat.set(1, 19);
  return t;
}
