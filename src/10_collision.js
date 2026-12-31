/*10_COLLISION_MODULE*/
/* =============================================================================
 * 10_collision.js — EQUIPA COLISÃO
 * Sistema de colisão completo para o Unity Race.
 * -----------------------------------------------------------------------------
 * Regras do contrato respeitadas:
 *   - zero imports; corre depois do build principal e usa window.UnityRace
 *   - não toca no render loop: entra pelos hooks 'frame' e 'level'
 *   - respeita q.tier (0/1/2) e corre em telemóvel (390x844)
 *
 * Convenção do jogo: heading h -> frente f = (sin h, -cos h)
 *                               direita r = (cos h,  sin h)
 * Tudo é OBB (caixa orientada) no plano XZ.
 *
 * O que faz
 *   1. Colisão precisa carro-carro (OBB + SAT, não caixa alinhada).
 *   2. Colisão com prédios, postes, carros estacionados, rails e limite da estrada.
 *   3. Resposta física: separação exacta, impulso com restituição, atrito de
 *      Coulomb, perda de energia e rotação quando a pancada é fora do centro.
 *   4. Anti-travessia: subpassos <= 0,30 m (nada atravessa nada, mesmo a 250 km/h).
 *   5. Anti-tremelique: folga (slop), impulso só com aproximação, sem bias.
 *   6. O trânsito também é sólido: contra o jogador, contra os estáticos e entre si.
 *
 * API pública (em window.UnityRace.collision)
 *   stats            contadores (contactos, impactos, subpassos, profundidade máx.)
 *   setKerb(x|null)  liga/desliga o limite de estrada herdado do build 06
 *   resync()         força releitura dos estáticos da cidade
 *   probe(state)     profundidade de penetração actual (debug)
 * ========================================================================== */
