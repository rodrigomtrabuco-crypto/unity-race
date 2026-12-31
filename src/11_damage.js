/* ============================================================================
   UNITY RACE · 11_damage.js — DANO GEOMÉTRICO REAL (sem PNG/decalque)
   ----------------------------------------------------------------------------
   Módulo especialista. Corre depois do núcleo (usa window.UnityRace).
   Não toca em 01-06, não importa nada, não mexe no render loop.

   O QUE FAZ
   · amassa a chapa: deforma os vértices da carroçaria na zona do impacto,
     proporcional à força, com dobra de metal e pintura escurecida no vinco;
   · arranca peças: espelhos, para-choques, grelha, capô, aileron, faróis;
     as peças voam com física própria, quicam no chão e ficam para trás;
   · faíscas, fumo e estilhaços no impacto; fumo contínuo quando está muito
     batido; vidro estala em impactos fortes na zona do habitáculo;
   · o dano conduz pior: perda de potência, direção a puxar para o lado
     batido, menos aderência e rodas empenadas;
   · barra de DANO no HUD (criada pelo próprio módulo).

   API
   UnityRace.damage = {
     health (0..1), power (0..1), grip (0..1), steerPull (rad/s),
     zones {front,rear,left,right} (0..1), parts (nº de peças arrancadas),
     reset(), hit({x,z,impact,normalX,kind}) , selfApply
   }
   Por omissão selfApply = true: o módulo aplica sozinho os efeitos na
   condução (via evento 'frame'). Se o integrador quiser aplicá-los ele
   próprio, basta pôr UnityRace.damage.selfApply = false e ler os valores.
   ========================================================================== */
