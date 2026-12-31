// ===== 12 · ILUMINAÇÃO (equipa de iluminação) ==============================
// Módulo autónomo. Não toca nos ficheiros 01–06 nem no render loop.
// Lê window.UnityRace, usa os hooks 'level' / 'quality' / 'frame'.
// Tudo o que é caro respeita q.tier (0/1/2) e desliga-se no tier 0.
//
// O que faz:
//   1. Cones volumétricos das luzes de rua: shader novo, com instancing a
//      sério (o original desenhava as 28 cópias no origem do mundo), bordos
//      suaves, tremor de lâmpada e desaparecimento na neblina.
//   2. Brilho nas lâmpadas (sprites) + poças de luz no chão mais fortes.
//   3. Luz real das lâmpadas e dos faróis no asfalto (o asfalto é um shader
//      próprio e não recebia luz nenhuma): poças, especular molhado, riscas
//      de luz esticadas na estrada molhada.
//   4. Faróis do jogador: dois feixes volumétricos, brilho nos faróis e o
//      spotlight existente reforçado.
//   5. Trânsito: poças de luz dos faróis e dos farolins no chão.
//   6. Céu: nuvens à deriva, disco de sol/lua, névoa no horizonte, dithering.
//   7. Pós-processamento: limiar do bloom por hora do dia, split-tone e
//      dithering na correção de cor.
//   8. Degradação automática por q.tier.

