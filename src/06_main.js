// ===== 06 · renderer, post-processing, quality, input, loop ================
const $ = (id) => document.getElementById(id);
const container = $('game');

const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || Math.min(window.innerWidth, window.innerHeight) < 620;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.6 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb8cee0, 0.0032);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.4, 1400);
camera.position.set(0, 6, 12);

// ---- lights
const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x3a4450, 1.0);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d4, 2.4);
sun.position.set(60, 90, 40);
scene.add(sun);
const fill = new THREE.DirectionalLight(0x88aaff, 0.4);
fill.position.set(-50, 30, -60);
scene.add(fill);

// ---- sky + environment
const sky = makeSky();
scene.add(sky);
const envScene = new THREE.Scene();
const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), sky.material);
envScene.add(envSky);
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

// ---- textures shared
const glowTex = makeGlow();
const noiseTex = makeNoise();
const rainTex = makeRainSprite();

// ---- ground under everything
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 1600).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x0d1118, roughness: 0.95, metalness: 0.0 })
);
ground.position.y = -0.08;
scene.add(ground);

// ---- wet road with planar reflection
RoadShader.uniforms.uNoise.value = noiseTex;
const road = new Reflector(new THREE.PlaneGeometry(ROAD_HALF * 2, 760), {
  clipBias: 0.0035,
  textureWidth: isMobile ? 256 : 512,
  textureHeight: isMobile ? 256 : 512,
  color: 0xffffff,
  shader: RoadShader
});
road.rotation.x = -Math.PI / 2;
road.position.y = 0;
scene.add(road);

// fallback road for the lightest quality preset (no second scene render)
const plainRoad = new THREE.Mesh(
  new THREE.PlaneGeometry(ROAD_HALF * 2, 760).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ map: makeRoadTexture(), color: 0x9aa6b4, fog: true })
);
plainRoad.position.y = 0;
plainRoad.visible = false;
scene.add(plainRoad);

// ---- city + car
const city = createCity(scene, glowTex, noiseTex, rainTex);
const car = createCar(glowTex);
scene.add(car.group);

