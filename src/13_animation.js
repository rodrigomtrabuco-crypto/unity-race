/* ===== 13 · animações 3D ===================================================
   Módulo da equipa de ANIMAÇÕES. Corre depois do núcleo (01-06) e não toca no
   loop: lê window.UnityRace e reage aos eventos 'collision', 'level', 'quality'.
   Para o trabalho por frame instala-se imediatamente antes do render (não
   altera nada do núcleo).

   O que faz:
   - suspensão com molas: mergulha a travar, agacha a acelerar, inclina-se para
     fora nas curvas, absorve a estrada e salta nos impactos;
   - rodas: giram à velocidade real, as da frente viram com a direção, as de trás
     bloqueiam com o travão de mão, cada uma com o seu curso de suspensão;
   - câmara: FOV com velocidade, deriva lateral no drift, rolamento na curva,
     shake suave (sem tremeliques) e pontapé nos impactos;
   - impactos: faíscas, fumo, salto da carroçaria e empurrão na câmara;
   - partículas: água levantada pelos pneus em piso molhado, fumo de pneu no drift;
   - trânsito: muda de faixa, varia a velocidade, respira como trânsito a sério.

   Qualidade: tudo respeita q.tier. Tier 2 completo, tier 1 a 55%, tier 0 só o
   essencial (faíscas curtas, sem fumo, câmara sem deriva).
   ========================================================================= */