(function () {
  var U = window.UnityRace;
  if (!U) return;
  var T = U.THREE;
  var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };

  // ---------------------------------------------------------------- texturas
  function glowTexture() {
    var S = 128, c = document.createElement('canvas');
    c.width = c.height = S;
    var x = c.getContext('2d');
    var g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0.0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,246,224,0.62)');
    g.addColorStop(0.6, 'rgba(255,236,200,0.18)');
    g.addColorStop(1.0, 'rgba(255,230,190,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, S, S);
    var t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }
  var glowTex = glowTexture();

  // ------------------------------------------------------- objetos da cena
  var skyMesh = null, road = null;
  U.scene.traverse(function (o) {
    var m = o.material;
    if (!m || !m.uniforms) return;
    if (!skyMesh && m.uniforms.uTop) skyMesh = o;
    if (!road && m.uniforms.uWet) road = o;
  });
  var city = U.city;
  var coneMesh = city && city.M ? city.M.cone : null;

  // --------------------------------------------------- chuva (aspeto)
  // O sprite original é um risco de 8x64 px: ampliado parece neve. Aqui
  // troca-se por um risco fino com bordos suaves, para a chuva ler como chuva.
  function rainStreakTexture() {
    var W = 32, H = 128, c = document.createElement('canvas');
    c.width = W; c.height = H;
    var x = c.getContext('2d');
    var g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0.0, 'rgba(210,230,255,0)');
    g.addColorStop(0.35, 'rgba(220,238,255,0.55)');
    g.addColorStop(0.62, 'rgba(235,246,255,0.95)');
    g.addColorStop(1.0, 'rgba(210,230,255,0)');
    x.fillStyle = g;
    x.fillRect(W / 2 - 2, 0, 4, H);
    x.filter = 'blur(1.6px)';
    x.fillRect(W / 2 - 1.5, 0, 3, H);
    x.filter = 'none';
    var t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }
  var rainTex2 = rainStreakTexture();
  function tuneRain() {
    if (!city || !city.rainMat) return;
    var m = city.rainMat;
    m.map = rainTex2;
    m.size = tier >= 2 ? 14 : 11;
    m.opacity = 0.30;
    m.color.setHex(0xaec9e8);
    m.needsUpdate = true;
  }

  // =========================================================== 1 · CÉU
  var SKY_FRAG = [
    'uniform vec3 uTop, uBottom, uSun, uSunColor, uHazeColor;',
    'uniform float uSunPow, uSunStr, uStars, uExp, uTime, uMoon, uClouds, uHaze;',
    'varying vec3 vDir;',
    'float hash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.11,0.17,0.13)); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }',
    'float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }',
    'float vnoise(vec2 p){',
    '  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);',
    '  float a = hash2(i), b = hash2(i+vec2(1.0,0.0)), c = hash2(i+vec2(0.0,1.0)), d = hash2(i+vec2(1.0,1.0));',
    '  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);',
    '}',
    'float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * vnoise(p); p *= 2.03; a *= 0.5; } return v; }',
    'void main(){',
    '  vec3 d = normalize(vDir);',
    '  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);',
    '  float hh = clamp(d.y, 0.0, 1.0);',
    '  vec3 col = mix(uBottom, uTop, pow(h, uExp));',
    // névoa do horizonte: o ar distante ganha a cor do nevoeiro
    '  float band = pow(1.0 - hh, 7.0) * smoothstep(-0.08, 0.30, d.y);',
    '  col = mix(col, uHazeColor, clamp(uHaze, 0.0, 1.0) * band);',
    // sol / lua
    '  float s = max(dot(d, normalize(uSun)), 0.0);',
    '  col += uSunColor * pow(s, uSunPow) * uSunStr;',
    '  col += uSunColor * pow(s, 8.0) * uSunStr * 0.18;',
    '  float disc = smoothstep(0.99955, 0.99985, s);',
    '  col += uSunColor * disc * (0.55 + uMoon * 1.45);',
    // nuvens
    '  if (uClouds > 0.001) {',
    '    vec2 cp = d.xz / max(hh + 0.60, 0.30) * 0.85 + vec2(uTime * 0.005, uTime * 0.003);',
    '    float c = fbm(cp);',
    '    c = smoothstep(0.50, 0.94, c) * smoothstep(0.04, 0.34, hh);',
    '    float litc = 0.35 + 0.65 * pow(s, 2.0);',
    '    vec3 cloudCol = mix(uBottom * 0.55, uSunColor * 1.05, litc * (0.55 - 0.35 * uMoon));',
    '    col = mix(col, cloudCol, clamp(c * uClouds, 0.0, 0.75));',
    '  }',
    // estrelas
    '  if (uStars > 0.0) {',
    '    vec3 g = floor(d * 760.0);',
    '    float n = hash(g);',
    '    float tw = 0.65 + 0.35 * sin(uTime * 1.7 + n * 30.0);',
    '    col += vec3(step(0.9988, n)) * uStars * tw * smoothstep(0.06, 0.42, d.y) * 0.42;',
    '  }',
    '  col += (hash(d * 2048.0) - 0.5) * 0.006;',
    '  gl_FragColor = vec4(max(col, 0.0), 1.0);',
    '}'
  ].join('\n');

  if (skyMesh) {
    var su = skyMesh.material.uniforms;
    su.uMoon = { value: 0 };
    su.uClouds = { value: 0 };
    su.uHaze = { value: 0.3 };
    su.uHazeColor = { value: new T.Color(0x8fa6c0) };
    skyMesh.material.fragmentShader = SKY_FRAG;
    skyMesh.material.needsUpdate = true;
  }

  // ================================================= 2 · ASFALTO ILUMINADO
  var ROAD_FRAG = [
    'uniform sampler2D tDiffuse;',
    'uniform sampler2D uNoise;',
    'uniform vec3 uBase, uLine, uFogColor, uCamPos;',
    'uniform float uWet, uTime, uFogD, uRoadHalf;',
    'uniform vec3 uLampPos[8];',
    'uniform vec3 uLampCol;',
    'uniform float uLampCount, uLampPow, uTaps;',
    'uniform vec3 uHeadPos, uHeadDir, uHeadCol;',
    'uniform float uHeadOn;',
    'varying vec4 vUv;',
    'varying vec3 vWorld;',
    'void main(){',
    '  vec2 nUv = vWorld.xz * 0.035;',
    '  vec3 n1 = texture2D(uNoise, nUv).rgb;',
    '  vec3 n2 = texture2D(uNoise, nUv * 3.7 + vec2(uTime * 0.01, 0.0)).rgb;',
    '  float grain = n1.r * 0.6 + n2.g * 0.4;',
    '  vec3 V = normalize(uCamPos - vWorld);',
    '  float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.2);',
    '  float puddle = smoothstep(0.42, 0.86, grain);',
    '  float wet = uWet * (0.08 + 0.60 * fres) * (0.45 + 0.85 * puddle);',
    '  wet = clamp(wet, 0.0, 0.74);',
    // reflexo planar, esticado ao longo da vista: a estrada molhada borra em riscas
    '  vec4 uv = vUv;',
    '  uv.xy += (vec2(n1.g, n1.b) - 0.5) * 0.010;',
    '  float spread = 0.0020 + 0.0016 * grain + 0.0035 * uWet;',
    '  vec3 refl = vec3(0.0);',
    '  float wsum = 0.0;',
    '  for (int k = 0; k < 8; k++) {',
    '    if (float(k) >= uTaps) break;',
    '    float a = float(k) / 7.0 - 0.5;',
    '    vec4 uu = uv;',
    '    uu.xy += vec2(a * spread * 2.0, a * spread * 0.7) * uu.w;',
    '    float w = 1.0 - abs(a) * 1.15;',
    '    refl += texture2DProj(tDiffuse, uu).rgb * w;',
    '    wsum += w;',
    '  }',
    '  refl /= max(wsum, 0.001);',
    // luz das lâmpadas de rua (até 8, as mais próximas)
    '  vec3 lit = vec3(0.0);',
    '  vec3 spec = vec3(0.0);',
    '  for (int i = 0; i < 8; i++) {',
    '    if (float(i) >= uLampCount) break;',
    '    vec3 Lv = uLampPos[i] - vWorld;',
    '    float d2 = dot(Lv, Lv);',
    '    float att = 1.0 / (1.0 + d2 * 0.030);',
    '    vec3 Ln = normalize(Lv);',
    '    lit += uLampCol * att * clamp(Ln.y, 0.0, 1.0);',
    '    vec3 R = reflect(-Ln, vec3(0.0, 1.0, 0.0));',
    '    spec += uLampCol * pow(max(dot(R, V), 0.0), 90.0) * att * 2.4;',
    '  }',
    // feixes dos faróis do jogador
    '  if (uHeadOn > 0.001) {',
    '    vec3 toH = vWorld - uHeadPos;',
    '    float dH = length(toH);',
    '    vec3 Hd = toH / max(dH, 0.001);',
    '    float cone = smoothstep(0.925, 0.996, dot(Hd, uHeadDir));',
    '    float att = uHeadOn / (1.0 + dH * dH * 0.0045);',
    '    lit += uHeadCol * cone * att * 0.62;',
    '    vec3 Ln = normalize(uHeadPos - vWorld);',
    '    vec3 R = reflect(-Ln, vec3(0.0, 1.0, 0.0));',
    '    spec += uHeadCol * pow(max(dot(R, V), 0.0), 60.0) * cone * att * 0.9;',
    '  }',
    // chuva a bater no molhado: cintilação no especular
    '  float ripple = 0.5 + 0.5 * sin(n2.r * 30.0 - uTime * 7.0);',
    '  spec *= 0.75 + 0.5 * ripple * uWet;',
    '  vec3 base = uBase * (0.85 + grain * 1.5);',
    '  vec3 col = mix(base, refl * 0.86, wet);',
    '  col += lit * (0.24 + 0.30 * puddle) * uLampPow;',
    '  col += spec * wet;',
    // marcas de estrada
    '  float ax = abs(vWorld.x);',
    '  float dash = step(0.52, fract(vWorld.z * 0.0714));',
    '  float lane = 0.0;',
    '  if (abs(ax - 7.0) < 0.13) lane = dash * 0.9;',
    '  if (ax < 0.13) lane = dash * 0.9;',
    '  if (abs(ax - 13.25) < 0.16) lane = 1.0;',
    '  float wear = 0.55 + 0.45 * n2.r;',
    '  lane *= wear;',
    '  col = mix(col, uLine * (0.85 + 0.5 * fres) * wear, lane * 0.95);',
    // nevoeiro igual ao FogExp2
    '  float d = length(uCamPos - vWorld);',
    '  float f = 1.0 - exp(-uFogD * uFogD * d * d);',
    '  col = mix(col, uFogColor, clamp(f, 0.0, 0.96));',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var roadU = null;
  if (road) {
    roadU = road.material.uniforms;
    roadU.uLampPos = { value: new Float32Array(24) };
    roadU.uLampCol = { value: new T.Color(0xffd9a0) };
    roadU.uLampCount = { value: 0 };
    roadU.uLampPow = { value: 1 };
    roadU.uTaps = { value: 7 };
    roadU.uHeadPos = { value: new T.Vector3() };
    roadU.uHeadDir = { value: new T.Vector3(0, 0, -1) };
    roadU.uHeadCol = { value: new T.Color(0xfff2d8) };
    roadU.uHeadOn = { value: 0 };
    road.material.fragmentShader = ROAD_FRAG;
    road.material.needsUpdate = true;
  }

  // ============================= 3 · CONES VOLUMÉTRICOS DAS LUZES DE RUA
  var CONE_VERT = [
    'varying float vY;',
    'varying vec3 vN;',
    'varying vec3 vV;',
    'void main(){',
    '  vY = position.y + 0.5;',
    '  vec4 wp = vec4(position, 1.0);',
    '  vec3 n = normal;',
    '  #ifdef USE_INSTANCING',
    '    wp = instanceMatrix * wp;',
    '    n = mat3(instanceMatrix) * n;',
    '  #endif',
    '  wp = modelMatrix * wp;',
    '  vN = normalize(mat3(modelMatrix) * n);',
    '  vV = normalize(cameraPosition - wp.xyz);',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  var CONE_FRAG = [
    'uniform vec3 uColor;',
    'uniform float uOpacity, uTime, uFogD;',
    'varying float vY;',
    'varying vec3 vN;',
    'varying vec3 vV;',
    'void main(){',
    '  float vert = pow(clamp(vY, 0.0, 1.0), 2.1);',
    '  float edge = 1.0 - abs(dot(normalize(vN), normalize(vV)));',
    '  float a = vert * (0.62 + 0.38 * pow(edge, 1.6)) * uOpacity;',
    '  a *= 0.88 + 0.12 * sin(uTime * 1.7 + vY * 7.0);',
    '  gl_FragColor = vec4(uColor, a);',
    '}'
  ].join('\n');

  var coneMat = new T.ShaderMaterial({
    uniforms: {
      uColor: { value: new T.Color(0xffe0a8) },
      uOpacity: { value: 0.12 },
      uTime: { value: 0 },
      uFogD: { value: 0.003 }
    },
    vertexShader: CONE_VERT,
    fragmentShader: CONE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    fog: false
  });
  if (coneMesh) coneMesh.material = coneMat;

  // brilho nas lâmpadas (Points, sempre virados à câmara, alimentam o bloom)
  var LAMP_MAX = coneMesh ? coneMesh.count : 28;
  var lampGlowGeo = new T.BufferGeometry();
  var lampGlowPos = new Float32Array(LAMP_MAX * 3);
  lampGlowGeo.setAttribute('position', new T.BufferAttribute(lampGlowPos, 3));
  var lampGlowMat = new T.PointsMaterial({
    map: glowTex, size: 0.55, sizeAttenuation: true, transparent: true,
    depthWrite: false, blending: T.AdditiveBlending, color: 0xffe3b4, opacity: 0.7
  });
  var lampGlow = new T.Points(lampGlowGeo, lampGlowMat);
  lampGlow.frustumCulled = false;
  lampGlow.renderOrder = 4;
  U.scene.add(lampGlow);

  // ============================================== 4 · FARÓIS DO JOGADOR
  var BEAM_FRAG = [
    'uniform vec3 uColor;',
    'uniform float uOpacity, uTime;',
    'varying float vY;',
    'varying vec3 vN;',
    'varying vec3 vV;',
    'void main(){',
    '  float vert = pow(clamp(vY, 0.0, 1.0), 2.2);',
    '  float edge = 1.0 - abs(dot(normalize(vN), normalize(vV)));',
    '  float a = vert * (0.30 + 0.70 * pow(edge, 1.6)) * uOpacity;',
    '  gl_FragColor = vec4(uColor, a);',
    '}'
  ].join('\n');

  var beamMat = new T.ShaderMaterial({
    uniforms: {
      uColor: { value: new T.Color(0xfff0d2) },
      uOpacity: { value: 0.0 },
      uTime: { value: 0 }
    },
    vertexShader: CONE_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    side: T.DoubleSide, fog: false
  });

  var carGroup = U.car && U.car.group;
  var beams = [], flares = [], carSpot = null, carFill = null;
  if (carGroup) {
    var beamGeo = new T.ConeGeometry(1.7, 26, 14, 1, true);
    beamGeo.translate(0, -13, 0);
    beamGeo.rotateX(-Math.PI / 2);              // ápice na origem, base a +Z
    for (var bi = 0; bi < 2; bi++) {
      var b = new T.Mesh(beamGeo, beamMat);
      b.position.set(bi === 0 ? -0.62 : 0.62, 0.78, 2.3);
      b.rotation.set(0.035, (bi === 0 ? 1 : -1) * 0.03, 0);
      b.frustumCulled = false;
      b.renderOrder = 3;
      carGroup.add(b);
      beams.push(b);
    }
    for (var fi = 0; fi < 2; fi++) {
      var sp = new T.Sprite(new T.SpriteMaterial({
        map: glowTex, color: 0xfff6e2, transparent: true,
        blending: T.AdditiveBlending, depthWrite: false, opacity: 0.9
      }));
      sp.position.set(fi === 0 ? -0.62 : 0.62, 0.78, 2.42);
      sp.scale.set(1.15, 1.15, 1);
      carGroup.add(sp);
      flares.push(sp);
    }
    carGroup.traverse(function (o) {
      if (o.isSpotLight && !carSpot) carSpot = o;
      if (o.isPointLight && !carFill) carFill = o;
    });
  }

  // ======================================== 5 · TRÂNSITO: POÇAS DE LUZ
  var TRAFFIC = (U.city && U.city.cars) ? Math.max(8, U.city.cars.length) : 14;
  var poolGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  var trafficPoolMat = new T.MeshBasicMaterial({
    map: glowTex, transparent: true, depthWrite: false,
    blending: T.AdditiveBlending, opacity: 0.75
  });
  var trafficPool = new T.InstancedMesh(poolGeo, trafficPoolMat, TRAFFIC);
  trafficPool.instanceColor = new T.InstancedBufferAttribute(new Float32Array(TRAFFIC * 3), 3);
  trafficPool.frustumCulled = false;
  trafficPool.renderOrder = 2;
  U.scene.add(trafficPool);

  var dummy = new T.Object3D();
  var tmpCol = new T.Color();

  // ================================================== estado / ajustes
  var lv0 = U.level || {};
  var tier = U.q ? U.q.tier : 2;
  var headOn = 0;

  function onLevel(p) {
    var lv = p && p.level ? p.level : U.level;
    var dark = clamp(((lv.windowGlow || 0) - 0.35) / 0.9, 0, 1);
    var storm = clamp((lv.rain || 0) / 2800, 0, 1);
    var foggy = clamp(((lv.fogD || 0.003) - 0.0025) * 260, 0, 1);

    if (skyMesh) {
      var su = skyMesh.material.uniforms;
      su.uMoon.value = dark;
      su.uClouds.value = (0.04 + 0.26 * storm + 0.16 * foggy) * (tier >= 1 ? 1 : 0.3);
      su.uHaze.value = clamp(0.08 + (lv.fogD || 0.003) * 55, 0, 0.45);
      su.uHazeColor.value.setHex(lv.fog || 0x8fa6c0);
    }

    coneMat.uniforms.uOpacity.value = (lv.cone || 0.1) * 0.62;
    coneMat.uniforms.uColor.value.setHex(0xffcf94);
    coneMat.uniforms.uFogD.value = lv.fogD || 0.003;
    lampGlowMat.opacity = clamp(0.22 + (lv.lampGlow || 1) * 0.26, 0, 0.8);
    lampGlowMat.size = 0.42 + (lv.lampGlow || 1) * 0.2;
    if (city && city.M && city.M.pool) {
      city.M.pool.material.opacity = (lv.pool || 0.2) * 1.2;
    }

    // faróis
    headOn = 0.35 + 0.65 * dark;
    beamMat.uniforms.uOpacity.value = (0.02 + 0.085 * dark + 0.05 * storm) * (tier > 0 ? 1 : 0);
    for (var i = 0; i < flares.length; i++) flares[i].material.opacity = 0.18 + 0.45 * dark;
    if (carFill) carFill.intensity = 0.45 + 2.1 * dark;
    if (carSpot) {
      carSpot.intensity = 20 + 110 * dark;
      carSpot.angle = 0.5;
      carSpot.penumbra = 0.6;
      carSpot.distance = 70;
    }
    if (roadU) {
      roadU.uLampCol.value.setHex(0xffd9a0).multiplyScalar(0.35 + 0.65 * dark);
      roadU.uLampPow.value = 0.16 + 0.38 * (lv.lampGlow || 1) * (0.35 + 0.65 * dark);
      roadU.uHeadCol.value.setHex(0xfff2d8);
      roadU.uHeadOn.value = headOn * (0.25 + 0.75 * dark);
    }
    trafficPoolMat.opacity = 0.28 + 0.5 * dark;

    if (U.bloom) {
      U.bloom.threshold = 0.95 - 0.13 * dark;
      U.bloom.radius = 0.5 + 0.18 * dark;
      if (tier > 0) U.bloom.strength = (lv.bloom || 0.5) * 0.8;
    }
    if (U.cc) {
      U.cc.uniforms.uSat.value = (lv.sat || 1.05) * 1.02;
      U.cc.uniforms.uContrast.value = (lv.contrast || 1.03) * 1.02;
    }
  }

  function onQuality(p) {
    tier = p && typeof p.tier === 'number' ? p.tier : tier;
    var taps = tier >= 2 ? 7 : tier === 1 ? 5 : 3;
    if (roadU) roadU.uTaps.value = taps;
    var rt = road && road.getRenderTarget ? road.getRenderTarget() : null;
    if (rt && rt.setSize) rt.setSize(tier >= 2 ? 768 : tier === 1 ? 320 : 128, tier >= 2 ? 768 : tier === 1 ? 320 : 128);
    coneMat.uniforms.uOpacity.value = (U.level && U.level.cone ? U.level.cone : 0.1) * 1.25 * (tier > 0 ? 1 : 0);
    beamMat.uniforms.uOpacity.value *= (tier > 0 ? 1 : 0);
    lampGlow.visible = tier > 0;
    trafficPool.visible = tier > 0;
    tuneRain();
    if (U.bloom && tier === 0) U.bloom.strength *= 0.8;
  }

  // ------------------------------------------------------- atualização
  var m4 = new T.Matrix4();
  var pos = new T.Vector3();
  var lampCount = 0;

  function updateLamps(z) {
    if (!coneMesh) return;
    var out = roadU ? roadU.uLampPos.value : null;
    var n = 0;
    var best = [];
    var i, dz;
    for (i = 0; i < coneMesh.count; i++) {
      coneMesh.getMatrixAt(i, m4);
      pos.setFromMatrixPosition(m4);
      var lx = pos.x, ly = pos.y + 4.0, lz = pos.z;   // ápice do cone = lâmpada
      lampGlowPos[i * 3] = lx;
      lampGlowPos[i * 3 + 1] = ly - 0.15;
      lampGlowPos[i * 3 + 2] = lz;
      dz = lz - z;
      if (dz > -35 && dz < 150) best.push([Math.abs(dz), lx, ly, lz]);
    }
    lampGlowGeo.attributes.position.needsUpdate = true;
    best.sort(function (a, b) { return a[0] - b[0]; });
    var lim = Math.min(best.length, 8);
    if (out) {
      for (i = 0; i < lim; i++) {
        out[i * 3] = best[i][1];
        out[i * 3 + 1] = best[i][2];
        out[i * 3 + 2] = best[i][3];
      }
      n = lim;
    }
    lampCount = n;
    if (roadU) roadU.uLampCount.value = n;
  }

  function updateTrafficPools() {
    var cars = U.city && U.city.cars;
    if (!cars) return;
    var k = Math.min(cars.length, TRAFFIC);
    for (var i = 0; i < k; i++) {
      var c = cars[i];
      var ahead = c.oncoming ? 13 : -9;
      dummy.position.set(c.x, 0.04, c.z + ahead);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(c.oncoming ? 4.6 : 2.6, 1, c.oncoming ? 20 : 7);
      dummy.updateMatrix();
      trafficPool.setMatrixAt(i, dummy.matrix);
      if (c.oncoming) tmpCol.setHex(0xfff0cc).multiplyScalar(0.55);
      else tmpCol.setHex(0xff2a1e).multiplyScalar(0.5);
      trafficPool.instanceColor.setXYZ(i, tmpCol.r, tmpCol.g, tmpCol.b);
    }
    trafficPool.count = k;
    trafficPool.instanceMatrix.needsUpdate = true;
    trafficPool.instanceColor.needsUpdate = true;
  }

  var tAcc = 0;
  function onFrame(p) {
    tAcc += p.dt || 0;
    if (tAcc < 0.033) return;               // ~30 Hz chega para a luz
    tAcc = 0;
    updateLamps(p.z);
    updateTrafficPools();
    if (roadU) {
      var h = p.heading || 0;
      roadU.uHeadPos.value.set(p.x, 0.85, p.z);
      roadU.uHeadDir.value.set(Math.sin(h), -0.03, -Math.cos(h)).normalize();
    }
    if (coneMat) coneMat.uniforms.uTime.value += 0.033;
    if (beamMat) beamMat.uniforms.uTime.value += 0.033;
  }

  // ------------------------------------------------------------ ligar
  U.on('level', onLevel);
  U.on('quality', onQuality);
  U.on('frame', onFrame);

  tuneRain();
  onQuality({ tier: U.q ? U.q.tier : 2 });
  onLevel({ level: lv0 });
  updateLamps(U.state ? U.state.z : 0);
})();