// ---- post: bloom + tone mapping + colour grade
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight), 0.62, 0.55, 0.85
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const ColorCorrectShader = {
  uniforms: {
    tDiffuse: { value: null }, uSat: { value: 1.05 }, uContrast: { value: 1.04 },
    uTint: { value: new THREE.Vector3(1, 1, 1) }, uVig: { value: 0.45 }, uFlash: { value: 0 }
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uSat, uContrast, uVig, uFlash; uniform vec3 uTint;
    varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c *= uTint;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      c = (c - 0.5) * uContrast + 0.5;
      float d = length(vUv - 0.5) * 1.35;
      c *= mix(1.0, smoothstep(1.05, 0.28, d), uVig * 0.55);
      c += uFlash * vec3(0.55, 0.68, 0.95) * 0.12;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`
};
const cc = new ShaderPass(ColorCorrectShader);
composer.addPass(cc);

// ---- quality tiers
const Q_PRESETS = [
  { name: 'Leve', dpr: 1, refl: 0, reflEvery: 1, bloom: false, bloomScale: 0.5, cones: false, rain: 0.3, glow: false },
  { name: 'Médio', dpr: Math.min(window.devicePixelRatio || 1, 1.35), refl: 192, reflEvery: 3, bloom: true, bloomScale: 0.5, cones: false, rain: 0.6, glow: true },
  { name: 'Alto', dpr: Math.min(window.devicePixelRatio || 1, 2), refl: 512, reflEvery: 1, bloom: true, bloomScale: 1, cones: true, rain: 1, glow: true }
];

const q = {
  tier: isMobile ? 1 : 2,
  auto: true,
  dpr: 1, refl: 0, reflEvery: 1, bloom: true, bloomScale: 1, cones: true, rain: 1, glow: true
};
function applyQuality() {
  const preset = Q_PRESETS[clamp(q.tier, 0, 2)];
  q.dpr = preset.dpr;
  q.refl = preset.refl;
  q.reflEvery = preset.reflEvery;
  q.bloom = preset.bloom;
  q.bloomScale = preset.bloomScale;
  q.cones = preset.cones;
  q.rain = preset.rain;
  q.glow = preset.glow;

  renderer.setPixelRatio(q.dpr);

  // planar reflection: off = no second scene render at all
  const rt = road.getRenderTarget && road.getRenderTarget();
  if (rt && rt.setSize && q.refl > 0) rt.setSize(q.refl, q.refl);
  road.visible = q.refl > 0;
  plainRoad.visible = q.refl <= 0;
  const lvNow = (LEVELS[state.level] || LEVELS[0]);
  const wetNow = lvNow.wet || 0;
  plainRoad.material.color.setRGB(0.55 + 0.25 * wetNow, 0.6 + 0.25 * wetNow, 0.68 + 0.22 * wetNow);

  bloom.enabled = q.bloom;
  bloom.strength = (LEVELS[state.level] || LEVELS[0]).bloom * (q.tier >= 2 ? 1 : 0.8);

  city.M.cone.visible = q.cones && (city.level.cone || 0) > 0.001;
  city.M.pool.visible = q.tier > 0 && (city.level.pool || 0) > 0.001;
  city.M.sign.visible = true;
  city.lightsVisible && city.lightsVisible(q.glow);
  const rainBase = (LEVELS[state.level] || LEVELS[0]).rain || 0;
  city.setRain(Math.round(rainBase * q.rain), state.z);

  onResize();
  emit('quality', { tier: q.tier, dpr: q.dpr, reflection: q.refl, bloom: bloom.enabled, name: preset.name });
  const chip = document.querySelector('#quality .qchip.on');
  if (chip) chip.classList.remove('on');
  const sel = document.querySelectorAll('#quality .qchip')[q.auto ? 3 : q.tier];
  if (sel) sel.classList.add('on');
}

// reflection is the most expensive pass: cadence comes from the quality preset
const origReflect = road.onBeforeRender.bind(road);
let reflFrame = 0;
road.onBeforeRender = function (r, sc, c) {
  reflFrame++;
  if (q.reflEvery > 1 && (reflFrame % q.reflEvery) !== 0) return;
  origReflect(r, sc, c);
};

// ---- game modes
const MODES = [
  { id: 'livre', name: 'Livre', sub: 'Bates e continuas. Só conduzes.' },
  { id: 'sobrevivencia', name: 'Sobrevivência', sub: 'Uma batida e acaba.' },
  { id: 'resistencia', name: 'Resistência', sub: 'Acaba quando o dano chega a 100%.' }
];

// ---- state
const input = { steer: 0, gas: false, brake: false, hand: false };
const state = {
  level: 0, distance: 0, speed: 0, x: 0, z: 0, flash: 0,
  best: {}, running: false, shake: 0,
  heading: 0, slipX: 0, slipZ: 0, hitFlash: 0, hits: 0,
  mode: 'livre', over: false
};
try { state.best = JSON.parse(localStorage.getItem('unityrace.best') || '{}'); } catch (e) { state.best = {}; }

// ---- integration hooks (specialist modules plug in here; see README in src/)
const hooks = { frame: [], level: [], collision: [], damage: [], quality: [] };
function emit(name, payload) {
  const list = hooks[name];
  if (!list) return;
  for (let i = 0; i < list.length; i++) {
    try { list[i](payload); } catch (e) { console.warn('hook ' + name + ' failed', e); }
  }
}

function saveBest() {
  try { localStorage.setItem('unityrace.best', JSON.stringify(state.best)); } catch (e) { }
}

// ---- level application
function applyLevel(i, keepPosition) {
  state.level = ((i % LEVELS.length) + LEVELS.length) % LEVELS.length;
  const lv = LEVELS[state.level];
  if (!keepPosition) state.distance = 0;

  scene.fog.color.setHex(lv.fog);
  scene.fog.density = lv.fogD;
  hemi.color.setHex(lv.hemi[0]);
  hemi.groundColor.setHex(lv.hemi[1]);
  hemi.intensity = lv.hemi[2];
  sun.color.setHex(lv.sunColor);
  sun.intensity = lv.sunInt;
  sun.position.set(lv.sunDir[0] * 140, lv.sunDir[1] * 140, lv.sunDir[2] * 140);

  const su = sky.material.uniforms;
  su.uTop.value.setHex(lv.sky.top);
  su.uBottom.value.setHex(lv.sky.bottom);
  su.uSun.value.set(...lv.sunDir);
  su.uSunColor.value.setHex(lv.sky.sun);
  su.uSunPow.value = lv.sky.sunPow;
  su.uSunStr.value = lv.sky.sunStr;
  su.uStars.value = lv.sky.stars;
  su.uExp.value = lv.sky.exp;

  const ru = road.material.uniforms;
  ru.uWet.value = lv.wet;
  ru.uFogColor.value.setHex(lv.fog);
  ru.uFogD.value = lv.fogD;
  ru.uBase.value.setHex(lv.roadTint || 0x151a22).multiplyScalar(0.62 + 0.38 * (1 - lv.wet));

  city.applyLevel(lv, state.level + 1);
  city.buildWorld(state.z + 40);
  city.resetTraffic(state.z);
  city.setRain(Math.round(lv.rain * (q.tier >= 2 ? 1 : 0.6)), state.z);
  car.setLevel(lv);

  bloom.strength = lv.bloom * (q.tier >= 2 ? 1 : 0.85);
  cc.uniforms.uSat.value = lv.sat;
  cc.uniforms.uContrast.value = lv.contrast;
  cc.uniforms.uTint.value.set(lv.tint[0], lv.tint[1], lv.tint[2]);
  cc.uniforms.uVig.value = 0.42 + lv.windowGlow * 0.08;
  renderer.toneMappingExposure = lv.exposure;

  if (envRT) envRT.dispose();
  envRT = pmrem.fromScene(envScene, 0);
  scene.environment = envRT.texture;

  $('lvlName').innerHTML = `Nível ${state.level + 1}/${LEVEL_COUNT} · ${lv.name}<small>${lv.sub}</small>`;
  $('distBox').innerHTML = `Distância<b><span id="dist">0</span> m</b>`;
  $('prog').style.width = '0%';
  emit('level', { level: lv, index: state.level });
  applyQuality();
}

// ---- HUD
let hudT = 0;
function updateHud(dt) {
  hudT += dt;
  if (hudT < 0.09) return;
  hudT = 0;
  const lv = LEVELS[state.level];
  $('spd').textContent = Math.round(state.speed * 3.6);
  const d = Math.floor(state.distance);
  $('dist').textContent = d >= 1000 ? (d / 1000).toFixed(2) + ' km' : d + ' m';
  $('prog').style.width = clamp((state.distance / lv.target) * 100, 0, 100) + '%';
}

// ---- toast
let toastTimer = 0;
function toast(title, sub) {
  const el = $('toast');
  el.querySelector('h2').textContent = title;
  el.querySelector('p').textContent = sub || '';
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
}

// ---- start / stop
function startRun(i) {
  applyLevel(i, false);
  state.speed = 0;
  state.x = 0;
  state.z = 0;
  state.heading = 0;
  state.slipX = 0; state.slipZ = 0;
  state.hits = 0; state.hitFlash = 0;
  state.running = true;
  state.over = false;
  $('gameover').classList.remove('on');
  $('menu').classList.add('hide');
  $('hud').classList.add('on');
  $('touch').classList.toggle('on', isMobile || 'ontouchstart' in window);
  const md = MODES.find(m => m.id === state.mode) || MODES[0];
  toast(`NÍVEL ${state.level + 1} · ${md.name.toUpperCase()}`, LEVELS[state.level].name);
}

function bestKey() { return 'unityrace.best.' + state.mode + '.' + state.level; }

function endRun(reason) {
  if (!state.running || state.over) return;
  state.over = true;
  state.running = false;
  const lv = LEVELS[state.level];
  const score = Math.floor(state.distance);
  let best = 0;
  try { best = parseInt(localStorage.getItem(bestKey()) || '0', 10) || 0; } catch (e) { best = 0; }
  if (score > best) {
    best = score;
    try { localStorage.setItem(bestKey(), String(best)); } catch (e) { }
  }
  $('goTitle').textContent = reason || 'FIM';
  $('goScore').textContent = score + ' m';
  $('goBest').textContent = `Nível ${state.level + 1} · ${lv.name} · melhor ${best} m`;
  $('gameover').classList.add('on');
  $('touch').classList.remove('on');
  $('hud').classList.remove('on');
}

function restartRun() {
  $('gameover').classList.remove('on');
  state.over = false;
  startRun(state.level);
}

function openMenu() {
  state.running = false;
  $('menu').classList.remove('hide');
  $('hud').classList.remove('on');
  $('touch').classList.remove('on');
  buildLevelCards();
}

// ---- menu cards
let selected = 0;
try { selected = Math.min(parseInt(localStorage.getItem('unityrace.progress') || '0', 10) || 0, LEVEL_COUNT - 1); } catch (e) { selected = 0; }
let chapter = Math.floor(selected / 50);

function buildQualityChips() {
  const wrap = $('quality');
  if (!wrap) return;
  wrap.innerHTML = '';
  ['Leve', 'Médio', 'Alto', 'Auto'].forEach((label, i) => {
    const b = document.createElement('button');
    b.className = 'qchip' + ((q.auto ? i === 3 : i === q.tier) ? ' on' : '');
    b.textContent = label;
    b.onclick = () => {
      if (i === 3) { q.auto = true; q.tier = isMobile ? 1 : 2; }
      else { q.auto = false; q.tier = i; }
      try { localStorage.setItem('unityrace.quality', i === 3 ? 'auto' : String(i)); } catch (e) { }
      applyQuality();
      buildQualityChips();
      toast('QUALIDADE ' + label.toUpperCase(), i === 3 ? 'Escolhida automaticamente' : 'Escolhida por ti');
    };
    wrap.appendChild(b);
  });
}

function buildModeChips() {
  const wrap = $('modes');
  wrap.innerHTML = '';
  MODES.forEach(m => {
    const b = document.createElement('button');
    b.className = 'mode' + (m.id === state.mode ? ' on' : '');
    b.innerHTML = `<b>${m.name}</b><small>${m.sub}</small>`;
    b.onclick = () => { state.mode = m.id; buildModeChips(); };
    wrap.appendChild(b);
  });
}

function buildLevelCards() {
  const wrap = $('levels');
  wrap.innerHTML = '';
  const chips = document.createElement('div');
  chips.className = 'chips';
  const nCh = Math.ceil(LEVEL_COUNT / 50);
  for (let c = 0; c < nCh; c++) {
    const b = document.createElement('button');
    b.className = 'chip' + (c === chapter ? ' on' : '');
    b.textContent = `${c * 50 + 1}–${Math.min((c + 1) * 50, LEVEL_COUNT)}`;
    b.onclick = () => { chapter = c; buildLevelCards(); };
    chips.appendChild(b);
  }
  wrap.appendChild(chips);

  const grid = document.createElement('div');
  grid.className = 'lvlgrid';
  for (let i = chapter * 50; i < Math.min((chapter + 1) * 50, LEVEL_COUNT); i++) {
    const lv = LEVELS[i];
    const b = document.createElement('button');
    b.className = 'lvl' + (i === selected ? ' sel' : '');
    b.innerHTML = `<span class="sw" style="background:${lv.swatch}"></span><b>${i + 1}</b><small>${lv.theme}</small>`;
    b.title = `${lv.name} — ${lv.sub}`;
    b.onclick = () => { selected = i; startRun(i); };
    grid.appendChild(b);
  }
  wrap.appendChild(grid);

  const lv = LEVELS[selected];
  $('nextBtn').textContent = `Nível ${selected + 1} · ${lv.name}`;
  $('selInfo').textContent = `${lv.name} — ${lv.sub} · objetivo ${lv.target} m`;
  buildModeChips();
  buildQualityChips();
}

$('playBtn').addEventListener('click', () => startRun(selected));
$('nextBtn').addEventListener('click', () => {
  selected = (selected + 1) % LEVEL_COUNT;
  chapter = Math.floor(selected / 50);
  buildLevelCards();
});
$('menuBtn').addEventListener('click', openMenu);

// ---- keyboard
const keys = {};
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'Escape') openMenu();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
function readKeys() {
  const left = keys.KeyA || keys.ArrowLeft;
  const right = keys.KeyD || keys.ArrowRight;
  input.steer = (right ? 1 : 0) - (left ? 1 : 0);
  input.gas = !!(keys.KeyW || keys.ArrowUp);
  input.brake = !!(keys.KeyS || keys.ArrowDown);
  input.hand = !!keys.Space;
}

// ---- touch
function bindTouch(id, on, off) {
  const el = $(id);
  const down = (e) => { e.preventDefault(); el.classList.add('hit'); on(); };
  const up = (e) => { e.preventDefault(); el.classList.remove('hit'); off(); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
}
let tSteerL = false, tSteerR = false, tGas = false, tBrake = false;
bindTouch('tLeft', () => tSteerL = true, () => tSteerL = false);
bindTouch('tRight', () => tSteerR = true, () => tSteerR = false);
bindTouch('tGas', () => tGas = true, () => tGas = false);
bindTouch('tBrake', () => tBrake = true, () => tBrake = false);
function readTouch() {
  if (tSteerL || tSteerR || tGas || tBrake) {
    input.steer = (tSteerR ? 1 : 0) - (tSteerL ? 1 : 0);
    input.gas = tGas;
    input.brake = tBrake;
  }
}

// ---- resize
function onResize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.fov = w / h < 1 ? 74 : 62;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloom.setSize(w, h);
}
addEventListener('resize', onResize);
addEventListener('orientationchange', () => setTimeout(onResize, 250));

// ---- driving physics: a car, not an arcade racer.
// Pull is strongest low down and fades as speed builds; the rear tyres can only
// put so much of it down; braking is about 1g; drag rises with the square of speed.
const BRAKE_ACCEL = 10.5;                 // m/s^2, ~1.07g on good tyres
const TRACTION_ACCEL = 6.9;               // m/s^2, grip-limited launch
const TORQUE_ACCEL = 8.2;                 // m/s^2, peak engine pull in first gear

function driveAccel(v, maxS) {
  const k = clamp(v / maxS, 0, 1);
  const torque = TORQUE_ACCEL * (1 - 0.82 * Math.pow(k, 1.9));
  const traction = v < 22 ? TRACTION_ACCEL : 99;
  return Math.max(0.35, Math.min(torque, traction));
}

function dragAccel(v, maxS) {
  const k = clamp(v / maxS, 0, 1);
  return 0.22 + 0.62 * k * k;             // rolling resistance + aero
}

// analytic acceleration test, so the numbers can be checked on the live page
function simAccel(maxS) {
  const dt = 1 / 60;
  let v = 0, t = 0, t100 = null, t200 = null;
  for (let i = 0; i < 3600; i++) {
    v = Math.min(maxS, v + (driveAccel(v, maxS) - dragAccel(v, maxS)) * dt);
    t += dt;
    if (t100 === null && v * 3.6 >= 100) t100 = +t.toFixed(2);
    if (t200 === null && v * 3.6 >= 200) t200 = +t.toFixed(2);
    if (v >= maxS - 0.02) break;
  }
  return { maxSpeedKmh: Math.round(maxS * 3.6), t0to100: t100, t0to200: t200,
           tToTop: +t.toFixed(1), topKmh: Math.round(v * 3.6) };
}

// ---- main loop
const clock = new THREE.Clock();
let elapsed = 0, frames = 0, fpsT = 0, fps = 60, downgrades = 0;
const camPos = new THREE.Vector3(0, 6, 12);
const camLook = new THREE.Vector3(0, 1.6, -14);

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  const lv = LEVELS[state.level];

  if (state.running) {
    readKeys();
    readTouch();
    if (AUTO) { input.gas = true; input.steer = Math.sin(elapsed * 0.55) * 0.55; }

    // --- longitudinal: real torque curve, traction limit, ~1g braking, aero drag
    const maxS = lv.maxSpeed;
    if (input.gas) state.speed += driveAccel(state.speed, maxS) * dt;
    if (input.brake) state.speed -= (state.speed > 1 ? BRAKE_ACCEL : 6) * dt;
    if (input.hand) state.speed -= 5.5 * dt;
    state.speed -= dragAccel(state.speed, maxS) * dt;
    state.speed = clamp(state.speed, 0, maxS);

    // --- steering: yaw rate builds with speed, then the car starts to slide
    const gripLat = (input.hand ? 1.6 : 7.2) * lv.grip;
    const yawRate = input.steer * 2.05 * clamp(state.speed / 11, 0, 1)
      * (1 - 0.32 * state.speed / maxS) * (input.hand ? 1.35 : 1) * lv.grip;
    state.heading += yawRate * dt;

    // centrifugal slide: the faster and tighter the turn, the more the tail steps out
    const rx = Math.cos(state.heading), rz = Math.sin(state.heading);
    const slide = yawRate * state.speed * dt * (1.5 - lv.grip * 0.55);
    state.slipX += rx * slide;
    state.slipZ += rz * slide;
    const k = Math.exp(-gripLat * dt);
    state.slipX *= k; state.slipZ *= k;

    // --- integrate along the heading + slip
    const fx = Math.sin(state.heading), fz = -Math.cos(state.heading);
    const vx = fx * state.speed + state.slipX;
    const vz = fz * state.speed + state.slipZ;
    state.x += vx * dt;
    state.z += vz * dt;
    state.distance += Math.max(0, state.speed) * dt;

    // collisions (car vs traffic, kerbs, poles, buildings, parked cars) are
    // handled by the collision module (src/10_collision.js) on the 'frame' hook.

    // --- game over: survival (any hit) and endurance (damage at 100%)
    if (state.mode === 'resistencia') {
      const dmgApi = window.UnityRace && window.UnityRace.damage;
      if (dmgApi && typeof dmgApi.health === 'number' && dmgApi.health <= 0.002) endRun('DESTRUÍDO');
    }

    // --- level complete
    if (state.distance >= lv.target) {
      state.best[state.level] = Math.max(state.best[state.level] || 0, Math.floor(state.distance));
      saveBest();
      try {
        const done = Math.max(parseInt(localStorage.getItem('unityrace.progress') || '0', 10), state.level + 1);
        localStorage.setItem('unityrace.progress', String(Math.min(done, LEVEL_COUNT - 1)));
      } catch (e) { }
      toast('NÍVEL COMPLETO', 'A seguir: ' + LEVELS[(state.level + 1) % LEVELS.length].name);
      applyLevel(state.level + 1, false);
    }
  }

  // --- car transform
  car.group.position.set(state.x, 0, state.z);
  car.group.rotation.y = Math.PI - state.heading;
  car.update(dt, state.speed);

  // --- camera chase
  const shakeX = (Math.random() - 0.5) * state.shake;
  const shakeY = (Math.random() - 0.5) * state.shake;
  state.shake = Math.max(0, state.shake - dt * 6);
  const cfx = Math.sin(state.heading), cfz = -Math.cos(state.heading);
  const back = 9.2 + state.speed * 0.03;
  camPos.set(
    state.x - cfx * back + shakeX,
    3.9 + state.speed * 0.008 + shakeY,
    state.z - cfz * back
  );
  camera.position.lerp(camPos, 1 - Math.exp(-11 * dt));
  camLook.set(state.x + cfx * 14, 1.15, state.z + cfz * 14);
  camera.lookAt(camLook);
  camera.fov = damp(camera.fov, (window.innerWidth / window.innerHeight < 1 ? 74 : 62) + state.speed * 0.11, 3, dt);
  camera.updateProjectionMatrix();

  // --- world follow
  sky.position.set(camera.position.x, 0, camera.position.z);
  ground.position.z = state.z - 300;
  road.position.z = state.z - 300;
  plainRoad.position.z = state.z - 300;
  city.recycle(state.z);
  city.updateTraffic(dt, state.z);
  city.updateRain(dt, state.z);

  const ru = road.material.uniforms;
  ru.uCamPos.value.copy(camera.position);
  ru.uTime.value = elapsed;
  sky.material.uniforms.uTime.value = elapsed;

  // --- storm flashes
  if (lv.storm) {
    if (Math.random() < dt * 0.28) state.flash = 1;
  }
  state.flash = Math.max(0, state.flash - dt * 3.2);
  hemi.intensity = lv.hemi[2] * (1 + state.flash * 5);
  state.hitFlash = Math.max(0, state.hitFlash - dt * 3);
  cc.uniforms.uFlash.value = Math.max(state.flash, state.hitFlash * 0.55);
  renderer.toneMappingExposure = lv.exposure * (1 + state.flash * 0.4);

  // --- frame hook runs before drawing so modules can pose the car/camera
  emit('frame', { dt, speed: state.speed, x: state.x, z: state.z, heading: state.heading });

  // --- render
  if (bloom.enabled) composer.render(); else renderer.render(scene, camera);

  // --- hud + fps
  updateHud(dt);
  frames++; fpsT += dt;
  if (fpsT > 1.2) {
    fps = frames / fpsT; frames = 0; fpsT = 0;
    if (q.auto && q.tier > 0 && fps < 46) {
      q.tier--; applyQuality();
      if (q.tier === 0) toast('QUALIDADE LEVE', 'O aparelho estava a engasgar');
    }
    if ($('fps').style.display === 'block') $('fps').textContent = fps.toFixed(0) + ' fps · tier ' + q.tier;
  }
}

// ---- boot
const params = new URLSearchParams(location.search);
const AUTO = params.get('auto') === '1';
if (params.get('debug') === '1') $('fps').style.display = 'block';
try {
  const savedQ = localStorage.getItem('unityrace.quality');
  if (savedQ === null || savedQ === 'auto') { q.auto = true; q.tier = isMobile ? 1 : 2; }
  else { const n = parseInt(savedQ, 10); if (!isNaN(n)) { q.auto = false; q.tier = clamp(n, 0, 2); } }
} catch (e) { }
if (params.get('quality') !== null) {
  const qt = parseInt(params.get('quality'), 10);
  if (!isNaN(qt)) q.tier = clamp(qt, 0, 2);
}

applyLevel(parseInt(params.get('level') || '0', 10) || 0, false);
applyQuality();
onResize();
buildLevelCards();
frame();

// hide the loader once the first frames are drawn
let bootFrames = 0;
(function hideLoader() {
  if (++bootFrames > 2) {
    $('loading').classList.add('hide');
    setTimeout(() => { const el = $('loading'); if (el) el.remove(); }, 900);
    return;
  }
  requestAnimationFrame(hideLoader);
})();
if (params.get('autostart') === '1') startRun(parseInt(params.get('level') || '0', 10) || 0);


// survival: the first real hit ends the run
hooks.collision.push(function (e) {
  if (!state.running || state.over) return;
  if (state.mode === 'sobrevivencia' && (e.impact || 0) >= 2.5) endRun('BATESTE');
});

$('goRestart').addEventListener('click', restartRun);
$('goMenu').addEventListener('click', () => {
  $('gameover').classList.remove('on');
  state.over = false;
  openMenu();
});

// ---- public surface for specialist modules (integrated files run after this one)
window.UnityRace = {
  version: '1.1.0',
  THREE, renderer, scene, camera, composer, bloom, cc,
  car, city, state, input, LEVELS, LEVEL_COUNT, q, hooks, road, sky, hemi, sun, fill,
  applyLevel, startRun, toast, emit, endRun, MODES, simAccel,
  on(event, fn) { (hooks[event] || (hooks[event] = [])).push(fn); return fn; },
  get level() { return LEVELS[state.level]; }
};