(function () {
  'use strict';

  var UR = window.UnityRace;
  if (!UR) { console.warn('[anim] window.UnityRace não existe — módulo 13 inativo'); return; }

  var THREE = UR.THREE;
  var scene = UR.scene;
  var camera = UR.camera;
  var car = UR.car;
  var city = UR.city;
  var state = UR.state;
  var input = UR.input;
  var q = UR.q;

  var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var damp = function (a, b, l, dt) { return lerp(a, b, 1 - Math.exp(-l * dt)); };
  var rand = function (a, b) { return a + Math.random() * (b - a); };

  // ---------------------------------------------------------------- qualidade
  var budget = 1, softOn = true, camFx = true;

  function setTier(tier) {
    budget = tier >= 2 ? 1 : (tier === 1 ? 0.55 : 0.28);
    softOn = tier > 0;
    camFx = tier > 0;
    if (!softOn) soft.clear();
  }

  // ---------------------------------------------------------------- partículas
  function glowTexture() {
    var S = 64, c = document.createElement('canvas');
    c.width = c.height = S;
    var x = c.getContext('2d');
    var g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.62)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, S, S);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  var PARTICLE_TEX = glowTexture();

  // Roda com raios desenhados: sem isto o pneu é um cilindro liso e o giro não
  // se vê. A face é o último elemento do cubo, por fora da jante.
  function rimFaceTexture() {
    var S = 128, c = document.createElement('canvas');
    c.width = c.height = S;
    var x = c.getContext('2d');
    x.translate(S / 2, S / 2);
    x.fillStyle = '#c6ced8';
    for (var i = 0; i < 5; i++) {
      x.save();
      x.rotate(i * Math.PI * 2 / 5);
      x.beginPath();
      x.moveTo(-6, -8); x.lineTo(6, -8); x.lineTo(10, -S * 0.42); x.lineTo(-10, -S * 0.42);
      x.closePath(); x.fill();
      x.restore();
    }
    x.beginPath(); x.arc(0, 0, 18, 0, Math.PI * 2); x.fillStyle = '#eef3f9'; x.fill();
    x.beginPath(); x.arc(0, 0, 8, 0, Math.PI * 2); x.fillStyle = '#20262e'; x.fill();
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  var rimFaceMat = new THREE.MeshStandardMaterial({
    map: rimFaceTexture(), metalness: 0.6, roughness: 0.4,
    transparent: true, alphaTest: 0.06, side: THREE.DoubleSide
  });
  var rimFaceGeo = new THREE.CircleGeometry(0.272, 20);

  function makePool(max, blending) {
    var pos = new Float32Array(max * 3);
    var col = new Float32Array(max * 3);
    var alp = new Float32Array(max);
    var siz = new Float32Array(max);
    var vel = new Float32Array(max * 3);
    var life = new Float32Array(max);
    var ttl = new Float32Array(max);
    var grav = new Float32Array(max);
    var drag = new Float32Array(max);
    var grow = new Float32Array(max);

    var geo = new THREE.BufferGeometry();
    var aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    var aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
    var aAlp = new THREE.BufferAttribute(alp, 1).setUsage(THREE.DynamicDrawUsage);
    var aSiz = new THREE.BufferAttribute(siz, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', aPos);
    geo.setAttribute('aColor', aCol);
    geo.setAttribute('aAlpha', aAlp);
    geo.setAttribute('aSize', aSiz);
    geo.setDrawRange(0, 0);

    var mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: PARTICLE_TEX }, uScale: { value: 700 } },
      vertexShader: [
        'attribute float aSize; attribute float aAlpha; attribute vec3 aColor;',
        'uniform float uScale;',
        'varying float vA; varying vec3 vC;',
        'void main(){',
        '  vA = aAlpha; vC = aColor;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  vA *= clamp((-mv.z - 1.5) / 3.0, 0.0, 1.0);',
        '  gl_PointSize = clamp(aSize * uScale / max(1.5, -mv.z), 1.0, 70.0);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform sampler2D uMap;',
        'varying float vA; varying vec3 vC;',
        'void main(){',
        '  float a = texture2D(uMap, gl_PointCoord).a * vA;',
        '  if (a < 0.01) discard;',
        '  gl_FragColor = vec4(vC, a);',
        '}'
      ].join('\n'),
      transparent: true, depthWrite: false, blending: blending, fog: false
    });

    var points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 4;

    var n = 0;

    function spawn(x, y, z, vx, vy, vz, size, t, r, g, b, gy, dg, gr) {
      if (n >= max) return;
      var i = n++, i3 = i * 3;
      pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
      vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
      col[i3] = r; col[i3 + 1] = g; col[i3 + 2] = b;
      siz[i] = size; alp[i] = 0;
      life[i] = t; ttl[i] = t;
      grav[i] = gy; drag[i] = dg; grow[i] = gr;
    }

    function clear() { n = 0; geo.setDrawRange(0, 0); }

    function update(dt) {
      var i = 0;
      while (i < n) {
        life[i] -= dt;
        if (life[i] <= 0) {
          n--;
          if (i !== n) {
            var a = i * 3, b = n * 3;
            pos[a] = pos[b]; pos[a + 1] = pos[b + 1]; pos[a + 2] = pos[b + 2];
            vel[a] = vel[b]; vel[a + 1] = vel[b + 1]; vel[a + 2] = vel[b + 2];
            col[a] = col[b]; col[a + 1] = col[b + 1]; col[a + 2] = col[b + 2];
            alp[i] = alp[n]; siz[i] = siz[n]; life[i] = life[n]; ttl[i] = ttl[n];
            grav[i] = grav[n]; drag[i] = drag[n]; grow[i] = grow[n];
          }
          continue;
        }
        var i3 = i * 3;
        var d = Math.exp(-drag[i] * dt);
        vel[i3] *= d;
        vel[i3 + 2] *= d;
        vel[i3 + 1] = vel[i3 + 1] * d + grav[i] * dt;
        pos[i3] += vel[i3] * dt;
        pos[i3 + 1] += vel[i3 + 1] * dt;
        pos[i3 + 2] += vel[i3 + 2] * dt;
        if (pos[i3 + 1] < 0.04) {
          pos[i3 + 1] = 0.04;
          vel[i3 + 1] *= -0.3;
          vel[i3] *= 0.72;
          vel[i3 + 2] *= 0.72;
        }
        siz[i] *= 1 + grow[i] * dt;
        var f = life[i] / ttl[i];
        alp[i] = Math.min(1, (1 - f) * 7) * Math.pow(f, 0.65);
        i++;
      }
      geo.setDrawRange(0, n);
      if (n > 0) {
        aPos.needsUpdate = true; aCol.needsUpdate = true;
        aAlp.needsUpdate = true; aSiz.needsUpdate = true;
      }
    }

    function setScale(s) { mat.uniforms.uScale.value = s; }

    return { points: points, spawn: spawn, update: update, clear: clear, setScale: setScale };
  }

  var sparks = makePool(320, THREE.AdditiveBlending);
  var soft = makePool(160, THREE.NormalBlending);
  scene.add(sparks.points);
  scene.add(soft.points);
  soft.points.visible = true;

  // --------------------------------------------------------------- carro: rig
  var carGroup = car.group;
  var rig = new THREE.Group();
  var wheels = [];
  var rigOK = false;

  function looksLikeWheel(o) {
    if (!o || o.type !== 'Group') return false;
    var p = o.position;
    return Math.abs(p.x) > 0.7 && Math.abs(p.x) < 1.45 &&
      Math.abs(p.z) > 1.0 && Math.abs(p.z) < 2.3 &&
      p.y > 0.15 && p.y < 0.85;
  }

  function buildRig() {
    var hubs = [];
    var known = car.wheels || (car.damage && car.damage.wheels);
    if (known && known.length) {
      for (var i = 0; i < known.length; i++) {
        var w = known[i];
        var h = (w && w.isObject3D) ? w : (w && (w.hub || w.group || w.mesh));
        if (h && h.isObject3D) hubs.push(h);
      }
    }
    if (!hubs.length) {
      var kids = carGroup.children;
      for (var k = 0; k < kids.length; k++) if (looksLikeWheel(kids[k])) hubs.push(kids[k]);
    }
    if (hubs.length < 4) {
      console.warn('[anim] rodas do carro não reconhecidas (' + hubs.length + ') — só animo a carroçaria');
      return false;
    }

    for (var j = 0; j < hubs.length; j++) {
      var hub = hubs[j];
      if (hub.userData.animWheel) {
        wheels.push(hub.userData.animWheel);
        continue;
      }
      var parent = hub.parent || carGroup;
      var ox = hub.position.x, oy = hub.position.y, oz = hub.position.z;
      var steerG = new THREE.Group();
      steerG.position.set(ox, oy, oz);
      steerG.userData.animSteer = true;
      parent.add(steerG);
      hub.position.set(0, 0, 0);
      steerG.add(hub);
      var rec = { steer: steerG, spin: hub, front: oz > 0, rear: oz <= 0, x: ox, baseY: oy };

      // face com raios, para o giro da roda se ver
      var face = new THREE.Mesh(rimFaceGeo, rimFaceMat);
      face.rotation.y = Math.PI / 2;
      face.position.x = ox < 0 ? -0.196 : 0.196;
      hub.add(face);

      hub.userData.animWheel = rec;
      steerG.userData.animWheel = rec;
      wheels.push(rec);
    }

    // tudo o que não é roda passa para o rig, que é quem se inclina e assenta
    var rest = carGroup.children.slice();
    for (var m = 0; m < rest.length; m++) {
      if (rest[m].userData.animSteer) continue;
      rig.add(rest[m]);
    }
    carGroup.add(rig);
    return true;
  }

  rigOK = buildRig();

  // --------------------------------------------------------------- suspensão
  var spring = { x: 0, v: 0 };
  function springStep(o, target, k, c, dt) {
    o.v += ((target - o.x) * k - o.v * c) * dt;
    o.x += o.v * dt;
    return o.x;
  }

  var pitch = { x: 0, v: 0 };
  var roll = { x: 0, v: 0 };
  var heave = { x: 0, v: 0 };
  var spin = 0, steerVis = 0, prevSpeed = 0, yawVis = 0, lastHeading = 0;
  var bumpT = 0, kick = 0, animT = 0;

  function carImpact(power) {
    var p = clamp(power, 0.2, 1.6);
    kick = Math.min(1.5, kick + p);
    pitch.v += p * 2.6;
    roll.v += (Math.random() - 0.5) * p * 3.6;
    heave.v -= p * 1.6;
  }

  // ------------------------------------------------------------------ câmara
  var camPos = new THREE.Vector3(0, 6, 12);
  var camLook = new THREE.Vector3(0, 1.6, -14);
  var camCur = new THREE.Vector3(0, 6, 12);   // estado próprio da câmara
  var camRoll = 0, camShake = 0, camInit = false, fovS = 62;

  function updateCamera(dt) {
    var speed = Math.max(0, state.speed);
    var sf = clamp(speed / 70, 0, 1);
    var fx = Math.sin(state.heading), fz = -Math.cos(state.heading);
    var lx = -Math.cos(state.heading), lz = -Math.sin(state.heading);

    var hd = state.heading - lastHeading;
    lastHeading = state.heading;
    yawVis = damp(yawVis, Math.abs(hd) > 0.7 ? 0 : hd / Math.max(dt, 0.001), 8, dt);
    yawVis = clamp(yawVis, -3, 3);

    // shake: duas camadas de seno, sem ruído por frame (nada de tremeliques)
    state.shake = Math.max(0, state.shake - dt * 5.2);
    camShake = Math.max(0, camShake - dt * 3.2);
    var s = state.shake + camShake;
    var sx = (Math.sin(animT * 43.1) * 0.6 + Math.sin(animT * 27.7 + 1.3) * 0.4) * s * 0.5;
    var sy = (Math.sin(animT * 37.3 + 2.1) * 0.6 + Math.sin(animT * 21.9) * 0.4) * s * 0.4;
    var sz = Math.sin(animT * 31.7 + 0.7) * s * 0.26;

    // o carro a fugir de lado puxa a câmara um pouco para fora
    var lat = camFx ? clamp((state.slipX * lx + state.slipZ * lz) * 0.07, -1.3, 1.3) : 0;
    var back = 9.0 + sf * 2.5;
    var high = 3.78 + sf * 0.5;

    camPos.set(
      state.x - fx * back + lx * lat + sx,
      high + sy,
      state.z - fz * back + lz * lat + sz
    );
    if (!camInit) { camCur.copy(camPos); camInit = true; }
    else camCur.lerp(camPos, 1 - Math.exp(-(9 + sf * 6) * dt));
    camera.position.copy(camCur);

    var ahead = 13 + sf * 6;
    camLook.set(
      state.x + fx * ahead + lx * lat * 1.7,
      1.12 + sy * 0.35,
      state.z + fz * ahead + lz * lat * 1.7
    );
    camera.lookAt(camLook);

    var targetRoll = camFx ? clamp(-yawVis * speed * 0.0014, -0.05, 0.05) : 0;
    targetRoll += Math.sin(animT * 33.9) * s * 0.016;
    camRoll = damp(camRoll, targetRoll, 6, dt);
    camera.rotateZ(camRoll);

    var base = (window.innerWidth / window.innerHeight < 1) ? 74 : 62;
    fovS = damp(fovS, base + Math.pow(sf, 1.3) * 16, 3.4, dt);
    camera.fov = fovS;
    camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- partículas
  function impactAt(x, y, z, power) {
    var ns = Math.round(clamp(power, 0.3, 1.6) * 32 * budget) + 5;
    for (var i = 0; i < ns; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = rand(2.4, 9.5) * (0.6 + power * 0.6);
      sparks.spawn(
        x + rand(-0.5, 0.5), y + rand(-0.15, 0.45), z + rand(-0.4, 0.4),
        Math.cos(a) * sp * 0.55, rand(1.0, 5.2) * power + 1.1, Math.sin(a) * sp * 0.55,
        rand(0.035, 0.075), rand(0.22, 0.52),
        rand(2.0, 2.9), rand(0.95, 1.6), rand(0.28, 0.55),
        -13, 1.4, -0.15
      );
    }
    if (!softOn) return;
    var nm = Math.round(clamp(power, 0.3, 1.6) * 9 * budget) + 3;
    for (var j = 0; j < nm; j++) {
      var b = Math.random() * Math.PI * 2;
      var s2 = rand(0.6, 3.0) * power;
      soft.spawn(
        x + rand(-0.5, 0.5), y + rand(0, 0.5), z + rand(-0.4, 0.4),
        Math.cos(b) * s2, rand(0.4, 1.9), Math.sin(b) * s2,
        rand(0.32, 0.7), rand(0.7, 1.4),
        0.26, 0.26, 0.28, 0.7, 1.2, 0.55
      );
    }
  }

  function spray(x, z, bx, bz, outX, outZ) {
    sparks.spawn(
      x + rand(-0.22, 0.22), rand(0.05, 0.2), z + rand(-0.25, 0.25),
      bx * rand(2.6, 6.8) + outX * rand(0.2, 1.4), rand(0.5, 2.4),
      bz * rand(2.6, 6.8) + outZ * rand(0.2, 1.4),
      rand(0.06, 0.15), rand(0.24, 0.46),
      0.42, 0.52, 0.66, -9, 2.1, 0.3
    );
  }

  function tyreSmoke(x, z, bx, bz) {
    soft.spawn(
      x + rand(-0.2, 0.2), rand(0.05, 0.24), z + rand(-0.2, 0.2),
      bx * rand(0.5, 1.9) + rand(-0.4, 0.4), rand(0.3, 1.2), bz * rand(0.5, 1.9) + rand(-0.4, 0.4),
      rand(0.26, 0.52), rand(0.45, 1.0),
      0.68, 0.68, 0.7, 0.45, 1.2, 0.8
    );
  }

  // ---------------------------------------------------------------- trânsito
  var trafficT = 0;

  function updateTraffic(dt) {
    var cars = city.cars;
    if (!cars) return;
    for (var i = 0; i < cars.length; i++) {
      var c = cars[i];
      if (!c.__anim) {
        c.__anim = true;
        c.__lane = c.x;
        c.__laneT = rand(2.5, 9);
        c.__v0 = c.v;
        c.__ph = Math.random() * 6.28;
      }
      if (Math.abs(c.x - c.__lane) > 8) c.__lane = c.x;   // o núcleo reciclou-o
      if (c.v !== c.__v0) c.__v0 = c.v;                    // o núcleo mexeu na velocidade

      c.v = c.__v0 * (1 + 0.07 * Math.sin(trafficT * 0.55 + c.__ph));

      c.__laneT -= dt;
      if (c.__laneT <= 0) {
        c.__laneT = rand(3.5, 10);
        var side = c.oncoming ? -1 : 1;
        c.__lane = side * rand(2.6, 11.5);
      }
      c.x = damp(c.x, c.__lane, 1.1, dt);
    }
  }

  // ------------------------------------------------------------------- frame
  function tick(dt) {
    animT += dt;
    trafficT += dt;

    var speed = Math.max(0, state.speed);
    var accel = (speed - prevSpeed) / Math.max(dt, 0.001);
    prevSpeed = speed;
    var speedF = clamp(speed / 42, 0, 1);

    // --- rodas: giro real, direção à frente, travão de mão a bloquear atrás
    spin += (speed / 0.46) * dt;
    steerVis = damp(steerVis, -input.steer * 0.42, 9, dt);

    // --- carroçaria: mergulho, agachamento, inclinação, estrada
    springStep(pitch, clamp(-accel * 0.0030, -0.052, 0.052) - kick * 0.8, 130, 15, dt);
    var latG = yawVis * speed;
    springStep(roll, clamp(-latG * 0.0028, -0.09, 0.09), 150, 14, dt);
    bumpT += dt * (1.4 + speed * 0.5);
    var road = (Math.sin(bumpT * 3.7) * 0.007 + Math.sin(bumpT * 9.3 + 1.3) * 0.004) * speedF;
    springStep(heave, road, 190, 19, dt);

    if (rigOK) {
      rig.rotation.x = clamp(pitch.x, -0.17, 0.17);
      rig.rotation.z = clamp(roll.x, -0.19, 0.19);
      rig.position.y = clamp(heave.x, -0.1, 0.1);
      // a atitude do corpo é do rig; só limpo o resto pequeno que o núcleo deixa
      // aqui, para não apagar um rolamento de embate que outro módulo aplique.
      if (Math.abs(carGroup.rotation.x) < 0.09) carGroup.rotation.x = 0;
      if (Math.abs(carGroup.rotation.z) < 0.09) carGroup.rotation.z = 0;
    }

    for (var i = 0; i < wheels.length; i++) {
      var w = wheels[i];
      if (w.front) w.steer.rotation.y = steerVis;
      if (!(w.rear && input.hand)) w.spin.rotation.x = spin;
      var ph = bumpT * (1 + i * 0.19) + i * 1.9;
      var travel = (Math.sin(ph * 2.3) * 0.015 + Math.sin(ph * 5.7 + 0.7) * 0.008) * speedF
        + (w.front ? -pitch.x * 0.3 : pitch.x * 0.24)
        + roll.x * (w.x > 0 ? -0.25 : 0.25);
      w.steer.position.y = w.baseY + clamp(travel, -0.085, 0.085);
    }

    kick = damp(kick, 0, 7, dt);

    // --- câmara
    updateCamera(dt);

    // --- trânsito vivo
    updateTraffic(dt);

    // --- água e fumo dos pneus
    var fx = Math.sin(state.heading), fz = -Math.cos(state.heading);
    var lx = -Math.cos(state.heading), lz = -Math.sin(state.heading);
    var lv = UR.level || { wet: 0 };

    if (lv.wet > 0.2 && speed > 6) {
      var rate = (speed / 45) * lv.wet * 70 * budget;
      var n = Math.floor(rate * dt + Math.random());
      while (n-- > 0) {
        var side = Math.random() < 0.5 ? -1 : 1;
        spray(
          state.x + lx * side * 1.02 + fx * -1.58,
          state.z + lz * side * 1.02 + fz * -1.58,
          -fx, -fz, lx * side, lz * side
        );
      }
    }

    if (softOn) {
      var slip = Math.sqrt(state.slipX * state.slipX + state.slipZ * state.slipZ);
      if ((input.hand && speed > 5) || slip > 4.5) {
        var rate2 = (input.hand ? 36 : 20) * clamp(slip / 6 + 0.4, 0.3, 1.4) * budget;
        var n2 = Math.floor(rate2 * dt + Math.random());
        while (n2-- > 0) {
          var side2 = Math.random() < 0.5 ? -1 : 1;
          tyreSmoke(
            state.x + lx * side2 * 1.02 + fx * -1.6,
            state.z + lz * side2 * 1.02 + fz * -1.6,
            -fx, -fz
          );
        }
      }
    }

    sparks.update(dt);
    if (softOn) soft.update(dt);

    var scale = rendererHeight() / (2 * Math.tan(camera.fov * Math.PI / 360));
    sparks.setScale(scale);
    soft.setScale(scale);
  }

  function rendererHeight() {
    var el = UR.renderer && UR.renderer.domElement;
    return el ? el.height : 800;
  }

  // ------------------------------------------------------- correr antes do render
  // O núcleo emite 'frame' depois de desenhar; para mexer na câmara e no carro
  // antes do frame sair, instalo-me imediatamente antes do render.
  var inTick = false;
  var lastT = (window.performance && performance.now) ? performance.now() : Date.now();

  function beforeRender() {
    if (inTick) return;
    inTick = true;
    if (window.requestAnimationFrame) requestAnimationFrame(function () { inTick = false; });
    else setTimeout(function () { inTick = false; }, 0);

    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    var dt = (now - lastT) / 1000;
    lastT = now;
    if (!(dt > 0)) return;
    tick(Math.min(0.05, Math.max(0.0005, dt)));
  }

  var composer = UR.composer;
  if (composer && composer.render) {
    var origComposer = composer.render.bind(composer);
    composer.render = function () { beforeRender(); return origComposer(); };
  }
  if (UR.renderer && UR.renderer.render) {
    var origRenderer = UR.renderer.render.bind(UR.renderer);
    UR.renderer.render = function (a, b) { beforeRender(); return origRenderer(a, b); };
  }

  // ---------------------------------------------------------------- eventos
  UR.on('collision', function (c) {
    if (!c) return;
    var power = clamp((c.impact || 4) / 15, 0.22, 1.5) * (c.kind === 'traffic' ? 1.15 : 0.9);
    var fx = Math.sin(state.heading), fz = -Math.cos(state.heading);
    var nx = c.normalX || 0;
    var px = c.x + fx * 2.15 + nx * 0.55;
    var pz = c.z + fz * 2.15;
    impactAt(px, 0.78, pz, power);
    carImpact(power * 0.75);
    camShake = Math.min(1.4, camShake + 0.22 + power * 0.45);
    state.shake = Math.max(state.shake, 0.26 + power * 0.3);
  });

  UR.on('level', function () {
    sparks.clear();
    soft.clear();
    pitch.x = pitch.v = 0;
    roll.x = roll.v = 0;
    heave.x = heave.v = 0;
    kick = 0;
    camShake = 0;
    camInit = false;
    fovS = (window.innerWidth / window.innerHeight < 1) ? 74 : 62;
    prevSpeed = 0;
    spin = 0;
  });

  UR.on('quality', function (e) {
    if (e && typeof e.tier === 'number') setTier(e.tier);
  });

  setTier(q && typeof q.tier === 'number' ? q.tier : 2);

  // superfície mínima para diagnóstico/verificação
  UR.anim = {
    impact: function (p) { carImpact(p || 1); camShake = 1; impactAt(state.x, 0.8, state.z + 2.2, p || 1); },
    setTier: setTier,
    wheels: wheels,
    rig: rig
  };
})();
