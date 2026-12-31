// ===== 04 · the city: instanced buildings, poles, signs, traffic, rain ====
const CONE_VERT = `
varying float vY;
void main(){
  vY = position.y + 0.5;              // 0 at base, 1 at apex
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const CONE_FRAG = `
uniform vec3 uColor;
uniform float uOpacity;
varying float vY;
void main(){
  float a = pow(clamp(vY, 0.0, 1.0), 2.2) * uOpacity;
  gl_FragColor = vec4(uColor, a);
}`;

function createCity(scene, glowTex, noiseTex, rainTex) {
  const facade = makeFacade();
  const signTex = makeSign();

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  // ---------- materials
  const buildingMat = new THREE.MeshStandardMaterial({
    map: facade.map, emissiveMap: facade.emissive, emissive: 0xffffff,
    emissiveIntensity: 0.3, roughness: 0.88, metalness: 0.06
  });
  const skylineMat = new THREE.MeshStandardMaterial({
    color: 0x2a3346, roughness: 1.0, metalness: 0.0
  });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c3440, roughness: 0.55, metalness: 0.65 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x11151c, emissive: 0xffe6b8, emissiveIntensity: 1.0, roughness: 0.4
  });
  const coneMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xffe0a8) }, uOpacity: { value: 0.1 } },
    vertexShader: CONE_VERT, fragmentShader: CONE_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, fog: false
  });
  const poolMat = new THREE.MeshBasicMaterial({
    map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.2
  });
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex, emissiveMap: signTex, emissive: 0xffffff, emissiveIntensity: 1.1,
    roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide
  });
  const carPaintMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.7 });
  const trafficPaintMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.35 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x8b95a3, roughness: 0.6, metalness: 0.45 });
  const walkMat = new THREE.MeshStandardMaterial({ color: 0x565d68, roughness: 0.92, metalness: 0.02 });
  const darkGlassMat = new THREE.MeshStandardMaterial({ color: 0x0c1620, roughness: 0.15, metalness: 0.55 });
  const glowPlaneMat = new THREE.MeshBasicMaterial({
    map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9
  });

  // ---------- geometries
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 1, 6);
  const armGeo = new THREE.BoxGeometry(1, 0.1, 0.1);
  const lampGeo = new THREE.BoxGeometry(1.15, 0.2, 0.55);
  const coneGeo = new THREE.ConeGeometry(3.2, 1, 12, 1, true);
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const signGeo = new THREE.PlaneGeometry(1, 1);
  const parkedGeo = new RoundedBoxGeometry(1.8, 0.95, 4.2, 2, 0.18);
  const railGeo = new THREE.BoxGeometry(0.45, 0.6, TILE);
  const trafficGeo = new RoundedBoxGeometry(1.9, 1.0, 4.4, 2, 0.22);

  const counts = { building: 4, skyline: 2, pole: 2, sign: 2, parked: 4, rail: 2, walk: 2 };
  const M = {
    building: new THREE.InstancedMesh(boxGeo, buildingMat, TILES * counts.building),
    skyline: new THREE.InstancedMesh(boxGeo, skylineMat, TILES * counts.skyline),
    pole: new THREE.InstancedMesh(poleGeo, poleMat, TILES * counts.pole),
    arm: new THREE.InstancedMesh(armGeo, poleMat, TILES * counts.pole),
    lamp: new THREE.InstancedMesh(lampGeo, lampMat, TILES * counts.pole),
    cone: new THREE.InstancedMesh(coneGeo, coneMat, TILES * counts.pole),
    pool: new THREE.InstancedMesh(poolGeo, poolMat, TILES * counts.pole),
    sign: new THREE.InstancedMesh(signGeo, signMat, TILES * counts.sign),
    parked: new THREE.InstancedMesh(parkedGeo, trafficPaintMat, TILES * counts.parked),
    rail: new THREE.InstancedMesh(railGeo, railMat, TILES * counts.rail),
    walk: new THREE.InstancedMesh(boxGeo, walkMat, TILES * counts.walk),
    parkedCabin: new THREE.InstancedMesh(new RoundedBoxGeometry(1.5, 0.5, 2.0, 2, 0.12), darkGlassMat, TILES * counts.parked),
    trafficCabin: new THREE.InstancedMesh(new RoundedBoxGeometry(1.5, 0.5, 2.1, 2, 0.12), darkGlassMat, 14)
  };
  for (const k in M) {
    M[k].frustumCulled = false;
    M[k].instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (k === 'building' || k === 'skyline' || k === 'parked') {
      M[k].instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(M[k].count * 3), 3);
    }
    scene.add(M[k]);
  }
  M.cone.renderOrder = 3; M.pool.renderOrder = 2; M.sign.renderOrder = 1;

  const tiles = [];
  let seed = 1;
  let level = LEVELS[0];

  function place(mesh, idx, x, y, z, sx, sy, sz, ry) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, ry || 0, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  }
  function tint(mesh, idx, col) {
    if (!mesh.instanceColor) return;
    mesh.instanceColor.setXYZ(idx, col.r, col.g, col.b);
    mesh.instanceColor.needsUpdate = true;
  }

  function layoutTile(ti) {
    const t = tiles[ti];
    const r = mulberry32((t.k * 2654435761 + seed * 7919) | 0);
    const z0 = t.z;

    // ---- buildings (2 per side, plus gaps so the skyline breathes)
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      for (let j = 0; j < 2; j++) {
        const idx = ti * counts.building + s * 2 + j;
        const hMin = level.hMin || 12, hMax = level.hMax || 42, gapBase = level.gap || 11;
        const w = 10 + r() * 12, d = 9 + r() * 15;
        const h = hMin + r() * (hMax - hMin);
        const gap = r() < 0.18 ? gapBase * 2.1 : gapBase;
        const x = side * (ROAD_HALF + gap + w * 0.5 + r() * 12);
        const z = z0 + j * TILE * 0.5 + r() * 8;
        place(M.building, idx, x, h / 2 - 0.5, z, w, h, d, 0);
        tmpColor.setHSL(0.57 + r() * 0.07, 0.06 + r() * 0.14, 0.42 + r() * 0.3);
        tint(M.building, idx, tmpColor);
      }
    }
    // ---- far skyline
    for (let s = 0; s < 2; s++) {
      const idx = ti * counts.skyline + s;
      const side = s === 0 ? -1 : 1;
      const w = 22 + r() * 34, h = 40 + r() * 95, d = 22 + r() * 30;
      place(M.skyline, idx, side * (85 + r() * 130), h / 2, z0 + r() * TILE, w, h, d, 0);
      tmpColor.setHSL(0.58, 0.1, 0.18 + r() * 0.12);
      tint(M.skyline, idx, tmpColor);
    }
    // ---- street lights (one per side) + volumetric cone + light pool
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      const idx = ti * counts.pole + s;
      const z = z0 + 14 + r() * 10;
      const px = side * (ROAD_HALF + 1.1);
      place(M.pole, idx, px, 4.2, z, 1, 8.4, 1, 0);
      place(M.arm, idx, px - side * 1.35, 8.15, z, 2.7, 1, 1, 0);
      place(M.lamp, idx, px - side * 2.6, 8.0, z, 1, 1, 1, 0);
      place(M.cone, idx, px - side * 2.6, 3.9, z, 1, 8.0, 1, 0);
      place(M.pool, idx, px - side * 3.4, 0.035, z, 11, 1, 16, 0);
    }
    // ---- billboards
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      const idx = ti * counts.sign + s;
      const z = z0 + 8 + r() * 24;
      const x = side * (ROAD_HALF + 4.2);
      place(M.sign, idx, x, 5.4 + r() * 2.2, z, 5.6, 1.7, 1, side > 0 ? -Math.PI / 2 : Math.PI / 2);
    }
    // ---- parked cars on the kerb
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      for (let j = 0; j < 2; j++) {
        const idx = ti * counts.parked + s * 2 + j;
        const pz = z0 + 6 + j * 17 + r() * 5;
        place(M.parked, idx, side * (ROAD_HALF - 1.9), 0.5, pz, 1, 1, 1, 0);
        place(M.parkedCabin, idx, side * (ROAD_HALF - 1.9), 0.95, pz - 0.15, 1, 1, 1, 0);
        tmpColor.setHSL(r(), 0.35 + r() * 0.35, 0.32 + r() * 0.3);
        tint(M.parked, idx, tmpColor);
      }
    }
    // ---- sidewalks
    for (let s = 0; s < 2; s++) {
      const idx = ti * counts.walk + s;
      place(M.walk, idx, (s === 0 ? -1 : 1) * (ROAD_HALF + 4.2), 0.16, z0 + TILE / 2, 8.4, 0.32, TILE + 0.2, 0);
    }
    // ---- kerb rails
    for (let s = 0; s < 2; s++) {
      const idx = ti * counts.rail + s;
      place(M.rail, idx, (s === 0 ? -1 : 1) * (ROAD_HALF + 0.35), 0.32, z0 + TILE / 2, 1, 1, 1, 0);
    }

    for (const k in M) M[k].instanceMatrix.needsUpdate = true;
  }

  function buildWorld(startZ) {
    tiles.length = 0;
    for (let i = 0; i < TILES; i++) {
      tiles.push({ z: startZ - i * TILE, k: Math.round((startZ - i * TILE) / TILE) });
    }
    for (let i = 0; i < TILES; i++) layoutTile(i);
  }

  function recycle(carZ) {
    let changed = false;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (t.z > carZ + TILE * 1.6) {
        t.z -= WORLD_LEN;
        t.k -= TILES;
        layoutTile(i);
        changed = true;
      }
    }
    return changed;
  }

  // ---------- traffic (instanced, moving)
  const TRAFFIC = 14;
  const traffic = new THREE.InstancedMesh(trafficGeo, trafficPaintMat, TRAFFIC);
  traffic.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(TRAFFIC * 3), 3);
  traffic.frustumCulled = false;
  traffic.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(traffic);

  const lights = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glowPlaneMat, TRAFFIC * 2);
  lights.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(TRAFFIC * 2 * 3), 3);
  lights.frustumCulled = false;
  lights.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(lights);

  const cars = [];
  function resetTraffic(carZ) {
    cars.length = 0;
    for (let i = 0; i < TRAFFIC; i++) {
      const oncoming = Math.random() < 0.55;
      cars.push({
        x: oncoming ? -(2.5 + Math.random() * 9) : (2.5 + Math.random() * 9),
        z: carZ - 30 - Math.random() * 240,
        v: oncoming ? 16 + Math.random() * 16 : 9 + Math.random() * 10,
        oncoming,
        hue: Math.random()
      });
      const dirt = Math.random();
      tmpColor.setHSL(cars[i].hue, 0.2 + Math.random() * 0.34, 0.13 + Math.random() * 0.26);
      // some cars are dusty / worn; rain washes them, dry levels keep the grime
      tmpColor.lerp(new THREE.Color(0x6b6252), dirt * (0.5 - 0.32 * (level.wet || 0)));
      tint(traffic, i, tmpColor);
      const lc = oncoming ? new THREE.Color(0xfff4d8) : new THREE.Color(0xff3a2a);
      lights.instanceColor.setXYZ(i * 2, lc.r, lc.g, lc.b);
      lights.instanceColor.setXYZ(i * 2 + 1, lc.r, lc.g, lc.b);
    }
    lights.instanceColor.needsUpdate = true;
  }

  function updateTraffic(dt, carZ) {
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.z += (c.oncoming ? c.v : -c.v) * dt;
      if (c.oncoming && c.z > carZ + 60) { c.z -= 300; c.x = -(2.5 + Math.random() * 9); }
      if (!c.oncoming && c.z < carZ - 300) { c.z += 300; c.x = 2.5 + Math.random() * 9; }
      place(traffic, i, c.x, 0.62, c.z, 1, 1, 1, 0);
      place(M.trafficCabin, i, c.x, 1.0, c.z - 0.1, 1, 1, 1, 0);
      // two glow quads at the facing end
      const fz = c.z + (c.oncoming ? 2.3 : -2.3);
      for (let k = 0; k < 2; k++) {
        const off = (k === 0 ? -0.62 : 0.62);
        dummy.position.set(c.x + off, 0.72, fz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(c.oncoming ? 1.05 : 0.8, c.oncoming ? 1.05 : 0.6, 1);
        dummy.updateMatrix();
        lights.setMatrixAt(i * 2 + k, dummy.matrix);
      }
    }
    traffic.instanceMatrix.needsUpdate = true;
    M.trafficCabin.instanceMatrix.needsUpdate = true;
    lights.instanceMatrix.needsUpdate = true;
  }

  // ---------- rain
  const RAIN_MAX = 3400;
  const rainPos = new Float32Array(RAIN_MAX * 3);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.PointsMaterial({
    map: rainTex, size: 11, transparent: true, opacity: 0.38, depthWrite: false,
    color: 0xc8dcf2, sizeAttenuation: false, blending: THREE.AdditiveBlending
  });
  const rain = new THREE.Points(rainGeo, rainMat);
  rain.frustumCulled = false;
  scene.add(rain);
  let rainCount = 0;

  function setRain(n, carZ) {
    rainCount = n;
    for (let i = 0; i < RAIN_MAX; i++) {
      rainPos[i * 3] = (Math.random() - 0.5) * 90;
      rainPos[i * 3 + 1] = Math.random() * 34;
      rainPos[i * 3 + 2] = carZ + (Math.random() - 0.5) * 120;
    }
    rainGeo.setDrawRange(0, n);
    rainGeo.attributes.position.needsUpdate = true;
    rain.visible = n > 0;
  }

  function updateRain(dt, carZ) {
    if (!rainCount) return;
    const n = rainCount;
    for (let i = 0; i < n; i++) {
      rainPos[i * 3 + 1] -= 34 * dt;
      rainPos[i * 3] += 1.5 * dt;
      if (rainPos[i * 3 + 1] < 0) {
        rainPos[i * 3] = (Math.random() - 0.5) * 90;
        rainPos[i * 3 + 1] = 32 + Math.random() * 6;
        rainPos[i * 3 + 2] = carZ + (Math.random() - 0.5) * 120;
      }
    }
    rainGeo.attributes.position.needsUpdate = true;
  }

  // ---------- level application
  function applyLevel(lv, s) {
    level = lv;
    seed = s;
    buildingMat.emissiveIntensity = lv.windowGlow * 0.62;
    skylineMat.color.setHex(lv.buildingTint).multiplyScalar(0.35);
    lampMat.emissiveIntensity = lv.lampGlow;
    coneMat.uniforms.uOpacity.value = lv.cone;
    coneMat.uniforms.uColor.value.setHex(lv.tint[0] > 1.02 ? 0xffd8a0 : 0xffe4bc);
    poolMat.opacity = lv.pool;
    signMat.emissiveIntensity = (0.35 + lv.windowGlow * 0.9) * (lv.signGlow || 1);
    if (lv.walkTint) walkMat.color.setHex(lv.walkTint);
    // weather on the metal: rain makes every car glossy, dry levels leave them matte
    trafficPaintMat.roughness = 0.68 - lv.wet * 0.34;
    trafficPaintMat.metalness = 0.24 + lv.wet * 0.3;
    if (lv.roadTint) railMat.color.setHex(lv.roadTint).multiplyScalar(1.5);
    glowPlaneMat.opacity = 0.28 + lv.lampGlow * 0.32;
    M.cone.visible = lv.cone > 0.001;
    M.pool.visible = lv.pool > 0.001;
  }

  return {
    M, tiles, traffic, rain, rainMat, cars,
    buildWorld, layoutTile, recycle, applyLevel, resetTraffic, updateTraffic,
    setRain, updateRain,
    lightsVisible(on) { lights.visible = !!on; },
    get level() { return level; }
  };
}