(function () {
  'use strict';

  var R = window.UnityRace;
  if (!R) { console.warn('[damage] UnityRace ainda não existe; à espera…'); }
  if (R) boot(R); else waitFor(boot, 0);

  function waitFor(fn, n) {
    if (window.UnityRace) return fn(window.UnityRace);
    if (n > 600) return console.warn('[damage] desisti à espera de UnityRace');
    requestAnimationFrame(function () { waitFor(fn, n + 1); });
  }

  function boot(R) {
    var THREE = R.THREE;
    var scene = R.scene, state = R.state, q = R.q, city = R.city;
    var car = R.car;
    if (!THREE || !scene || !car || !car.group) return console.warn('[damage] falta carro/cena');

    var V3 = THREE.Vector3;
    var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
    var rnd = function (a, b) { return a + Math.random() * (b - a); };
    var fract = function (x) { return x - Math.floor(x); };
    var hash = function (i, s) { return fract(Math.sin(i * 127.1 + s * 311.7) * 43758.5453); };
    var tier = function () { return (q && typeof q.tier === 'number') ? q.tier : 2; };

    /* ---------------------------------------------------------------- carro */
    var group = car.group;

    var carDmg = car.damage || null;
    var shells = [];
    group.traverse(function (o) {
      if (o.isMesh && o.geometry && o.geometry.type === 'ExtrudeGeometry') shells.push(o);
    });
    shells.sort(function (a, b) { return b.geometry.attributes.position.count - a.geometry.attributes.position.count; });
    var body = (carDmg && carDmg.shell) || shells[0] || null;
    var glass = (carDmg && carDmg.glass) || shells[1] || null;
    if (!body) return console.warn('[damage] carroçaria não encontrada');

    var geo = body.geometry;
    var posA = geo.attributes.position;
    var norA = geo.attributes.normal;
    var N = posA.count;
    var origPos = new Float32Array(posA.array);
    var origNor = norA ? new Float32Array(norA.array) : null;

    // pintura: cópia própria com vertexColors para escurecer a chapa amassada
    var paintMat = body.material;          // pintura original (capô usa esta)
    var bodyMat = body.material.clone();
    bodyMat.vertexColors = true;
    body.material = bodyMat;
    var colArr = new Float32Array(N * 3);
    for (var ci = 0; ci < colArr.length; ci++) colArr[ci] = 1;
    var colA = new THREE.BufferAttribute(colArr, 3);
    geo.setAttribute('color', colA);

    // vértices soldados (a geometria extrudida é não-indexada: duplicados na
    // mesma posição têm de receber o mesmo deslocamento, senão abre fendas)
    var weld = new Int32Array(N);
    var bucketCount = 0;
    (function () {
      var map = new Map();
      for (var i = 0; i < N; i++) {
        var k = Math.round(origPos[i * 3] * 1e4) + ',' + Math.round(origPos[i * 3 + 1] * 1e4) + ',' + Math.round(origPos[i * 3 + 2] * 1e4);
        var b = map.get(k);
        if (b === undefined) { b = bucketCount++; map.set(k, b); }
        weld[i] = b;
      }
    })();

    // normais: média por posição soldada, mas separada em grupos por ângulo
    // (arestas vivas do carro ficam vivas, curvas ficam lisas)
    var buckets = new Array(bucketCount);
    for (var bi = 0; bi < N; bi++) { var bb = weld[bi]; (buckets[bb] || (buckets[bb] = [])).push(bi); }

    function recomputeNormals() {
      if (!norA) return;
      var p = posA.array, n = norA.array;
      var fn = new Float32Array(N * 3);
      for (var t = 0; t < N; t += 3) {
        var ax = p[t * 3], ay = p[t * 3 + 1], az = p[t * 3 + 2];
        var bx = p[t * 3 + 3], by = p[t * 3 + 4], bz = p[t * 3 + 5];
        var cx = p[t * 3 + 6], cy = p[t * 3 + 7], cz = p[t * 3 + 8];
        var ux = bx - ax, uy = by - ay, uz = bz - az;
        var vx = cx - ax, vy = cy - ay, vz = cz - az;
        var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= l; ny /= l; nz /= l;
        for (var k = 0; k < 3; k++) { var ii = (t + k) * 3; fn[ii] = nx; fn[ii + 1] = ny; fn[ii + 2] = nz; }
      }
      var LIM = 0.78; // ~38°
      for (var b = 0; b < buckets.length; b++) {
        var idxs = buckets[b];
        if (!idxs) continue;
        var cl = [];
        for (var a = 0; a < idxs.length; a++) {
          var vi = idxs[a] * 3;
          var fx = fn[vi], fy = fn[vi + 1], fz = fn[vi + 2];
          var best = -1, bestD = LIM;
          for (var c = 0; c < cl.length; c++) {
            var g = cl[c];
            var gl = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) || 1;
            var d = (fx * g[0] + fy * g[1] + fz * g[2]) / gl;
            if (d > bestD) { bestD = d; best = c; }
          }
          if (best < 0) cl.push([fx, fy, fz]);
          else { var q2 = cl[best]; q2[0] += fx; q2[1] += fy; q2[2] += fz; }
        }
        for (var a2 = 0; a2 < idxs.length; a2++) {
          var vi2 = idxs[a2] * 3;
          var fx2 = fn[vi2], fy2 = fn[vi2 + 1], fz2 = fn[vi2 + 2];
          var pick = cl[0], pickD = -2;
          for (var c2 = 0; c2 < cl.length; c2++) {
            var g2 = cl[c2];
            var gl2 = Math.sqrt(g2[0] * g2[0] + g2[1] * g2[1] + g2[2] * g2[2]) || 1;
            var d2 = (fx2 * g2[0] + fy2 * g2[1] + fz2 * g2[2]) / gl2;
            if (d2 > pickD) { pickD = d2; pick = g2; }
          }
          var pl = Math.sqrt(pick[0] * pick[0] + pick[1] * pick[1] + pick[2] * pick[2]) || 1;
          var o = idxs[a2] * 3;
          n[o] = pick[0] / pl; n[o + 1] = pick[1] / pl; n[o + 2] = pick[2] / pl;
        }
      }
      norA.needsUpdate = true;
    }

    /* ------------------------------------------------------------- amolgadelas */
    var MAX_DENTS = 30;
    var dents = [];   // {x,y,z, dx,dy,dz, r, amp, seed}
    var dentSeed = 0;

    function rebuild() {
      var p = posA.array, c = colA.array;
      p.set(origPos);
      for (var i = 0; i < c.length; i++) c[i] = 1;
      for (var d = 0; d < dents.length; d++) stamp(dents[d]);
      posA.needsUpdate = true;
      colA.needsUpdate = true;
      geo.computeBoundingSphere();
      recomputeNormals();
    }

    // carimba uma amolgadela: empurra a chapa na direção do impacto, com dobra
    // no rebordo e vinco escuro no centro
    function stamp(dn) {
      var p = posA.array, c = colA.array, nrm = origNor;
      var R2 = dn.r * dn.r;
      for (var i = 0; i < N; i++) {
        var i3 = i * 3;
        var ox = origPos[i3], oy = origPos[i3 + 1], oz = origPos[i3 + 2];
        var dx = ox - dn.x, dy = (oy - dn.y) * 1.75, dz = oz - dn.z;
        var dist2 = dx * dx + dy * dy + dz * dz;
        if (dist2 > R2) continue;
        // só a chapa virada para o lado do embate
        if (nrm) {
          var nd = nrm[i3] * dn.dx + nrm[i3 + 1] * dn.dy + nrm[i3 + 2] * dn.dz;
          if (nd > 0.35) continue;
        }
        var t = 1 - Math.sqrt(dist2) / dn.r;          // 0 no rebordo, 1 no centro
        var w = t * t * (3 - 2 * t);                    // smoothstep
        var jitter = (hash(i, dn.seed) - 0.5) * 0.35;   // chapa nunca amassa certinho
        var push = dn.amp * (w + jitter * w * 0.6);
        var fold = dn.amp * 0.22 * w * (1 - w) * 4;     // lábio levantado à volta
        p[i3] += dn.dx * (push - fold);
        p[i3 + 1] += dn.dy * (push - fold);
        p[i3 + 2] += dn.dz * (push - fold);
        // vinco: escurece a pintura onde a chapa vergou
        var scuff = clamp(w * 1.25, 0, 1) * 0.62;
        var shade = 1 - scuff;
        if (c[i3] > shade) { c[i3] = shade; c[i3 + 1] = shade; c[i3 + 2] = shade; }
      }
    }

    /* ---------------------------------------------------------------- peças */
    var kids = [];
    for (var gi = 0; gi < group.children.length; gi++) {
      var ch = group.children[gi];
      if (ch.isMesh) kids.push(ch);
    }
    var used = [];
    function take(key, test, hp, label) {
      var meshes = [];
      for (var i = 0; i < kids.length; i++) {
        var m = kids[i];
        if (used.indexOf(m) >= 0) continue;
        if (test(m.position)) { meshes.push(m); used.push(m); }
      }
      if (!meshes.length) return null;
      var anchor = new V3();
      for (var j = 0; j < meshes.length; j++) anchor.add(meshes[j].position);
      anchor.multiplyScalar(1 / meshes.length);
      var p = { key: key, label: label || key, meshes: meshes, anchor: anchor, hp: hp, dmg: 0, gone: false, home: [] };
      for (var k = 0; k < meshes.length; k++) {
        p.home.push({ mesh: meshes[k], pos: meshes[k].position.clone(), quat: meshes[k].quaternion.clone(), visible: meshes[k].visible });
      }
      return p;
    }

    var parts = [];
    function add(p) { if (p) parts.push(p); }

    // lista publicada pelo núcleo (UnityRace.car.damage.parts): [{name, mesh, home}]
    if (carDmg && carDmg.parts && carDmg.parts.length) {
      var hpByName = { mirror: 0.30, splitter: 0.55, diffuser: 0.55, wing: 0.60, grille: 0.45, hood: 0.55 };
      var labelByName = { mirror: 'espelho', splitter: 'para-choques', diffuser: 'difusor', wing: 'aileron', grille: 'grelha', hood: 'capô' };
      var seenName = {};
      for (var cpi = 0; cpi < carDmg.parts.length; cpi++) {
        var cp = carDmg.parts[cpi];
        if (!cp || !cp.mesh) continue;
        var nm = cp.name || 'part';
        seenName[nm] = (seenName[nm] || 0) + 1;
        var key2 = seenName[nm] > 1 ? nm + seenName[nm] : nm;
        var hp2 = hpByName[nm] !== undefined ? hpByName[nm] : 0.5;
        parts.push({
          key: key2, label: labelByName[nm] || nm, meshes: [cp.mesh],
          anchor: cp.mesh.position.clone(), hp: hp2, dmg: 0, gone: false,
          home: [{ mesh: cp.mesh, pos: cp.mesh.position.clone(), quat: cp.mesh.quaternion.clone(), visible: cp.mesh.visible }]
        });
      }
    }
    // tags opcionais: se o integrador marcar userData.dmg = 'mirrorL' etc, usa isso
    var tagged = {};
    for (var ti = 0; ti < kids.length; ti++) {
      var tg = kids[ti].userData && kids[ti].userData.dmg;
      if (tg) { (tagged[tg] || (tagged[tg] = [])).push(kids[ti]); used.push(kids[ti]); }
    }
    for (var tk in tagged) {
      var ms = tagged[tk], an = new V3();
      for (var mi = 0; mi < ms.length; mi++) an.add(ms[mi].position);
      an.multiplyScalar(1 / ms.length);
      var hpMap = { mirrorL: 0.3, mirrorR: 0.3, bumperF: 0.55, bumperR: 0.55, grille: 0.45, wing: 0.6, hood: 0.85, headL: 0.55, headR: 0.55, tailL: 0.6, tailR: 0.6 };
      var tp = { key: tk, label: tk, meshes: ms, anchor: an, hp: hpMap[tk] || 0.5, dmg: 0, gone: false, home: [] };
      for (var mj = 0; mj < ms.length; mj++) tp.home.push({ mesh: ms[mj], pos: ms[mj].position.clone(), quat: ms[mj].quaternion.clone(), visible: ms[mj].visible });
      parts.push(tp);
    }
    if (!parts.length) {
    if (!tagged.mirrorL) add(take('mirrorL', function (p) { return p.x < -0.88 && p.y > 0.92 && p.y < 1.25 && Math.abs(p.z - 0.62) < 0.35; }, 0.3, 'espelho esquerdo'));
    if (!tagged.mirrorR) add(take('mirrorR', function (p) { return p.x > 0.88 && p.y > 0.92 && p.y < 1.25 && Math.abs(p.z - 0.62) < 0.35; }, 0.3, 'espelho direito'));
    if (!tagged.bumperF) add(take('bumperF', function (p) { return p.z > 1.9 && p.y < 0.5; }, 0.55, 'para-choques'));
    if (!tagged.grille) add(take('grille', function (p) { return p.z > 2.2 && p.y >= 0.5 && p.y < 0.68; }, 0.45, 'grelha'));
    if (!tagged.bumperR) add(take('bumperR', function (p) { return p.z < -1.95 && p.y < 0.55; }, 0.55, 'difusor'));
    if (!tagged.wing) add(take('wing', function (p) { return p.z < -1.7 && p.y > 0.9; }, 0.6, 'aileron'));
    if (!tagged.headL && !tagged.headR) add(take('head', function (p) { return p.z > 2.15 && p.y > 0.7 && p.y < 0.9; }, 0.55, 'faróis'));
    if (!tagged.tailL && !tagged.tailR) add(take('tail', function (p) { return p.z < -2.2 && p.y > 0.8 && p.y < 0.95; }, 0.6, 'farolins'));

    }

    // ---- capô: painel próprio por cima da chapa da frente + vão do motor
    var hood = null, bayPlate = null, battery = null;
    if (!tagged.hood) {
      var hoodMesh = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.05, 0.98), paintMat);
      hoodMesh.position.set(0, 0.985, 1.44);
      hoodMesh.rotation.x = 0.205;
      group.add(hoodMesh);
      var bayMat = new THREE.MeshStandardMaterial({ color: 0x121517, metalness: 0.5, roughness: 0.85 });
      bayPlate = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.02, 0.78), bayMat);
      bayPlate.position.set(0, 0.918, 1.42); group.add(bayPlate);
      battery = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.13, 0.2), bayMat);
      battery.position.set(0.4, 0.955, 1.12); group.add(battery);
      hood = { key: 'hood', label: 'capô', meshes: [hoodMesh], anchor: hoodMesh.position.clone(), hp: 0.55, dmg: 0, gone: false, home: [] };
      hood.home.push({ mesh: hoodMesh, pos: hoodMesh.position.clone(), quat: hoodMesh.quaternion.clone(), visible: true });
      parts.push(hood);
    }

    /* --------------------------------------------------------------- destroços */
    var debris = [];
    var MAX_DEBRIS = 14;

    function detach(part, dirWorld, force) {
      if (part.gone) return;
      part.gone = true;
      for (var i = 0; i < part.meshes.length; i++) {
        var m = part.meshes[i];
        var wp = new V3(), wq = new THREE.Quaternion();
        m.updateWorldMatrix(true, false);
        m.getWorldPosition(wp); m.getWorldQuaternion(wq);
        group.remove(m);
        scene.add(m);
        m.position.copy(wp); m.quaternion.copy(wq);
        debris.push({
          mesh: m, life: 0,
          v: new V3(dirWorld.x * force * 4 + rnd(-2, 2), rnd(2.5, 6.5) + force * 0.8, dirWorld.z * force * 4 + rnd(-2, 2)),
          w: new V3(rnd(-7, 7), rnd(-7, 7), rnd(-7, 7)),
          rest: false
        });
      }
      while (debris.length > MAX_DEBRIS) {
        var old = debris.shift();
        if (old.mesh.parent) old.mesh.parent.remove(old.mesh);
      }
      sparkBurst(part.anchor.x, part.anchor.y, part.anchor.z, 10, 0.5);
      if (R.toast && part.key === 'hood') R.toast('CAPÔ FORA', 'o motor está à vista');
    }

    function updateDebris(dt) {
      for (var i = debris.length - 1; i >= 0; i--) {
        var d = debris[i];
        d.life += dt;
        if (!d.rest) {
          d.v.y -= 19 * dt;
          d.mesh.position.addScaledVector(d.v, dt);
          d.mesh.rotation.x += d.w.x * dt;
          d.mesh.rotation.y += d.w.y * dt;
          d.mesh.rotation.z += d.w.z * dt;
          if (d.mesh.position.y < 0.12) {
            d.mesh.position.y = 0.12;
            if (Math.abs(d.v.y) < 1.6) { d.rest = true; d.v.set(0, 0, 0); d.w.set(0, 0, 0); }
            else { d.v.y = -d.v.y * 0.32; d.v.x *= 0.62; d.v.z *= 0.62; d.w.multiplyScalar(0.55); }
          }
        }
        // fica para trás (o mundo anda): some quando está longe
        if (d.life > 9 || Math.abs(d.mesh.position.z - state.z) > 150) {
          if (d.mesh.parent) d.mesh.parent.remove(d.mesh);
          debris.splice(i, 1);
        }
      }
    }

    /* ------------------------------------------------------------- partículas */
    function makeSystem(max, additive) {
      var pos = new Float32Array(max * 3);
      var col = new Float32Array(max * 3);
      var siz = new Float32Array(max);
      var alp = new Float32Array(max);
      var g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g2.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      g2.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
      g2.setAttribute('aAlpha', new THREE.BufferAttribute(alp, 1));
      g2.setDrawRange(0, max);
      var mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        vertexShader: 'attribute float aSize; attribute float aAlpha; attribute vec3 aColor;' +
          'varying float vA; varying vec3 vC;' +
          'void main(){ vA=aAlpha; vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0);' +
          'gl_PointSize=aSize*(420.0/max(1.0,-mv.z)); gl_Position=projectionMatrix*mv; }',
        fragmentShader: 'varying float vA; varying vec3 vC;' +
          'void main(){ vec2 d=gl_PointCoord-vec2(0.5); float r=length(d); if(r>0.5) discard;' +
          'gl_FragColor=vec4(vC, vA*smoothstep(0.5,0.04,r)); }'
      });
      var pts = new THREE.Points(g2, mat);
      pts.frustumCulled = false;
      scene.add(pts);

      var P = new Array(max);
      for (var i = 0; i < max; i++) P[i] = { a: 0 };
      var cursor = 0;

      function emit(o) {
        var p = P[cursor];
        cursor = (cursor + 1) % max;
        p.a = 1; p.life = 0; p.max = o.life;
        p.x = o.x; p.y = o.y; p.z = o.z;
        p.vx = o.vx; p.vy = o.vy; p.vz = o.vz;
        p.s0 = o.s0; p.s1 = o.s1 === undefined ? o.s0 : o.s1;
        p.r = o.r; p.g = o.g; p.b = o.b;
        p.grav = o.grav === undefined ? 1 : o.grav;
        p.drag = o.drag === undefined ? 1 : o.drag;
        p.fade = o.fade === undefined ? 1 : o.fade;
      }

      function update(dt) {
        for (var i = 0; i < max; i++) {
          var p = P[i];
          if (!p.a) { alp[i] = 0; siz[i] = 0; continue; }
          p.life += dt;
          if (p.life >= p.max) { p.a = 0; alp[i] = 0; siz[i] = 0; continue; }
          var k = Math.exp(-p.drag * dt);
          p.vx *= k; p.vz *= k;
          p.vy = p.vy * k - 19 * p.grav * dt;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < 0.04) { p.y = 0.04; p.vy = Math.abs(p.vy) * 0.25; p.vx *= 0.6; p.vz *= 0.6; }
          var t = p.life / p.max;
          var i3 = i * 3;
          pos[i3] = p.x; pos[i3 + 1] = p.y; pos[i3 + 2] = p.z;
          col[i3] = p.r; col[i3 + 1] = p.g; col[i3 + 2] = p.b;
          siz[i] = p.s0 + (p.s1 - p.s0) * t;
          alp[i] = p.fade * (1 - t) * (t < 0.12 ? t / 0.12 : 1);
        }
        g2.attributes.position.needsUpdate = true;
        g2.attributes.aColor.needsUpdate = true;
        g2.attributes.aSize.needsUpdate = true;
        g2.attributes.aAlpha.needsUpdate = true;
      }

      function clear() { for (var i = 0; i < max; i++) { P[i].a = 0; alp[i] = 0; siz[i] = 0; } }

      return { emit: emit, update: update, clear: clear };
    }

    var SPARKS_MAX = 240, SMOKE_MAX = 180;
    var sparks = makeSystem(SPARKS_MAX, true);
    var smoke = makeSystem(SMOKE_MAX, false);
    var tmpW = new V3();

    // explosão de faíscas a partir de um ponto LOCAL do carro
    function sparkBurst(lx, ly, lz, n, power) {
      if (tier() < 1) n = Math.round(n * 0.5);
      l2w(tmpW.set(lx, ly, lz));
      for (var i = 0; i < n; i++) {
        var a = Math.random() * Math.PI * 2, s = rnd(2, 9) * (0.5 + power);
        sparks.emit({
          x: tmpW.x + rnd(-0.12, 0.12), y: tmpW.y + rnd(-0.12, 0.12), z: tmpW.z + rnd(-0.12, 0.12),
          vx: Math.cos(a) * s, vy: rnd(1, 7) * (0.4 + power), vz: Math.sin(a) * s,
          life: rnd(0.25, 0.7), s0: rnd(0.16, 0.4), s1: 0.03,
          r: 1, g: rnd(0.65, 0.95), b: rnd(0.2, 0.55), grav: 1, drag: 1.6
        });
      }
    }

    function smokePuff(lx, ly, lz, n, dark) {
      if (tier() < 1) n = Math.round(n * 0.4);
      l2w(tmpW.set(lx, ly, lz));
      for (var i = 0; i < n; i++) {
        var v = rnd(0.4, 1.6);
        smoke.emit({
          x: tmpW.x + rnd(-0.2, 0.2), y: tmpW.y + rnd(-0.1, 0.2), z: tmpW.z + rnd(-0.2, 0.2),
          vx: rnd(-v, v), vy: rnd(0.6, 2.0), vz: rnd(-v, v),
          life: rnd(1.2, 2.8), s0: rnd(0.5, 0.9), s1: rnd(2.2, 4.2),
          r: dark ? 0.10 : 0.62, g: dark ? 0.10 : 0.64, b: dark ? 0.11 : 0.68,
          grav: -0.12, drag: 0.9, fade: dark ? 0.55 : 0.30
        });
      }
    }

    // estilhaços de vidro
    function glassBurst(lx, ly, lz) {
      l2w(tmpW.set(lx, ly, lz));
      for (var i = 0; i < 18; i++) {
        var a = Math.random() * Math.PI * 2, s = rnd(1.5, 6);
        sparks.emit({
          x: tmpW.x, y: tmpW.y, z: tmpW.z,
          vx: Math.cos(a) * s, vy: rnd(1, 5), vz: Math.sin(a) * s,
          life: rnd(0.5, 1.1), s0: rnd(0.12, 0.26), s1: 0.04,
          r: 0.72, g: 0.92, b: 1.0, grav: 1.2, drag: 0.8
        });
      }
    }

    /* --------------------------------------------------------- estado do dano */
    var dmg = { health: 1, points: 0, front: 0, rear: 0, left: 0, right: 0, partsGone: 0 };
    // balanceamento: 100 pontos = carro destruído. 1 embate forte ≈ 15 pontos
    // (≈ 7 embates fortes para acabar). O integrador pode afinar em runtime:
    // UnityRace.damage.balance.scale = 1.5  (mais dano) ou 0.6 (menos dano)
    var balance = { scale: 1, minPoints: 2.5, maxPoints: 17 };
    function severity(force) {
      var f = Math.abs(force || 0);
      // aceita m/s (embate a 26 m/s) ou gravidade 0..1 (0.8 = forte)
      var pts = f <= 1.5 ? f * 16 : f * 0.58;
      return clamp(pts, balance.minPoints, balance.maxPoints);
    }
    var selfApply = true;
    var smokeTimer = 0, tAcc = 0;

    var overall = function () { return clamp(1 - dmg.health, 0, 1); };
    var powerF = function () { return clamp(1 - 0.52 * dmg.front - 0.22 * overall(), 0.35, 1); };
    var gripF = function () { return clamp(1 - 0.32 * overall(), 0.6, 1); };
    var pullF = function () { return clamp((dmg.right - dmg.left) * 0.8, -0.45, 0.45); };

    // mundo <-> carro sem depender da matriz (o grupo ainda tem a posição da
    // frame anterior quando o evento 'collision' chega)
    function carAngle() { return Math.PI - (state.heading || 0); }
    function w2l(wx, wy, wz, out) {
      var a = carAngle(), c = Math.cos(a), s = Math.sin(a);
      var dx = wx - state.x, dz = wz - state.z;
      return out.set(dx * c - dz * s, wy, dx * s + dz * c);
    }
    function d2l(dx, dy, dz, out) {
      var a = carAngle(), c = Math.cos(a), s = Math.sin(a);
      var lx = dx * c - dz * s, lz = dx * s + dz * c;
      var len = Math.sqrt(lx * lx + dy * dy + lz * lz) || 1;
      return out.set(lx / len, dy / len, lz / len);
    }
    function l2w(v) {
      var a = carAngle(), c = Math.cos(a), s = Math.sin(a);
      return v.set(state.x + v.x * c + v.z * s, v.y, state.z - v.x * s + v.z * c);
    }

    /* ------------------------------------------------------------------ HUD */
    var hudEl = null, hudFill = null, hudPct = null, hudFlash = 0;
    function buildHud() {
      if (hudEl) return;
      var host = document.getElementById('hud') || document.body;
      hudEl = document.createElement('div');
      hudEl.id = 'dmgHud';
      hudEl.style.cssText = 'position:absolute;left:50%;transform:translateX(-50%);' +
        'bottom:calc(24px + env(safe-area-inset-bottom));width:168px;pointer-events:none;' +
        'opacity:.92;transition:opacity .35s ease';
      hudEl.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:baseline;' +
        'font:700 9px/1 ui-sans-serif,system-ui,-apple-system,sans-serif;letter-spacing:.22em;' +
        'text-transform:uppercase;color:#9fb0cc;margin-bottom:4px">' +
        '<span>Dano</span><span id="dmgPct" style="color:#eaf1ff;letter-spacing:.06em">0%</span></div>' +
        '<div style="height:6px;border-radius:4px;background:rgba(255,255,255,.13);overflow:hidden;' +
        'box-shadow:0 0 0 1px rgba(140,170,255,.18)">' +
        '<div id="dmgFill" style="height:100%;width:0%;border-radius:4px;' +
        'background:linear-gradient(90deg,#22e6d0,#ffd166,#ff4d5e);transition:width .12s linear"></div></div>';
      host.appendChild(hudEl);
      hudFill = hudEl.querySelector('#dmgFill');
      hudPct = hudEl.querySelector('#dmgPct');
    }

    function updateHud(dt) {
      if (!hudEl) return;
      hudFlash = Math.max(0, hudFlash - dt * 2.2);
      var pct = Math.round(clamp(dmg.points, 0, 100));
      hudFill.style.width = pct + '%';
      hudPct.textContent = pct + '%' + (dmg.partsGone ? ' · ' + dmg.partsGone + ' peça' + (dmg.partsGone > 1 ? 's' : '') : '');
      hudPct.style.color = pct > 65 ? '#ff8a95' : (pct > 30 ? '#ffd166' : '#eaf1ff');
      hudEl.style.opacity = hudFlash > 0 ? 1 : 0.92;
    }

    /* -------------------------------------------------------------- impacto */
    var tmpL = new V3(), tmpD = new V3();
    var lastHit = -1;

    function hit(wx, wy, wz, wdx, wdz, force) {
      if (!body) return;
      if (wx && typeof wx === 'object') {
        var o = wx;
        var dxx = (o.dx !== undefined) ? o.dx : ((o.normalX !== undefined) ? o.normalX : 0);
        var dzz = (o.dz !== undefined) ? o.dz : -1;
        return hit(o.x, (o.y !== undefined ? o.y : 0.7), o.z, dxx, dzz,
          (o.impact !== undefined ? o.impact : (o.force !== undefined ? o.force : 1)));
      }
      var now = performance.now();
      if (now - lastHit < 40) return;          // não empilha amolgadelas no mesmo frame
      lastHit = now;

      var f = force <= 1.5 ? clamp(force, 0.12, 1) : clamp(force / 24, 0.12, 1);
      var p = w2l(wx, wy, wz, tmpL);
      var d = d2l(wdx, 0, wdz, tmpD);
      if (p.length() > 4.5) {                   // contacto fora do carro: encosta à chapa
        p.set(clamp(p.x, -1.1, 1.1), clamp(p.y, 0.25, 1.5), clamp(p.z, -2.5, 2.5));
      }

      // ---- amolgadela geométrica
      var amp = 0.05 + 0.26 * f;
      var rad = 0.50 + 0.72 * f;
      dents.push({ x: p.x, y: p.y, z: p.z, dx: d.x, dy: d.y, dz: d.z, r: rad, amp: amp, seed: ++dentSeed });
      if (dents.length > (tier() >= 2 ? MAX_DENTS : 12)) dents.shift();
      rebuild();

      // ---- zonas + saúde
      if (p.z > 0.4) dmg.front = clamp(dmg.front + f * 0.75, 0, 1);
      else if (p.z < -0.4) dmg.rear = clamp(dmg.rear + f * 0.7, 0, 1);
      if (p.x < -0.25) dmg.left = clamp(dmg.left + f * 0.7, 0, 1);
      else if (p.x > 0.25) dmg.right = clamp(dmg.right + f * 0.7, 0, 1);
      dmg.points = clamp(dmg.points + severity(force) * balance.scale, 0, 100);
      dmg.health = 1 - dmg.points / 100;

      // ---- peças a saltar
      var wd = new V3(wdx, 0, wdz);
      if (wd.lengthSq() < 0.001) wd.set(0, 0, 1);
      wd.normalize();
      for (var i = 0; i < parts.length; i++) {
        var pt = parts[i];
        if (pt.gone) continue;
        var dist = pt.anchor.distanceTo(p);
        if (dist > 2.1) continue;
        pt.dmg += f * (1.35 - dist / 2.1) * 1.15;
        if (pt.dmg > pt.hp) { detach(pt, wd, 1 + f * 2.2); dmg.partsGone++; }
      }

      // ---- faíscas, fumo, vidro
      sparkBurst(p.x, p.y, p.z, Math.round(9 + 26 * f), f);
      smokePuff(p.x, p.y, p.z, Math.round(2 + 5 * f), false);
      if (f > 0.42 && p.y > 0.95 && glass && glass.visible) {
        glass.visible = false;
        glassBurst(p.x, p.y, p.z);
        smokePuff(p.x, p.y, p.z, 3, false);
      }
      if (f > 0.6) smokePuff(p.x, p.y, p.z, 4, true);

      if (state) {
        state.shake = Math.min(1.1, Math.max(state.shake || 0, 0.16 + 0.6 * f));
        state.hitFlash = 1;
      }
      hudFlash = 1;
    }

    /* ---------------------------------------------------------------- rodas */
    var hubs = [];
    for (var hi = 0; hi < group.children.length; hi++) {
      var o = group.children[hi];
      if (o.isGroup && o.children.length === 2 && o.children[0].isMesh && o.children[1].isMesh &&
        Math.abs(o.position.y - 0.44) < 0.22) hubs.push(o);
    }
    if (carDmg && carDmg.wheels && carDmg.wheels.length) hubs = carDmg.wheels.slice();
    var damp2 = function (a, b, l, dt) { return a + (b - a) * (1 - Math.exp(-l * dt)); };

    function updateWheels(dt) {
      for (var i = 0; i < hubs.length; i++) {
        var h = hubs[i];
        var side = h.position.x < 0 ? -1 : 1;
        var d = side < 0 ? dmg.left : dmg.right;
        var toe = d > 0.35 ? side * 0.16 * (d - 0.35) / 0.65 : 0;
        var camber = d > 0.35 ? -side * 0.13 * (d - 0.35) / 0.65 : 0;
        h.rotation.y = damp2(h.rotation.y, toe, 6, dt);
        h.rotation.z = damp2(h.rotation.z, camber, 6, dt);
      }
    }

    /* ---------------------------------------------------------------- reset */
    function reset() {
      dents.length = 0;
      dentSeed = 0;
      rebuild();
      for (var i = 0; i < parts.length; i++) {
        var pt = parts[i];
        if (pt.gone) {
          for (var k = 0; k < pt.home.length; k++) {
            var h = pt.home[k];
            if (h.mesh.parent) h.mesh.parent.remove(h.mesh);
            group.add(h.mesh);
            h.mesh.position.copy(h.pos);
            h.mesh.quaternion.copy(h.quat);
            h.mesh.visible = h.visible;
          }
          pt.gone = false;
        }
        pt.dmg = 0;
      }
      for (var d = 0; d < debris.length; d++) if (debris[d].mesh.parent) debris[d].mesh.parent.remove(debris[d].mesh);
      debris.length = 0;
      dmg.health = 1; dmg.points = 0; dmg.front = 0; dmg.rear = 0; dmg.left = 0; dmg.right = 0; dmg.partsGone = 0;
      sparks.clear(); smoke.clear();
      if (glass) glass.visible = true;
      for (var w = 0; w < hubs.length; w++) { hubs[w].rotation.y = 0; hubs[w].rotation.z = 0; }
      hudFlash = 0;
      lastHit = -1;
    }

    /* ------------------------------------------------------------- integração */
    R.on('collision', function (c) {
      if (!c) return;
      if (c.kind === 'wall') {
        var nx = (typeof c.normalX === 'number' && c.normalX) ? c.normalX : -(c.x < 0 ? -1 : 1);
        hit(c.x - nx * 0.95, 0.72, c.z, nx, 0, c.impact || 0);
      } else {
        var ox = (typeof c.otherX === 'number') ? c.otherX : c.x;
        var oz = (typeof c.otherZ === 'number') ? c.otherZ : c.z - 3.4;
        var dx = c.x - ox, dz = c.z - oz;
        if (Math.abs(dx) < 0.08 && Math.abs(dz) < 0.08) dx = 1;
        hit((c.x + ox) * 0.5, 0.68, (c.z + oz) * 0.5, dx, dz, c.impact || 0);
      }
    });

    R.on('level', function () { reset(); });

    R.on('frame', function (e) {
      var dt = Math.min((e && e.dt) || 0.0166, 0.05);
      sparks.update(dt);
      smoke.update(dt);
      updateDebris(dt);
      updateWheels(dt);

      if (state.running && overall() > 0.32 && tier() >= 1) {
        smokeTimer -= dt;
        if (smokeTimer <= 0) {
          smokeTimer = 0.10 + 0.30 * (1 - overall());
          var sz = dmg.front > 0.25 ? 1.55 : -1.55;
          smokePuff(0, 1.0, sz, tier() >= 2 ? 2 : 1, dmg.health < 0.3);
        }
      }

      if (api.selfApply && state.running) {
        var pw = powerF();
        if (pw < 0.995) state.speed *= 1 - (1 - pw) * 0.85 * dt;
        var pull = pullF();
        if (pull) state.heading += pull * dt * clamp((state.speed || 0) / 9, 0, 1);
      }

      tAcc += dt;
      if (tAcc > 0.1) { tAcc = 0; updateHud(dt); }
    });

    var api = {
      reset: reset,
      hit: hit,
      selfApply: selfApply,
      get health() { return dmg.health; },
      get points() { return dmg.points; },
      balance: balance,
      get power() { return powerF(); },
      get grip() { return gripF(); },
      get steerPull() { return pullF(); },
      get zones() { return { front: dmg.front, rear: dmg.rear, left: dmg.left, right: dmg.right }; },
      get parts() { return dmg.partsGone; },
      get partList() { return parts.map(function (p) { return { key: p.key, gone: p.gone }; }); }
    };
    R.damage = api;

    buildHud();
    reset();
    console.log('[damage] ativo · ' + parts.length + ' peças · ' + N + ' vértices deformáveis');
  }
})();