(function () {
  'use strict';

  var VERSION = '1.1.0';

  /* ------------------------------------------------------------------ config */
  var CFG = {
    cellZ: 16,          // largura da bucket de broadphase (eixo z)
    mass: 1180,         // massa do carro do jogador (kg)
    massTraffic: 1500,  // massa do trânsito (kg)
    eCar: 0.18,         // restituição carro-carro
    eStatic: 0.07,      // restituição contra estáticos
    mu: 0.62,           // atrito carro-carro
    muStatic: 0.48,     // atrito contra estáticos
    slop: 0.006,        // folga anti-tremelique (m)
    maxSub: 0.30,       // metros por subpasso -> garante zero atravessia
    maxSteps: 14,
    iterations: 5,
    angScale: 0.085,    // quanto um toque fora do centro roda o carro
    maxSpin: 3.4,       // rad/s
    spinDamp: 2.8,
    minImpact: 1.2,     // m/s abaixo disto é raspão, não gera evento
    hx: 0.97,           // meia-largura do carro do jogador
    hz: 2.20,           // meia-longitude
    trafficHX: 0.95,
    trafficHZ: 2.20
  };

  /* ------------------------------------------------------------- matemática */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function axesOf(ry) {
    var c = Math.cos(ry), s = Math.sin(ry);
    return { ux: c, uz: s, vx: s, vz: -c };     // u = direita, v = frente
  }

  function makeBox(x, z, hx, hz, ry, type, dyn) {
    var a = axesOf(ry || 0);
    return {
      x: x, z: z, hx: hx, hz: hz, ry: ry || 0,
      ux: a.ux, uz: a.uz, vx: a.vx, vz: a.vz,
      ez: hx * Math.abs(a.uz) + hz * Math.abs(a.vz),
      type: type || 'prop', dyn: !!dyn,
      vx0: 0, vz0: 0, ref: null, key: null,
      _s: -1, _lastHit: -999
    };
  }

  /* SAT de dois OBB no plano. b é testado em (bx,bz) — permite extrapolar o
   * trânsito para o instante do subpasso. Normal aponta de a para b. */
  function sat(a, b, bx, bz) {
    var dx = bx - a.x, dz = bz - a.z;
    var best = Infinity, nx = 0, nz = 0, ax, az, ra, rb, d, ov, sgn;

    // eixos de a
    ax = a.ux; az = a.uz;
    ra = a.hx;
    rb = b.hx * Math.abs(b.ux * ax + b.uz * az) + b.hz * Math.abs(b.vx * ax + b.vz * az);
    d = dx * ax + dz * az; ov = ra + rb - Math.abs(d);
    if (ov <= 0) return null;
    sgn = d < 0 ? -1 : 1; best = ov; nx = ax * sgn; nz = az * sgn;

    ax = a.vx; az = a.vz;
    ra = a.hz;
    rb = b.hx * Math.abs(b.ux * ax + b.uz * az) + b.hz * Math.abs(b.vx * ax + b.vz * az);
    d = dx * ax + dz * az; ov = ra + rb - Math.abs(d);
    if (ov <= 0) return null;
    if (ov < best) { sgn = d < 0 ? -1 : 1; best = ov; nx = ax * sgn; nz = az * sgn; }

    // eixos de b
    ax = b.ux; az = b.uz;
    ra = a.hx * Math.abs(a.ux * ax + a.uz * az) + a.hz * Math.abs(a.vx * ax + a.vz * az);
    rb = b.hx;
    d = dx * ax + dz * az; ov = ra + rb - Math.abs(d);
    if (ov <= 0) return null;
    if (ov < best) { sgn = d < 0 ? -1 : 1; best = ov; nx = ax * sgn; nz = az * sgn; }

    ax = b.vx; az = b.vz;
    ra = a.hx * Math.abs(a.ux * ax + a.uz * az) + a.hz * Math.abs(a.vx * ax + a.vz * az);
    rb = b.hz;
    d = dx * ax + dz * az; ov = ra + rb - Math.abs(d);
    if (ov <= 0) return null;
    if (ov < best) { sgn = d < 0 ? -1 : 1; best = ov; nx = ax * sgn; nz = az * sgn; }

    return { depth: best, nx: nx, nz: nz };
  }

  /* ponto da caixa b mais próximo de (px,pz): dá o ponto de contacto real e,
   * portanto, o braço da alavanca que roda o carro */
  function closestOn(b, px, pz) {
    var dx = px - b.x, dz = pz - b.z;
    var lx = dx * b.ux + dz * b.uz;
    var lz = dx * b.vx + dz * b.vz;
    lx = clamp(lx, -b.hx, b.hx);
    lz = clamp(lz, -b.hz, b.hz);
    return {
      x: b.x + b.ux * lx + b.vx * lz,
      z: b.z + b.uz * lx + b.vz * lz,
      lx: lx, lz: lz
    };
  }

  /* --------------------------------------------------------------- sistema */
  function CollisionSystem() {
    this.statics = new Map();
    this.buckets = new Map();
    this.dirty = true;
    this.dyn = [];
    this.events = [];
    this._q = [];
    this._stamp = 0;
    this._frame = 0;
    this._wallHit = -999;
    this.legacyTraffic = true;
    this.input = null;
    this.level = null;
    this._car = makeBox(0, 0, CFG.hx, CFG.hz, 0, 'player', true);
    this.kerbX = 1e9;                 // limite de estrada (compatibilidade com o 06)
    this.onImpact = null;
    this.stats = {
      statics: 0, tests: 0, resolved: 0, impacts: 0, substeps: 0,
      maxPreDepth: 0, maxPreDepthEver: 0, frameMs: 0, lastKind: ''
    };
  }

  CollisionSystem.prototype.setStatic = function (key, x, z, hx, hz, ry, type) {
    var b = makeBox(x, z, hx, hz, ry, type, false);
    b.key = key;
    this.statics.set(key, b);
    this.dirty = true;
    this.stats.statics = this.statics.size;
    return b;
  };

  CollisionSystem.prototype.removeStatic = function (key) {
    if (this.statics.delete(key)) {
      this.dirty = true;
      this.stats.statics = this.statics.size;
    }
  };

  CollisionSystem.prototype.clearStatics = function () {
    this.statics.clear();
    this.buckets.clear();
    this.dirty = true;
    this.stats.statics = 0;
  };

  CollisionSystem.prototype._rebuild = function () {
    this.buckets.clear();
    var c = CFG.cellZ;
    this.statics.forEach(function (b) {
      var k0 = Math.floor((b.z - b.ez) / c), k1 = Math.floor((b.z + b.ez) / c);
      for (var k = k0; k <= k1; k++) {
        var arr = this.buckets.get(k);
        if (!arr) { arr = []; this.buckets.set(k, arr); }
        arr.push(b);
      }
    }, this);
    this.dirty = false;
  };

  CollisionSystem.prototype._query = function (x, z, r) {
    if (this.dirty) this._rebuild();
    var out = this._q;
    out.length = 0;
    var c = CFG.cellZ;
    var k0 = Math.floor((z - r) / c), k1 = Math.floor((z + r) / c);
    var st = ++this._stamp;
    for (var k = k0; k <= k1; k++) {
      var arr = this.buckets.get(k);
      if (!arr) continue;
      for (var i = 0; i < arr.length; i++) {
        var b = arr[i];
        if (b._s === st) continue;
        b._s = st;
        if (b.z + b.ez < z - r || b.z - b.ez > z + r) continue;
        out.push(b);
      }
    }
    return out;
  };

  CollisionSystem.prototype.setDyn = function (cars) {
    var d = this.dyn;
    d.length = 0;
    if (!cars) return;
    for (var i = 0; i < cars.length; i++) {
      var c = cars[i];
      var b = makeBox(c.x, c.z, CFG.trafficHX, CFG.trafficHZ, 0, 'traffic', true);
      b.vx0 = 0;
      b.vz0 = c.oncoming ? c.v : -c.v;
      b.ref = c;
      d.push(b);
    }
  };

  /* contacto mais profundo entre o carro e o mundo (estáticos + trânsito + limite) */
  CollisionSystem.prototype._deepest = function (car, st, reach, t) {
    var deepest = null, i, r, b;
    var cand = this._query(st.x, st.z, reach);
    for (i = 0; i < cand.length; i++) {
      b = cand[i];
      r = sat(car, b, b.x, b.z);
      if (!r) continue;
      this.stats.tests++;
      if (r.depth <= CFG.slop) continue;
      if (!deepest || r.depth > deepest.depth) {
        deepest = { b: b, depth: r.depth, nx: r.nx, nz: r.nz, bx: b.x, bz: b.z, wall: false };
      }
    }
    var dn = this.dyn;
    for (i = 0; i < dn.length; i++) {
      b = dn[i];
      var bx = b.x + b.vx0 * t, bz = b.z + b.vz0 * t;
      if (Math.abs(bz - st.z) > reach + b.ez) continue;
      r = sat(car, b, bx, bz);
      if (!r) continue;
      this.stats.tests++;
      if (r.depth <= CFG.slop) continue;
      if (!deepest || r.depth > deepest.depth) {
        deepest = { b: b, depth: r.depth, nx: r.nx, nz: r.nz, bx: bx, bz: bz, wall: false };
      }
    }
    // limite de estrada (o build 06 ainda tem a parede invisível em |x| > 11.8)
    if (this.kerbX < 1e8) {
      var over = Math.abs(st.x) - this.kerbX;
      if (over > CFG.slop && (!deepest || over > deepest.depth)) {
        deepest = {
          b: null, depth: over, nx: st.x < 0 ? -1 : 1, nz: 0,
          bx: st.x, bz: st.z, wall: true
        };
      }
    }
    return deepest;
  };

  /* resolve a pose de st num instante (impulsos incluídos); devolve a velocidade */
  CollisionSystem.prototype._solve = function (st, dt, emitEvents) {
    var hx = CFG.hx, hz = CFG.hz;
    var car = this._car;
    var m = CFG.mass;
    var I = m * (4 * hx * hx + 4 * hz * hz) / 12;
    var reach = Math.sqrt(hx * hx + hz * hz) + 1.6;

    var fx = Math.sin(st.heading), fz = -Math.cos(st.heading);
    var vx = fx * st.speed + st.slipX;
    var vz = fz * st.speed + st.slipZ;

    var travel = Math.sqrt(vx * vx + vz * vz) * dt;
    var steps = clamp(Math.ceil(travel / CFG.maxSub), 1, CFG.maxSteps);
    var h = dt / steps;
    var t = 0;
    this.stats.substeps = steps;

    for (var s = 0; s < steps; s++) {
      st.x += vx * h;
      st.z += vz * h;
      t += h;

      for (var it = 0; it < CFG.iterations; it++) {
        car.x = st.x; car.z = st.z; car.hx = hx; car.hz = hz;
        var a = axesOf(st.heading);
        car.ux = a.ux; car.uz = a.uz; car.vx = a.vx; car.vz = a.vz;

        var hit = this._deepest(car, st, reach, t);
        if (!hit) break;

        // profundidade antes de corrigir: é isto que mede "atravessou ou não"
        if (hit.depth > this.stats.maxPreDepth) this.stats.maxPreDepth = hit.depth;
        if (hit.depth > 0.3) {
          this.stats.big = {
            d: hit.depth, t: hit.wall ? 'kerb' : hit.b.type, x: st.x, z: st.z,
            nx: hit.nx, nz: hit.nz, kerbX: this.kerbX, it: it, steps: steps, s: s
          };
        }

        var nx = hit.nx, nz = hit.nz;
        var pen = hit.depth - CFG.slop;

        // 1) separação posicional exacta (sem bias => sem tremelique)
        st.x -= nx * pen;
        st.z -= nz * pen;

        // 2) impulso normal + atrito de Coulomb
        var bvx = hit.b && hit.b.dyn ? hit.b.vx0 : 0;
        var bvz = hit.b && hit.b.dyn ? hit.b.vz0 : 0;
        var rvx = vx - bvx, rvz = vz - bvz;
        var vn = rvx * nx + rvz * nz;         // > 0 => a aproximar-se

        if (vn > 0) {
          var e = (hit.b && hit.b.dyn) ? CFG.eCar : CFG.eStatic;
          var invA = 1 / m;
          var invB = (hit.b && hit.b.dyn) ? 1 / CFG.massTraffic : 0;
          var jn = (1 + e) * vn / (invA + invB);

          vx -= nx * jn * invA;
          vz -= nz * jn * invA;
          if (invB) { hit.b.vx0 += nx * jn * invB; hit.b.vz0 += nz * jn * invB; }

          var tx = -nz, tz = nx;
          var vt = rvx * tx + rvz * tz;
          var jt = -vt / (invA + invB);
          var maxJt = ((hit.b && hit.b.dyn) ? CFG.mu : CFG.muStatic) * jn;
          jt = clamp(jt, -maxJt, maxJt);
          vx += tx * jt * invA;
          vz += tz * jt * invA;
          if (invB) { hit.b.vx0 -= tx * jt * invB; hit.b.vz0 -= tz * jt * invB; }

          // 3) momento angular: pancada fora do centro roda o carro
          var cp = closestOn(car, hit.bx, hit.bz);
          var rx = cp.x - st.x, rz = cp.z - st.z;
          var Fx = -nx * jn, Fz = -nz * jn;
          var tau = rz * Fx - rx * Fz;
          st.spin = clamp((st.spin || 0) + (tau / I) * CFG.angScale, -CFG.maxSpin, CFG.maxSpin);

          this.stats.resolved++;

          // 4) o trânsito também sente a pancada (nunca teleporta)
          if (hit.b && hit.b.dyn && hit.b.ref) {
            var c = hit.b.ref;
            var push = Math.min(0.55, (jn / CFG.massTraffic) * 0.045);
            if (Math.abs(nz) > Math.abs(nx)) {
              c.z += nz * push;
              c.v = Math.max(0, c.v * 0.35);
            } else {
              c.x += nx * push;
            }
            hit.b.x = c.x; hit.b.z = c.z;
          }

          // 5) evento
          var lastHit = hit.b ? hit.b._lastHit : this._wallHit;
          if (vn > CFG.minImpact && this._frame - lastHit > 4) {
            if (hit.b) hit.b._lastHit = this._frame; else this._wallHit = this._frame;
            this.stats.impacts++;
            this.stats.lastKind = hit.wall ? 'wall' : (hit.b.dyn ? 'traffic' : hit.b.type);
            var ev = {
              kind: hit.wall ? 'wall' : (hit.b.dyn ? 'traffic' : 'wall'),
              type: hit.wall ? 'kerb' : hit.b.type,
              x: cp.x, z: cp.z,
              normalX: nx, normalZ: nz,
              impact: vn,
              impulse: jn,
              lx: cp.lx, lz: cp.lz,
              speed: Math.sqrt(vx * vx + vz * vz),
              otherX: hit.b && hit.b.dyn ? hit.b.ref.x : undefined,
              otherZ: hit.b && hit.b.dyn ? hit.b.ref.z : undefined,
              oncoming: hit.b && hit.b.dyn ? !!hit.b.ref.oncoming : undefined
            };
            if (emitEvents) {
              this.events.push(ev);
              if (this.onImpact) {
                try { this.onImpact(ev); } catch (err) { /* nunca parte o loop */ }
              }
            }
          }
        }
      }
    }

    // escape de esmagamento: se o carro ficou entalado entre dois sólidos
    // (por exemplo entre um carro estacionado e o rail), empurra-o para o
    // centro da estrada até deixar de haver sobreposição.
    for (var g = 0; g < 8; g++) {
      car.x = st.x; car.z = st.z; car.hx = hx; car.hz = hz;
      var ag = axesOf(st.heading);
      car.ux = ag.ux; car.uz = ag.uz; car.vx = ag.vx; car.vz = ag.vz;
      var stuck = this._deepest(car, st, reach, t);
      if (!stuck || stuck.depth <= CFG.slop * 2) break;
      st.x -= (st.x < 0 ? -1 : 1) * Math.min(0.35, stuck.depth);
      this.stats.escapes = (this.stats.escapes || 0) + 1;
    }

    return { x: vx, z: vz };
  };

  CollisionSystem.prototype._applyVel = function (st, v) {
    var fx = Math.sin(st.heading), fz = -Math.cos(st.heading);
    var sp = v.x * fx + v.z * fz;
    if (sp < -0.5) sp = -0.5;
    st.speed = sp;
    st.slipX = v.x - fx * sp;
    st.slipZ = v.z - fz * sp;
  };

  /* passo do jogador:
   *   a) aplica a rotação residual de um impacto
   *   b) corrige a pose actual (se algo já estiver a sobrepor-se)
   *   c) prevê o passo seguinte e responde em velocidade -> o carro encosta
   *      ao obstáculo em vez de entrar nele (sem atravessar, sem teleport) */
  CollisionSystem.prototype.step = function (st, dt) {
    this._frame++;
    this.events.length = 0;

    if (st.spin) {
      st.heading += st.spin * dt;
      st.spin *= Math.exp(-CFG.spinDamp * dt);
      if (Math.abs(st.spin) < 0.02) st.spin = 0;
    }

    // b) pose actual
    var v = this._solve(st, 0.0001, true);
    this._applyVel(st, v);

    // c) previsão do próximo frame, com o mesmo modelo do loop (acelerador,
    //    travão, arrasto e direcção). Assim o carro encosta ao obstáculo em vez
    //    de entrar nele: a render nunca mostra sobreposição.
    var sp = st.speed, hd = st.heading;
    var inp = this.input, lv = this.level || { maxSpeed: 60, grip: 1 };
    if (inp && lv) {
      var maxS = lv.maxSpeed || 60;
      if (inp.gas) sp += (15.5 + 9 * (1 - sp / maxS)) * dt;
      if (inp.brake) sp -= 30 * dt;
      if (inp.hand) sp -= 16 * dt;
      sp -= (1.4 + sp * 0.022) * dt;
      sp = clamp(sp, 0, maxS);
      var yaw = inp.steer * 2.05 * clamp(sp / 11, 0, 1) * (1 - 0.32 * sp / maxS) *
        (inp.hand ? 1.35 : 1) * (lv.grip || 1);
      hd += yaw * dt;
    }
    var probe = {
      x: st.x, z: st.z, heading: hd,
      speed: sp, slipX: st.slipX, slipZ: st.slipZ, spin: 0
    };
    var v2 = this._solve(probe, dt, true);
    this._applyVel(st, v2);

    // limite de estrada rígido: garante que o centro nunca passa do kerb,
    // mesmo depois de um empurrão lateral forte do trânsito
    if (this.kerbX < 1e8) {
      if (st.x > this.kerbX) st.x = this.kerbX;
      else if (st.x < -this.kerbX) st.x = -this.kerbX;
    }
    if (probe.spin) st.spin = clamp((st.spin || 0) + probe.spin, -CFG.maxSpin, CFG.maxSpin);

    // d) compatibilidade: o build 06 ainda teleporta o trânsito 14 m quando
    //    |dz| < 3.4 e |dx| < 1.85. Mantemos o carro fora dessa caixa para o
    //    teleport nunca disparar (quando o 06 for limpo, isto fica inerte).
    var cars = this.dyn;
    if (!this.legacyTraffic) return this.events;
    for (var i = 0; i < cars.length; i++) {
      var c = cars[i].ref;
      if (!c) continue;
      var dz = c.z - st.z, dx = c.x - st.x;
      if (Math.abs(dx) >= 1.88 || Math.abs(dz) >= 3.45) continue;
      var dir = dz >= 0 ? 1 : -1;
      c.z = st.z + dir * 3.5;
      if (Math.abs(dx) < 1.88) {
        var sx = dx >= 0 ? 1 : -1;
        c.x = st.x + sx * 1.9;
      }
      cars[i].z = c.z;
    }

    return this.events;
  };

  /* trânsito sólido: contra estáticos e entre si (nunca teleporta) */
  CollisionSystem.prototype.settleTraffic = function (cars, dt) {
    if (!cars || !cars.length) return;
    var i, k, b, r;

    for (i = 0; i < cars.length; i++) {
      var c = cars[i];
      if (c.yaw) c.yaw *= Math.exp(-2.2 * dt);
      var a = makeBox(c.x, c.z, CFG.trafficHX, CFG.trafficHZ, 0, 'traffic', true);
      var cand = this._query(a.x, a.z, 3.4);
      for (k = 0; k < cand.length; k++) {
        b = cand[k];
        r = sat(a, b, b.x, b.z);
        if (!r || r.depth <= CFG.slop) continue;
        if (Math.abs(r.nx) > 0.35) {
          var push = -(r.depth + CFG.slop) * (r.nx > 0 ? 1 : -1);
          push = clamp(push, -0.35, 0.35);
          a.x += push; c.x += push;
        } else {
          a.z += -(r.depth + CFG.slop) * (r.nz > 0 ? 1 : -1);
          c.z = a.z;
        }
        this.stats.resolved++;
      }
    }

    for (i = 0; i < cars.length; i++) {
      var c1 = cars[i];
      for (var j = i + 1; j < cars.length; j++) {
        var c2 = cars[j];
        if (Math.abs(c1.z - c2.z) > CFG.trafficHZ * 2) continue;
        if (Math.abs(c1.x - c2.x) > CFG.trafficHX * 2) continue;
        var ox = CFG.trafficHX * 2 - Math.abs(c1.x - c2.x);
        var oz = CFG.trafficHZ * 2 - Math.abs(c1.z - c2.z);
        if (ox <= 0 || oz <= 0) continue;
        if (oz < ox) {
          var dz = (c1.z < c2.z ? -1 : 1) * (oz - CFG.slop) * 0.5;
          c1.z += dz; c2.z -= dz;
          var v1 = c1.v || 0, v2 = c2.v || 0;
          c1.v = v1 * 0.62 + v2 * 0.30;
          c2.v = v2 * 0.72 + v1 * 0.26;
        } else {
          var dx = (c1.x < c2.x ? -1 : 1) * (ox - CFG.slop) * 0.5;
          c1.x += dx; c2.x -= dx;
        }
      }
    }
  };

  /* ================================================================ ligação */
  var sys = null;
  var UR = null;
  var syncedOnce = false;
  var syncT = 0;
  var legacyWall = true;
  var legacyTraffic = true;
  var roadHalf = 14;
  var meshes = null;

  function meshOf(name) {
    if (!UR || !UR.city || !UR.city.M) return null;
    var m = UR.city.M[name];
    if (!m || !m.instanceMatrix || !m.instanceMatrix.array) return null;
    return m;
  }

  function scaleOf(arr, o) {
    var sx = Math.sqrt(arr[o] * arr[o] + arr[o + 1] * arr[o + 1] + arr[o + 2] * arr[o + 2]);
    var sy = Math.sqrt(arr[o + 4] * arr[o + 4] + arr[o + 5] * arr[o + 5] + arr[o + 6] * arr[o + 6]);
    var sz = Math.sqrt(arr[o + 8] * arr[o + 8] + arr[o + 9] * arr[o + 9] + arr[o + 10] * arr[o + 10]);
    return { sx: sx, sy: sy, sz: sz };
  }

  /* lê os InstancedMesh da cidade e constrói/actualiza os OBB estáticos.
   * Nada disto precisa de mexer no 04: os dados já lá estão nas matrizes. */
  function syncStatics(force) {
    if (!UR || !UR.city || !UR.city.M) return;
    var changed = 0;
    var defs = [
      { name: 'building', type: 'building', hx: 0.5, hz: 0.5 },
      { name: 'pole', type: 'pole', hx: 0.13, hz: 0.13 },
      { name: 'parked', type: 'parked', hx: 0.90, hz: 2.10 },
      { name: 'rail', type: 'rail', hx: 0.225, hz: 20.0 }
    ];
    for (var d = 0; d < defs.length; d++) {
      var def = defs[d];
      var mesh = meshOf(def.name);
      if (!mesh) continue;
      var arr = mesh.instanceMatrix.array;
      var n = mesh.count;
      for (var i = 0; i < n; i++) {
        var o = i * 16;
        var x = arr[o + 12], z = arr[o + 14];
        var sc = scaleOf(arr, o);
        var hx = def.hx * sc.sx, hz = def.hz * sc.sz;
        if (hx < 0.02 || hz < 0.02) continue;
        if (def.name === 'pole') { hx = 0.15; hz = 0.15; }
        var key = def.name + ':' + i;
        var old = sys.statics.get(key);
        if (old && Math.abs(old.x - x) < 0.001 && Math.abs(old.z - z) < 0.001 &&
          Math.abs(old.hx - hx) < 0.001 && Math.abs(old.hz - hz) < 0.001) continue;
        sys.setStatic(key, x, z, hx, hz, 0, def.type);
        changed++;
        if (def.name === 'rail' && roadHalf === 14) roadHalf = Math.round(Math.abs(x) - 0.35);
      }
    }
    if (changed || force) {
      sys.kerbX = legacyWall ? (roadHalf - 2.26) : 1e9;
    }
    syncedOnce = true;
  }

  /* O build 06 ainda tem dois blocos antigos que colidem com este módulo:
   *   - a parede invisível em |x| > ROAD_HALF - 2.2
   *   - o teleport de 14 m do trânsito
   * Detectamos se ainda lá estão lendo o próprio script da página. Quando o
   * integrador os remover, o módulo passa a usar os rails e os prédios reais. */
  function detectLegacy() {
    try {
      var s = document.querySelector('script[type="module"]');
      var txt = s && s.textContent ? s.textContent : '';
      // Procurar SÓ no código anterior a este módulo: o nosso próprio texto
      // contém estes literais e dava sempre positivo.
      var cut = txt.indexOf('/*10_COLLISION_MODULE*/');
      if (cut < 0) cut = txt.indexOf('window.UnityRace = {');
      var head = cut > 0 ? txt.slice(0, cut) : txt;
      legacyWall = head.indexOf('const wall = ROAD_HALF - 2.2') >= 0;
      legacyTraffic = head.indexOf('c.z += c.oncoming ? 14 : -14') >= 0;
    } catch (e) { legacyWall = true; legacyTraffic = true; }
  }

  function tick(dt) {
    if (!sys) return;
    var st = UR.state;
    var q = UR.q || { tier: 2 };
    var t0 = (performance && performance.now) ? performance.now() : 0;

    syncT++;
    // sincronizar todos os frames: as matrizes dos InstancedMesh mudam quando um
    // tile recicla, e uma cache atrasada deixaria passar um obstáculo novo.
    syncStatics(false);

    if (!st.running) { sys.stats.frameMs = 0; return; }

    sys.setDyn(UR.city && UR.city.cars ? UR.city.cars : null);
    sys.input = UR.input || null;
    sys.level = UR.level || null;

    sys.stats.maxPreDepth = 0;

    var evs = sys.step(st, dt);

    // o trânsito só se resolve nos tiers com folga (é cosmético em tier 0)
    if (q.tier >= 1) sys.settleTraffic(UR.city.cars, dt);

    // efeitos que já existiam no jogo: tremor, flash e contador de batidas
    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i];
      st.hits = (st.hits || 0) + 1;
      st.hitFlash = 1;
      st.shake = Math.min(0.9, Math.max(st.shake || 0, 0.18 + ev.impact * 0.028));
      if (UR.emit) UR.emit('collision', ev);
    }

    if (sys.stats.maxPreDepth > sys.stats.maxPreDepthEver) {
      sys.stats.maxPreDepthEver = sys.stats.maxPreDepth;
    }
    if (t0) sys.stats.frameMs = (performance.now() - t0);
  }

  function boot() {
    sys = new CollisionSystem();
    detectLegacy();
    UR = window.UnityRace;

    sys.onImpact = null;
    sys.legacyTraffic = legacyTraffic;

    UR.on('frame', function (p) { tick(p && p.dt ? p.dt : 0.016); });
    UR.on('level', function () {
      sys.clearStatics();
      syncedOnce = false;
      roadHalf = 14;
      sys.stats.maxPreDepthEver = 0;
      syncStatics(true);
    });

    syncStatics(true);

    // superfície de debug para o integrador e para os testes
    UR.collision = {
      version: VERSION,
      stats: sys.stats,
      config: CFG,
      get system() { return sys; },
      resync: function () { syncStatics(true); },
      setKerb: function (x) { sys.kerbX = (x == null) ? 1e9 : x; },
      setLegacyWall: function (on) { legacyWall = !!on; sys.kerbX = legacyWall ? (roadHalf - 2.26) : 1e9; },
      setLegacyTraffic: function (on) { legacyTraffic = !!on; sys.legacyTraffic = !!on; },
      get legacyWall() { return legacyWall; },
      get legacyTraffic() { return legacyTraffic; },
      get roadHalf() { return roadHalf; },
      probe: function () {
        var st = UR.state;
        var car = makeBox(st.x, st.z, CFG.hx, CFG.hz, st.heading, 'player', true);
        var worst = 0;
        var cand = sys._query(st.x, st.z, 6);
        for (var i = 0; i < cand.length; i++) {
          var r = sat(car, cand[i], cand[i].x, cand[i].z);
          if (r && r.depth > worst) worst = r.depth;
        }
        return worst;
      }
    };
  }

  var tries = 0;
  (function wait() {
    if (window.UnityRace && window.UnityRace.state && window.UnityRace.city) { boot(); return; }
    if (++tries > 800) return;
    setTimeout(wait, 25);
  })();
})();
