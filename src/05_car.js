// ===== 05 · the car =======================================================
function createCar(glowTex) {
  const g = new THREE.Group();

  const paint = new THREE.MeshPhysicalMaterial({
    color: 0x0fb3a4, metalness: 0.68, roughness: 0.26, clearcoat: 1.0, clearcoatRoughness: 0.14,
    envMapIntensity: 1.15
  });
  const paintDark = new THREE.MeshStandardMaterial({
    color: 0x0c1a1d, metalness: 0.8, roughness: 0.35
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x0a1a26, metalness: 0.65, roughness: 0.06,
    transparent: true, opacity: 0.78, envMapIntensity: 1.6
  });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.95, metalness: 0.05 });
  const rim = new THREE.MeshStandardMaterial({ color: 0x4a5057, metalness: 0.3, roughness: 0.85 });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 4.0, roughness: 0.2
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0x2a0306, emissive: 0xff1e1e, emissiveIntensity: 3.0, roughness: 0.3
  });

  // ---- body: real side profile, extruded across the width
  function profile(pts, width, bevel) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: width, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
      bevelSegments: 2, curveSegments: 6
    });
    g.translate(0, 0, -width / 2);
    g.rotateY(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }

  const bodyPts = [
    [-2.34, 0.34], [1.92, 0.30], [2.34, 0.42], [2.34, 0.70], [2.06, 0.86],
    [1.52, 0.92], [0.86, 1.06], [0.44, 1.38], [-0.16, 1.42], [-1.02, 1.30],
    [-1.38, 1.04], [-2.06, 1.00], [-2.34, 0.84]
  ];
  const body = new THREE.Mesh(profile(bodyPts, 1.94, 0.05), paint);
  g.add(body);

  // glasshouse
  const glassPts = [
    [-1.02, 1.10], [-0.94, 1.30], [-0.14, 1.365], [0.42, 1.34], [0.82, 1.06]
  ];
  const glassMesh = new THREE.Mesh(profile(glassPts, 1.62, 0.03), glass);
  glassMesh.position.y = 0.006;
  g.add(glassMesh);

  // sills + skirts
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(1.99, 0.14, 2.9), paintDark);
  skirt.position.set(0, 0.35, -0.1); g.add(skirt);
  const splitter = new THREE.Mesh(new RoundedBoxGeometry(1.98, 0.08, 0.5, 2, 0.03), paintDark);
  splitter.position.set(0, 0.28, 2.14); g.add(splitter);
  const diffuser = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.12, 0.44, 2, 0.04), paintDark);
  diffuser.position.set(0, 0.31, -2.2); g.add(diffuser);
  const grille = new THREE.Mesh(new RoundedBoxGeometry(1.32, 0.2, 0.1, 2, 0.04), paintDark);
  grille.position.set(0, 0.56, 2.33); g.add(grille);

  // mirrors (detachable)
  const parts = [];
  for (const sx of [-1.0, 1.0]) {
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.05), paintDark);
    stalk.position.set(sx * 0.92, 1.06, 0.66); g.add(stalk);
    const cap = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.12, 0.2, 2, 0.04), paint);
    cap.position.set(sx * 1.06, 1.08, 0.6); g.add(cap);
    parts.push({ name: 'mirror', mesh: cap, home: cap.position.clone() });
  }

  // ---- spoiler lip
  const wing = new THREE.Mesh(new RoundedBoxGeometry(1.62, 0.06, 0.34, 2, 0.025), paintDark);
  wing.position.set(0, 1.06, -2.02); wing.rotation.x = -0.08; g.add(wing);
  for (const sx of [-0.62, 0.62]) {
    const sup = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.12), paintDark);
    sup.position.set(sx, 0.97, -2.0); g.add(sup);
  }

  // ---- lights
  for (const sx of [-0.62, 0.62]) {
    const h = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.1, 0.12, 2, 0.035), headMat);
    h.position.set(sx, 0.78, 2.3); h.rotation.y = sx > 0 ? -0.16 : 0.16; g.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.07), tailMat);
    t.position.set(sx, 0.87, -2.34); g.add(t);
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 10), paintDark);
    ex.rotation.x = Math.PI / 2; ex.position.set(sx * 0.5, 0.34, -2.38); g.add(ex);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.045, 0.05), tailMat);
  bar.position.set(0, 0.87, -2.35); g.add(bar);

  // ---- wheel arches (dark wells so the wheels sit inside the body)
  for (const sx of [-1.0, 1.0]) {
    for (const sz of [1.56, -1.58]) {
      const well = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.1, 14, 1, true), paintDark);
      well.rotation.z = Math.PI / 2;
      well.position.set(sx, 0.44, sz);
      well.material.side = THREE.DoubleSide;
      g.add(well);
    }
  }

  // ---- wheels
  const wheels = [];
  const tyreGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 22);
  const rimGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.36, 18);
  for (const [x, z] of [[-1.02, 1.56], [1.02, 1.56], [-1.02, -1.58], [1.02, -1.58]]) {
    const hub = new THREE.Group();
    hub.position.set(x, 0.44, z);
    const ty = new THREE.Mesh(tyreGeo, tyre); ty.rotation.z = Math.PI / 2; hub.add(ty);
    const rm = new THREE.Mesh(rimGeo, rim); rm.rotation.z = Math.PI / 2; hub.add(rm);
    g.add(hub); wheels.push(hub);
  }

  // ---- underglow
  const under = new THREE.Mesh(
    new THREE.PlaneGeometry(2.7, 4.9).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: glowTex, color: 0x22e6d0, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending
    })
  );
  under.position.y = 0.05; g.add(under);

  // ---- soft fill so the turquoise paint still reads at night
  const fillLight = new THREE.PointLight(0xbfe6ff, 0, 14, 1.6);
  fillLight.position.set(0, 3.2, -1.2);
  g.add(fillLight);

  // ---- one real spotlight so buildings react at night
  const spot = new THREE.SpotLight(0xfff0d6, 0, 70, 0.62, 0.7, 1.2);
  spot.position.set(0, 1.0, 2.0);
  spot.target.position.set(0, 0, 26);
  g.add(spot); g.add(spot.target);

  let spin = 0;
  function setLevel(lv) {
    const night = lv.windowGlow > 0.7 ? 1 : 0;
    under.material.opacity = night ? 0.55 : 0.07;
    fillLight.intensity = night ? 1.1 : 0.4;
    spot.intensity = night ? 90 : 10;
    headMat.emissiveIntensity = night ? 2.6 : 1.4;
    tailMat.emissiveIntensity = night ? 1.7 : 1.1;
  }

  function update(dt, speed) {
    spin += (speed / 0.46) * dt;
    for (const w of wheels) w.rotation.x = spin;
    // slight body roll on steering
    g.rotation.z = damp(g.rotation.z, -input.steer * clamp(speed / 60, 0, 1) * 0.06, 6, dt);
  }

  // references the damage module needs: body shell (vertex deformation) and
  // the bolt-on parts it may detach, each with its original transform.
  const shell = body;
  const damageApi = {
    shell,                       // Mesh with the car's outer shell geometry
    glass: glassMesh,
    bodyPts,                     // side profile used to build the shell
    parts: parts.concat([
      { name: 'splitter', mesh: splitter, home: splitter.position.clone() },
      { name: 'diffuser', mesh: diffuser, home: diffuser.position.clone() },
      { name: 'wing', mesh: wing, home: wing.position.clone() }
    ]),
    wheels,
    reset() {
      for (const p of damageApi.parts) {
        p.mesh.position.copy(p.home);
        p.mesh.visible = true;
      }
      g.position.set(0, 0, 0);
    }
  };

  return { group: g, setLevel, update, damage: damageApi };
}
