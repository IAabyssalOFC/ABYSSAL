import * as THREE from 'three';
import {
  mulberry32, noise2, noise3, fbm3, clamp, lerp, smoothstep,
  paintGeometry, setGlowAttr, mergeParts, applyOceanShader, ChunkedInstances,
  composeMatrix, limbBetween, ensureSunAttr,
} from './core.js';
import {
  getFloorHeight, queryCave, caveCurves, SKYLIGHTS, trenchCenterX,
  addBoxCollider, addCylCollider, addWallAABB, GATE_POS, isClearOfExclusions, insideOtherCaveTunnel,
} from './layout.js';

const V3 = THREE.Vector3;

// ---------------------------------------------------------------------------
// Shared procedural rock archetypes
// ---------------------------------------------------------------------------
function makeRockGeometry(detail, roughness, seedOffset) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = fbm3(x * 1.6 + seedOffset, y * 1.6, z * 1.6 - seedOffset, 3);
    const facet = noise3(x * 3.1 + seedOffset, y * 3.1, z * 3.1) * 0.12;
    const s = 1 + n * roughness + facet;
    pos.setXYZ(i, x * s, y * s * 0.86, z * s);
  }
  g.computeVertexNormals();
  paintGeometry(g, (x, y, z, c) => {
    const ao = 0.62 + 0.38 * clamp(y * 0.8 + 0.5, 0, 1);
    const speck = 0.92 + 0.12 * noise3(x * 8, y * 8, z * 8);
    c.setRGB(ao * speck, ao * speck, ao * speck);
  });
  return ensureSunAttr(g);
}

function tintRock(geo, hex) {
  const c = new THREE.Color(hex);
  const attr = geo.attributes.color;
  for (let i = 0; i < attr.count; i++) {
    attr.setXYZ(i, attr.getX(i) * c.r, attr.getY(i) * c.g, attr.getZ(i) * c.b);
  }
  return geo;
}

function rockColor(rng, baseHex, spread = 0.15) {
  const c = new THREE.Color(baseHex);
  const k = 1 + (rng() - 0.5) * 2 * spread;
  c.multiplyScalar(k);
  return c;
}

// ---------------------------------------------------------------------------
// Cave vaults: vaulted arch shells over carved terrain corridors + skylights
// ---------------------------------------------------------------------------
function createCaveShells(scene) {
  const parts = [];
  const UP = new V3(0, 1, 0);

  caveCurves.forEach((cc, ci) => {
    const { curve, length } = cc;
    const rSegs = Math.ceil(length / 1.35);
    const tSegs = 40;
    const positions = [];
    const colors = [];
    const suns = [];
    const indices = [];

    const thetaMin = -0.36, thetaMax = Math.PI + 0.36;

    for (let i = 0; i <= rSegs; i++) {
      const u = i / rSegs;
      const p = curve.getPointAt(u);
      const tan = curve.getTangentAt(u);
      const side = new V3(-tan.z, 0, tan.x).normalize();
      const segF = u * (cc.radii.length - 1);
      const si = Math.min(cc.radii.length - 2, Math.floor(segF));
      const sf = segF - si;
      const rBase = lerp(cc.radii[si], cc.radii[si + 1], sf);
      const endDist = Math.min(u * length, (1 - u) * length);
      const mouthTaper = lerp(0.94, 1.0, smoothstep(4, 26, endDist));
      const r = rBase * mouthTaper;
      const ry = r * 1.02;

      for (let j = 0; j <= tSegs; j++) {
        const th = lerp(thetaMin, thetaMax, j / tSegs);
        let lx = Math.cos(th) * r * 1.1;
        let ly = Math.sin(th) * ry;
        let bx = p.x + side.x * lx;
        let by = p.y + ly;
        let bz = p.z + side.z * lx;

        const disp = fbm3(bx * 0.13, by * 0.16, bz * 0.13, 3) * 2.5 + noise3(bx * 0.42, by * 0.42, bz * 0.42) * 0.6;
        lx += Math.cos(th) * disp;
        ly += Math.sin(th) * disp * 0.85;

        bx = p.x + side.x * lx;
        by = p.y + ly;
        bz = p.z + side.z * lx;

        positions.push(bx, by, bz);

        // Wet limestone / basalt coloring with mineral blue-green veins and AO
        const mineral = smoothstep(0.2, 0.65, noise2(bx * 0.08 + bz * 0.05, by * 0.12));
        const shade = clamp(0.42 + 0.35 * (ly / ry) + disp * 0.12, 0.2, 1);
        const cr = lerp(0.36, 0.24, mineral) * shade * 0.85;
        const cg = lerp(0.41, 0.36, mineral) * shade * 0.85;
        const cb = lerp(0.42, 0.41, mineral) * shade * 0.85;
        colors.push(cr, cg, cb);

        // Sun exposure: dark inside, brighter near portals & around skylights
        let sun = lerp(0.85, 0.06, smoothstep(2, 24, endDist));
        for (const sk of SKYLIGHTS) {
          if (sk.curveIndex !== ci) continue;
          const ds = Math.hypot(bx - sk.x, bz - sk.z);
          sun = Math.max(sun, (1 - smoothstep(sk.radius * 0.5, sk.radius * 2.4, ds)) * 1.15);
        }
        suns.push(sun);
      }
    }

    for (let i = 0; i < rSegs; i++) {
      for (let j = 0; j < tSegs; j++) {
        const uMid = (i + 0.5) / rSegs;
        const thMid = lerp(thetaMin, thetaMax, (j + 0.5) / tSegs);
        let inHole = false;
        for (const sk of SKYLIGHTS) {
          if (sk.curveIndex !== ci) continue;
          const along = (uMid - sk.u) * length;
          const arc = (thMid - Math.PI * 0.5) * (sk.rGuess * 1.02);
          const dHole = Math.hypot(along, arc);
          const jag = 0.94 + 0.12 * noise2(i * 1.3 + ci * 11, j * 1.7);
          if (dHole < sk.radius * jag) { inHole = true; break; }
        }
        if (inHole) continue;
        const a = i * (tSegs + 1) + j;
        const b = a + 1, c = a + tSegs + 1, d = c + 1;
        // Cull any vault quad intruding into the other tunnel's airspace at branch junctions
        const cx = (positions[a * 3] + positions[b * 3] + positions[c * 3]) / 3;
        const cy = (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1]) / 3;
        const cz = (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2]) / 3;
        if (insideOtherCaveTunnel(ci, cx, cy, cz)) continue;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const flat = geo.toNonIndexed();
    geo.dispose();
    parts.push(flat);
    void UP; void suns;
  });

  // Merge shells keeping position, normal, color, aSun
  const merged = mergeParts(parts);
  // mergeParts drops aSun, so rebuild aSun on merged non-indexed positions directly
  const mp = merged.attributes.position;
  const sunArr = new Float32Array(mp.count);
  for (let k = 0; k < mp.count; k++) {
    const vx = mp.getX(k), vz = mp.getZ(k);
    let sun = 0.07;
    // Portal proximity
    for (const cc of caveCurves) {
      const p0 = cc.curve.getPointAt(0), p1 = cc.curve.getPointAt(1);
      const endD = Math.min(Math.hypot(vx - p0.x, vz - p0.z), Math.hypot(vx - p1.x, vz - p1.z));
      sun = Math.max(sun, lerp(0.9, 0.07, smoothstep(3, 24, endD)));
    }
    for (const sk of SKYLIGHTS) {
      const ds = Math.hypot(vx - sk.x, vz - sk.z);
      sun = Math.max(sun, (1 - smoothstep(sk.radius * 0.45, sk.radius * 2.5, ds)) * 1.15);
    }
    sunArr[k] = sun;
  }
  merged.setAttribute('aSun', new THREE.BufferAttribute(sunArr, 1));

  const mat = applyOceanShader(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.94, metalness: 0.02, side: THREE.DoubleSide,
  }), { caustics: 0.2, useSunAttr: true });

  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);

  // Opaque shimmering water-light pool discs sealing each skylight throat (hides overburden rock above)
  const skylightUniforms = { uPhase: { value: 0 } };
  const skylightDiscMat = new THREE.ShaderMaterial({
    uniforms: skylightUniforms,
    side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      uniform float uPhase; varying vec2 vUv; varying vec3 vW;
      void main(){
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float wave = 0.5 + 0.5 * sin(p.x * 9.0 + uPhase * 3.0 + sin(p.y * 7.0 - uPhase * 2.0)) * cos(p.y * 8.0 - uPhase * 2.0);
        vec3 rim = vec3(0.10, 0.55, 0.68);
        vec3 core = vec3(0.85, 1.35, 1.45);
        vec3 col = mix(core, rim, smoothstep(0.0, 1.05, r)) * (0.86 + 0.28 * wave);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  for (const sk of SKYLIGHTS) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(sk.radius * 1.45, 40), skylightDiscMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(sk.x, sk.yApex - 0.15, sk.z);
    scene.add(disc);
  }
  createCaveShells.skylightUniforms = skylightUniforms;
  return mesh;
}

// Stalactites, stalagmites, cavern columns and mouth boulders
function createCaveDetails(scene) {
  const rng = mulberry32(88412);
  const coneBase = new THREE.ConeGeometry(1, 1, 7, 5);
  coneBase.translate(0, 0.5, 0);
  const coneGeo = coneBase.toNonIndexed();
  coneBase.dispose();
  {
    const cp = coneGeo.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i);
      const n = 1 + noise3(x * 2.4, y * 3.1, z * 2.4) * 0.34;
      const bend = Math.sin(y * 2.6) * 0.08;
      cp.setXYZ(i, x * n + bend, y, z * n);
    }
    coneGeo.computeVertexNormals();
    paintGeometry(coneGeo, (x, y, z, c) => {
      const v = 0.34 + 0.5 * clamp(y, 0, 1) + 0.1 * noise2(x * 3, z * 3);
      c.setRGB(v * 0.95, v, v * 0.97);
    });
  }
  ensureSunAttr(coneGeo);
  const stalMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), { caustics: 0.4, useSunAttr: true });

  const mats = [], cols = [];
  caveCurves.forEach((cc, ci) => {
    const { curve, length } = cc;
    const steps = Math.floor(length / 2.6);
    for (let i = 0; i < steps; i++) {
      const u = (i + 0.5) / steps;
      const p = curve.getPointAt(u);
      const tan = curve.getTangentAt(u);
      const side = new V3(-tan.z, 0, tan.x).normalize();
      const q = queryCave(p.x, p.z);
      const r = q ? q.r : 13;
      for (let k = 0; k < 3; k++) {
        const lateral = (rng() - 0.5) * r * 1.35;
        const bx = p.x + side.x * lateral, bz = p.z + side.z * lateral;
        // Skip stalactites directly inside skylight shafts
        let nearSky = false;
        for (const sk of SKYLIGHTS) {
          if (Math.hypot(bx - sk.x, bz - sk.z) < sk.radius * 1.15) nearSky = true;
        }
        const ceilY = p.y + r * Math.sqrt(Math.max(0.05, 1 - Math.pow(lateral / (r * 1.1), 2))) - 0.8;
        const h = 1.8 + rng() * 4.8;
        if (!nearSky && Math.abs(lateral) > r * 0.24 && isClearOfExclusions(bx, bz)) {
          const s = 0.5 + rng() * 1.1;
          // Stalactite pointing down: scale y negative via rotation X=PI
          mats.push(composeMatrix(bx, ceilY, bz, Math.PI, rng() * 6.28, 0, s, h, s));
          cols.push(new THREE.Color(0x596864).multiplyScalar(0.8 + rng() * 0.4));
        }
        // Stalagmite from floor
        const fy = getFloorHeight(bx, bz);
        const fyNearFloor = fy < p.y + 4 ? fy : p.y;
        if (Math.abs(lateral) > r * 0.48 && isClearOfExclusions(bx, bz)) {
          const sh = 1.4 + rng() * 3.8;
          const ss = 0.55 + rng() * 1.05;
          mats.push(composeMatrix(bx, fyNearFloor - 0.2, bz, 0, rng() * 6.28, (rng() - 0.5) * 0.12, ss, sh, ss));
          cols.push(new THREE.Color(0x566560).multiplyScalar(0.8 + rng() * 0.4));
        }
      }
    }
  });

  const im = new THREE.InstancedMesh(coneGeo, stalMat, mats.length);
  mats.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, cols[i]); });
  im.instanceMatrix.needsUpdate = true;
  im.instanceColor.needsUpdate = true;
  im.computeBoundingSphere();
  im.receiveShadow = true;
  scene.add(im);

  // Grand cavern natural rock pillars (floor to ceiling) with colliders
  const pillarParts = [];
  const grandP = caveCurves[0].curve.getPointAt(0.43);
  const pillarSpots = [[-9.5, -4], [8.5, 5.5], [-5, 11]];
  for (const [ox, oz] of pillarSpots) {
    const x = grandP.x + ox, z = grandP.z + oz;
    const fy = getFloorHeight(x, z);
    const topY = grandP.y + 19.5;
    const h = topY - fy;
    const g = new THREE.CylinderGeometry(2.1, 3.1, h, 9, 8);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const bulge = 1 + 0.35 * Math.pow(Math.abs(py) / (h * 0.5), 3) + noise3(px * 0.4, py * 0.25 + x, pz * 0.4) * 0.28;
      pos.setXYZ(i, px * bulge, py, pz * bulge);
    }
    g.translate(x, fy + h / 2 - 0.5, z);
    g.computeVertexNormals();
    paintGeometry(g, (px, py, pz, c) => {
      const v = 0.35 + 0.2 * noise2(px * 0.2, py * 0.3);
      c.setRGB(v * 0.95, v * 1.05, v);
    });
    pillarParts.push(g);
    addCylCollider(x, z, fy, topY, 2.8);
  }
  const pillarGeo = mergeParts(pillarParts);
  ensureSunAttr(pillarGeo);
  const pillars = new THREE.Mesh(pillarGeo, stalMat);
  pillars.castShadow = true; pillars.receiveShadow = true;
  scene.add(pillars);
}

// ---------------------------------------------------------------------------
// Strange rock formations: giant arch, hex basalt columns, hoodoos, cairns, spires
// ---------------------------------------------------------------------------
function createRockFormations(scene, rockMat, rockMatLow) {
  const rng = mulberry32(77201);

  // Scatter boulders & outcrops across reef, cliffs, trench walls (chunked instancing)
  const boulderGeo = makeRockGeometry(1, 0.52, 3.7);
  const heroRockGeo = makeRockGeometry(2, 0.45, 9.2);
  const bT = [], bC = [], hT = [], hC = [];
  for (let i = 0; i < 560; i++) {
    const a = rng() * Math.PI * 2, r = 12 + Math.sqrt(rng()) * 680;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    // Keep hangar approach & cave portals open
    if (Math.hypot(x - 158, z + 104) < 18 || Math.hypot(x + 158, z - 146) < 20 || Math.hypot(x + 278, z - 296) < 20 || Math.hypot(x + 104, z - 282) < 20) continue;
    if (!isClearOfExclusions(x, z)) continue;
    const y = getFloorHeight(x, z);
    const q = queryCave(x, z);
    if (q && q.dist < q.r * 1.05) continue;
    const s = 1.2 + rng() * 3.2;
    const tint = y < -65 ? 0x4f606b : y < -32 ? 0x717b78 : 0x8a9182;
    bT.push(composeMatrix(x, y - s * 0.32, z, rng() * 0.5, rng() * 6.28, rng() * 0.5, s * (0.9 + rng() * 0.5), s * (0.65 + rng() * 0.4), s));
    bC.push(rockColor(rng, tint, 0.16));
  }
  for (let i = 0; i < 120; i++) {
    const a = rng() * Math.PI * 2, r = 40 + rng() * 620;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const tcx = trenchCenterX(z);
    if (Math.abs(x - tcx) < 58) continue;
    const q = queryCave(x, z);
    if (q && q.dist < q.r * 1.5) continue;
    if (Math.hypot(x - 170, z + 104) < 42 || Math.hypot(x + 165, z + 125) < 68) continue;
    if (!isClearOfExclusions(x, z)) continue;
    const y = getFloorHeight(x, z);
    const s = 3.8 + rng() * 5.2;
    hT.push(composeMatrix(x, y - s * 0.35, z, rng() * 0.4, rng() * 6.28, rng() * 0.4, s * 1.2, s * (0.8 + rng() * 0.6), s));
    hC.push(rockColor(rng, y < -55 ? 0x4c5d68 : 0x747f78, 0.15));
  }
  new ChunkedInstances(scene, boulderGeo, rockMat, bT, bC, 180);
  new ChunkedInstances(scene, heroRockGeo, rockMatLow, hT, hC, 220, { castShadow: true });

  // The Grand Natural Arch spanning above the reef (visible from spawn)
  const archParts = [];
  {
    const ax = 34, az = -116;
    const span = 58, depthHalf = 5.5;
    const baseY = Math.min(getFloorHeight(ax - span / 2, az), getFloorHeight(ax + span / 2, az));
    const apexH = Math.max(19, -baseY - 7.5); // keeps apex safely below surface
    const segs = 32, ringSegs = 10;
    const positions = [], colors = [], indices = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const x = ax - span / 2 + u * span;
      const y = baseY - 3 + Math.sin(u * Math.PI) * apexH;
      const z = az + Math.sin(u * Math.PI * 2) * 2.2;
      const thick = lerp(6.2, 3.7, Math.sin(u * Math.PI));
      for (let j = 0; j <= ringSegs; j++) {
        const th = (j / ringSegs) * Math.PI * 2;
        let lx = 0, ly = Math.cos(th) * thick, lz = Math.sin(th) * depthHalf * (0.85 + 0.25 * Math.sin(u * Math.PI));
        const n = noise3(x * 0.12 + lx, ly * 0.15, lz * 0.15) * 1.3;
        ly += Math.cos(th) * n; lz += Math.sin(th) * n;
        positions.push(x + lx, y + ly, z + lz);
        const shade = 0.48 + 0.25 * (ly / thick);
        const moss = Math.cos(th) > 0.4 ? 0.15 : 0;
        colors.push(shade * (0.92 - moss * 0.4), shade * (0.98 + moss * 0.1), shade * (0.92 - moss * 0.6));
      }
    }
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < ringSegs; j++) {
        const a = i * (ringSegs + 1) + j, b = a + 1, c = a + ringSegs + 1, d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    archParts.push(g.toNonIndexed());
    g.dispose();
  }

  // Hexagonal basalt columns (Choir of Basalt + cliff clusters)
  const hexGeo = new THREE.CylinderGeometry(1, 1.03, 1, 6, 1, false);
  hexGeo.translate(0, 0.5, 0);
  paintGeometry(hexGeo, (x, y, z, c) => {
    const top = y > 0.98 ? 1.12 : 0.82 + 0.18 * y;
    c.setRGB(top * 0.9, top * 0.96, top);
  });
  ensureSunAttr(hexGeo);
  const hexT = [], hexC = [];
  const hexCenters = [
    [104, 124, 30], [126, 140, 22], [88, 148, 20], [118, 98, 18], [138, 116, 16],
    [trenchCenterX(-120) - 88, -120, 22], [trenchCenterX(180) - 92, 180, 20],
  ];
  hexCenters.forEach(([hx, hz, count]) => {
    for (let i = 0; i < count; i++) {
      const ring = Math.floor(Math.sqrt(i));
      const a = i * 2.39996;
      const d = ring * 2.05;
      const x = hx + Math.cos(a) * d, z = hz + Math.sin(a) * d;
      const y = getFloorHeight(x, z);
      const distC = Math.hypot(x - hx, z - hz);
      const h = clamp(25 - distC * 1.15 + noise2(x * 0.2, z * 0.2) * 5, 5, 30);
      const r = 1.55 + rng() * 0.35;
      hexT.push(composeMatrix(x, y - 2.5, z, 0, rng() * 0.5, 0, r, h + 2.5, r));
      hexC.push(rockColor(rng, 0x54656e, 0.14));
      if (h > 10) addCylCollider(x, z, y - 2, y - 2.5 + h, r);
    }
  });
  const hexIm = new THREE.InstancedMesh(hexGeo, rockMat, hexT.length);
  hexT.forEach((m, i) => { hexIm.setMatrixAt(i, m); hexIm.setColorAt(i, hexC[i]); });
  hexIm.instanceMatrix.needsUpdate = true; hexIm.instanceColor.needsUpdate = true;
  hexIm.castShadow = true; hexIm.receiveShadow = true;
  hexIm.computeBoundingSphere();
  scene.add(hexIm);

  // Craggy basalt outcrop stacks (weathered irregular blocks, not smooth umbrellas)
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + rng() * 0.35;
    const rr = 34 + rng() * 50;
    const x = 108 + Math.cos(a) * rr, z = 128 + Math.sin(a) * rr * 0.8;
    if (!isClearOfExclusions(x, z)) continue;
    const y = getFloorHeight(x, z);
    const h = 12 + rng() * 14;
    let cy = y - 1.2;
    for (let s = 0; s < 3; s++) {
      const bh = h * (0.38 - s * 0.05);
      const bw = 4.6 - s * 0.55 + rng() * 1.1;
      const blk = tintRock(makeRockGeometry(1, 0.44, k * 11 + s * 3.7), 0x788682);
      blk.scale(bw, bh * 0.72, bw * (0.8 + rng() * 0.35));
      blk.rotateY(rng() * 6.28);
      blk.translate(x + (rng() - 0.5) * 1.6, cy + bh * 0.5, z + (rng() - 0.5) * 1.6);
      archParts.push(blk);
      cy += bh * 0.86;
    }
    addCylCollider(x, z, y, cy, 4.2);
  }

  // Balancing stacked rock cairns (angular boulders, irregular)
  for (let k = 0; k < 6; k++) {
    const x = 80 + (rng() - 0.5) * 210, z = 110 + (rng() - 0.5) * 220;
    if (!isClearOfExclusions(x, z)) continue;
    const q = queryCave(x, z);
    if (q && q.dist < q.r * 1.5) continue;
    const y = getFloorHeight(x, z);
    let cy = y - 0.8;
    for (let s = 0; s < 3; s++) {
      const r = 4.8 - s * 1.1;
      const rock = tintRock(makeRockGeometry(1, 0.4, 50 + k * 5 + s), [0x7b8a86, 0x8c8d7d, 0x66787a][s]);
      rock.scale(r * 1.05, r * 0.85, r * 0.92);
      rock.rotateY(rng() * 6.28);
      rock.translate(x + (rng() - 0.5) * 1.4, cy + r * 0.72, z + (rng() - 0.5) * 1.4);
      archParts.push(rock);
      cy += r * 1.28;
    }
    addCylCollider(x, z, y, cy, 4.4);
  }

  // Jagged basalt cliff slabs lining the Kronos Trench walls for dramatic parallax
  for (let k = 0; k < 72; k++) {
    const zc = -290 + (k / 72) * 580 + (rng() - 0.5) * 9;
    const side = k % 2 === 0 ? -1 : 1;
    const x = trenchCenterX(zc) + side * (54 + rng() * 34);
    if (!isClearOfExclusions(x, zc)) continue;
    if (Math.hypot(x - GATE_POS.x, zc - GATE_POS.z) < 34) continue;
    if (Math.hypot(x - (trenchCenterX(-38) - 96), zc + 38) < 40) continue;
    const y = getFloorHeight(x, zc);
    const slab = tintRock(makeRockGeometry(1, 0.56, 200 + k * 1.7), 0x6d8290);
    slab.scale(7 + rng() * 6, 18 + rng() * 24, 9 + rng() * 9);
    slab.rotateZ(-side * (0.14 + rng() * 0.14));
    slab.rotateY(rng() * 0.7);
    slab.translate(x, y + 2, zc);
    archParts.push(slab);
  }

  // Twisted tall spires on reef rim & deep plain
  for (let k = 0; k < 20; k++) {
    const a = rng() * Math.PI * 2, rr = 170 + rng() * 320;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    if (Math.hypot(x - 176, z + 102) < 80 || Math.hypot(x + 165, z + 125) < 90) continue;
    const q = queryCave(x, z);
    if (q && q.dist < q.r * 2) continue;
    const y = getFloorHeight(x, z);
    const h = Math.min(38, -6 - y);
    if (h < 12) continue;
    const sp = new THREE.CylinderGeometry(0.8, 6.5, h, 9, 10);
    const pos = sp.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const t = (py + h / 2) / h;
      const twist = t * 2.8;
      const rx = px * Math.cos(twist) - pz * Math.sin(twist);
      const rz = px * Math.sin(twist) + pz * Math.cos(twist);
      const n = 1 + noise3(rx * 0.3, py * 0.2 + k, rz * 0.3) * 0.38;
      pos.setXYZ(i, rx * n, py, rz * n);
    }
    sp.translate(x, y + h / 2 - 2, z);
    sp.computeVertexNormals();
    paintGeometry(sp, (px, py, pz) => {
      const v = 0.42 + 0.18 * noise2(px * 0.1, py * 0.15);
      return new THREE.Color(v * 0.92, v, v * 1.04);
    });
    archParts.push(sp);
    addCylCollider(x, z, y, y + h, 4.5);
  }

  const allRockGeo = mergeParts(archParts);
  ensureSunAttr(allRockGeo);
  const staticRocks = new THREE.Mesh(allRockGeo, rockMat);
  staticRocks.castShadow = true;
  staticRocks.receiveShadow = true;
  scene.add(staticRocks);
}

// ---------------------------------------------------------------------------
// Sunken buildings: ruined colonnade halls, leaning clocktower, fallen columns
// ---------------------------------------------------------------------------
function createSunkenCity(scene) {
  const rng = mulberry32(40218);
  const stoneParts = [];
  const cityYaw = 0.22;
  const cx0 = -165, cz0 = -125;
  const cosC = Math.cos(cityYaw), sinC = Math.sin(cityYaw);

  function toWorld(lx, lz) {
    return [cx0 + lx * cosC + lz * sinC, cz0 - lx * sinC + lz * cosC];
  }

  function boxLocal(lx, ly, lz, sx, sy, sz, yawExtra, baseYaw, basePos, color, rx = 0, rz = 0) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    if (rx || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)));
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(yawExtra));
    g.translate(lx, ly, lz);
    if (baseYaw) g.applyMatrix4(new THREE.Matrix4().makeRotationY(baseYaw));
    if (basePos) g.translate(basePos[0], basePos[1], basePos[2]);
    paintGeometry(g, color);
    stoneParts.push(g);
  }

  // Weathered concrete/marble color helper with vertical grime gradient
  function ruinTint(baseHex) {
    const base = new THREE.Color(baseHex);
    const algae = new THREE.Color(0x5f7a56);
    return (x, y, z, c) => {
      const grime = clamp(0.62 + y * 0.016 + noise2(x * 0.35, z * 0.35) * 0.2, 0.42, 1.0);
      const moss = smoothstep(0.06, 0.34, noise2(x * 0.15 + 7, z * 0.15 - y * 0.07)) * 0.42;
      c.copy(base).multiplyScalar(grime).lerp(algae, moss);
    };
  }

  const palette = [0xbfb59e, 0xb5ad96, 0xcabfa6, 0xa9a48e, 0xc2b8a2];

  function buildRuin(wx, wz, yaw, W, D, H) {
    const groundY = getFloorHeight(wx, wz);
    const baseY = groundY - 0.6;
    const tint = ruinTint(palette[Math.floor(rng() * palette.length)]);
    const put = (lx, ly, lz, sx, sy, sz, yExtra = 0, rx = 0, rz = 0, colOverride = null) => {
      const g = new THREE.BoxGeometry(sx, sy, sz);
      if (rx || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)));
      if (yExtra) g.applyMatrix4(new THREE.Matrix4().makeRotationY(yExtra));
      g.translate(lx, ly, lz);
      g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
      g.translate(wx, baseY, wz);
      paintGeometry(g, colOverride || tint);
      stoneParts.push(g);
    };
    const obb = (lx, ly, lz, hx, hy, hz) => {
      // local to world with Three R_y(yaw): wx + lx cos + lz sin, wz - lx sin + lz cos
      const c = Math.cos(yaw), s = Math.sin(yaw);
      addBoxCollider(wx + lx * c + lz * s, baseY + ly, wz - lx * s + lz * c, hx, hy, hz, yaw);
    };

    // Foundation slab
    put(0, 0.25, 0, W + 1.4, 0.9, D + 1.4);

    // 4 walls with piers & window bays (openings big enough to swim through)
    const walls = [
      { len: W, axis: 'x', fixed: -D / 2 },
      { len: W, axis: 'x', fixed: D / 2 },
      { len: D, axis: 'z', fixed: -W / 2 },
      { len: D, axis: 'z', fixed: W / 2 },
    ];
    walls.forEach((w, wi) => {
      const bays = Math.max(3, Math.round(w.len / 5));
      const bayW = w.len / bays;
      for (let b = 0; b <= bays; b++) {
        const along = -w.len / 2 + b * bayW;
        const pierH = H * (0.78 + 0.28 * Math.sin((b + wi * 3) * 1.7 + wx)) * (rng() < 0.18 ? 0.45 : 1);
        const lx = w.axis === 'x' ? along : w.fixed;
        const lz = w.axis === 'x' ? w.fixed : along;
        const sx = w.axis === 'x' ? 1.5 : 1.1;
        const sz = w.axis === 'x' ? 1.1 : 1.5;
        put(lx, pierH / 2 + 0.5, lz, sx, pierH, sz);
        obb(lx, pierH / 2 + 0.5, lz, sx / 2, pierH / 2, sz / 2);

        // Sills & lintels between piers (leave open window bays!)
        if (b < bays) {
          const mid = along + bayW / 2;
          const mx = w.axis === 'x' ? mid : w.fixed;
          const mz = w.axis === 'x' ? w.fixed : mid;
          const spanLen = bayW - 1.4;
          const sx = w.axis === 'x' ? spanLen : 0.95;
          const sz = w.axis === 'x' ? 0.95 : spanLen;
          put(mx, 1.65, mz, sx, 2.2, sz); // window sill up to 2.75m
          obb(mx, 1.65, mz, sx / 2, 1.1, sz / 2);
          if (rng() < 0.72) {
            const lintelH = 2.2 + rng() * 2.4;
            put(mx, pierH - lintelH / 2 + 0.3, mz, sx, lintelH, sz, 0, 0, (rng() - 0.5) * 0.08);
          }
        }
      }
    });

    // Partial interior floor slab (half-collapsed mezzanine) & broken roof slab
    if (rng() < 0.78) {
      put(-W * 0.2, H * 0.52, 0, W * 0.52, 0.7, D - 2, 0, 0, 0.03);
    }
    if (rng() < 0.42) {
      const tilt = (rng() - 0.5) * 0.35;
      put(W * 0.15, H * 0.86, -D * 0.12, W * 0.6, 0.8, D * 0.58, 0, tilt, 0.12);
    }
    // Interior rubble chunks
    for (let r = 0; r < 6; r++) {
      put((rng() - 0.5) * (W - 4), 1.2, (rng() - 0.5) * (D - 4), 2 + rng() * 3, 1.5 + rng() * 2, 2 + rng() * 2.5, rng() * 3, (rng() - 0.5) * 0.6, (rng() - 0.5) * 0.6);
    }
  }

  // City blocks along grid streets (avenues kept clear)
  const blocksX = [-52, -30, -8, 14, 36, 58];
  const blocksZ = [-46, -24, 0, 24, 46];
  blocksX.forEach((lx) => {
    blocksZ.forEach((lz) => {
      if (Math.abs(lx - 8) < 11) return; // main processional avenue stays open
      if (rng() < 0.16) return;          // some blocks already reduced to rubble
      const [wx, wz] = toWorld(lx + (rng() - 0.5) * 2, lz + (rng() - 0.5) * 2);
      const W = 14 + rng() * 5, D = 14 + rng() * 5, H = 15 + rng() * 16;
      buildRuin(wx, wz, cityYaw + (rng() < 0.2 ? 0.14 : 0), W, D, H);
    });
  });

  // Leaning Clocktower landmark (near avenue, slightly NE of center)
  {
    const [tx, tz] = toWorld(12, -12);
    const ty = getFloorHeight(tx, tz) - 0.8;
    const towerParts = [];
    const H = 44;
    const shaft = new THREE.BoxGeometry(9.5, H, 9.5);
    shaft.translate(0, H / 2, 0);
    paintGeometry(shaft, ruinTint(0xc9c4b0));
    towerParts.push(shaft);
    // Corner pilasters
    for (const sx of [-4.6, 4.6]) {
      for (const sz of [-4.6, 4.6]) {
        const p = new THREE.BoxGeometry(1.6, H + 1, 1.6);
        p.translate(sx, H / 2, sz);
        paintGeometry(p, ruinTint(0xd2cdbd));
        towerParts.push(p);
      }
    }
    // Clock faces on 4 sides
    for (let side = 0; side < 4; side++) {
      const a = (side * Math.PI) / 2;
      const face = new THREE.CylinderGeometry(3.1, 3.1, 0.4, 20);
      face.rotateX(Math.PI / 2);
      face.translate(0, H - 7.5, 4.85);
      face.applyMatrix4(new THREE.Matrix4().makeRotationY(a));
      paintGeometry(face, 0xe6e1c8);
      towerParts.push(face);
      // Dark clock hands
      const h1 = new THREE.BoxGeometry(0.32, 2.1, 0.2); h1.translate(0, H - 6.8, 5.12);
      const h2 = new THREE.BoxGeometry(1.8, 0.3, 0.2); h2.translate(0.8, H - 7.5, 5.12);
      h1.applyMatrix4(new THREE.Matrix4().makeRotationY(a));
      h2.applyMatrix4(new THREE.Matrix4().makeRotationY(a));
      paintGeometry(h1, 0x22303a); paintGeometry(h2, 0x22303a);
      towerParts.push(h1, h2);
    }
    // Belfry arches: 4 columns + open bell room above clock
    for (const sx of [-3.8, 3.8]) {
      for (const sz of [-3.8, 3.8]) {
        const b = new THREE.BoxGeometry(1.8, 10, 1.8);
        b.translate(sx, H + 5, sz);
        paintGeometry(b, ruinTint(0xc4bfae));
        towerParts.push(b);
      }
    }
    const bell = new THREE.CylinderGeometry(1.2, 2.2, 3.2, 10);
    bell.translate(0, H + 5, 0);
    paintGeometry(bell, 0x5e6e58);
    towerParts.push(bell);
    const capSlab = new THREE.BoxGeometry(10.5, 1.4, 10.5);
    capSlab.translate(0, H + 10.5, 0);
    paintGeometry(capSlab, ruinTint(0xb5b09f));
    towerParts.push(capSlab);
    // Broken leaning spire stub
    const spire = new THREE.ConeGeometry(5.5, 9, 4);
    spire.rotateY(Math.PI / 4);
    spire.translate(0, H + 15, 0);
    paintGeometry(spire, ruinTint(0xa8a393));
    towerParts.push(spire);

    // Merge tower parts preserving baked colors (strip to non-indexed)
    const towerGeo = mergeParts(towerParts);
    // Apply 8.5° lean
    towerGeo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.11, cityYaw, -0.13)));
    towerGeo.translate(tx, ty, tz);
    stoneParts.push(towerGeo.toNonIndexed());
    towerGeo.dispose();
    addCylCollider(tx, tz, ty, ty + 58, 6.8);
  }

  // Broken classical colonnade + arches along sunken avenue
  {
    const [ax, az] = toWorld(-14, 6);
    const baseY = getFloorHeight(ax, az) - 0.5;
    for (let i = 0; i < 9; i++) {
      const along = (i - 4) * 7.5;
      for (const side of [-11, 11]) {
        const lx = along, lz = side;
        const wx = ax + lx * cosC + lz * sinC;
        const wz = az - lx * sinC + lz * cosC;
        const fy = getFloorHeight(wx, wz) - 0.4;
        const intact = rng() < 0.48;
        const h = intact ? 14 : 4 + rng() * 7;
        const col = new THREE.CylinderGeometry(1.05, 1.3, h, 10, 1);
        col.translate(0, h / 2, 0);
        paintGeometry(col, ruinTint(0xd2cdbd));
        col.applyMatrix4(new THREE.Matrix4().makeRotationY(cityYaw));
        col.translate(wx, fy, wz);
        stoneParts.push(col);
        // Plinth
        boxLocal(0, 0, 0, 3.2, 1, 3.2, cityYaw, 0, [wx, fy + 0.4, wz], ruinTint(0xc5c0b0));
        addCylCollider(wx, wz, fy, fy + h, 1.5);
        if (intact && i < 8 && rng() < 0.55) {
          // Architrave beam to next intact column
          const beam = new THREE.BoxGeometry(7.8, 1.4, 2.6);
          beam.applyMatrix4(new THREE.Matrix4().makeRotationY(cityYaw));
          beam.translate(wx + (7.5 / 2) * cosC, fy + h + 0.7, wz - (7.5 / 2) * sinC);
          paintGeometry(beam, ruinTint(0xc9c4b2));
          stoneParts.push(beam);
        } else if (!intact && rng() < 0.6) {
          // Fallen column drum beside base
          const drum = new THREE.CylinderGeometry(1.05, 1.05, 4.5, 10);
          drum.rotateZ(Math.PI / 2);
          drum.rotateY(rng() * 3);
          drum.translate(wx + 2.5, fy + 0.8, wz + 2.2);
          paintGeometry(drum, ruinTint(0xbdb8a8));
          stoneParts.push(drum);
        }
      }
    }
  }

  const cityGeo = mergeParts(stoneParts);
  ensureSunAttr(cityGeo);
  const cityMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 }), { caustics: 1.15 });
  const mesh = new THREE.Mesh(cityGeo, cityMat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Abandoned research facility: Station Kronos-7
// ---------------------------------------------------------------------------
function createResearchStation(scene) {
  const rng = mulberry32(90712);
  const hullParts = [];   // painted metal hull (vertexColors + standard shader)
  const darkParts = [];   // dark steel / rust / trim
  const glowParts = [];   // steady cyan/teal emissive strips
  const warmGlowParts = []; // amber console & beacon accents
  const glassParts = [];  // observation dome glass

  const metalMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.42 }), { caustics: 0.95 });
  const darkMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.55 }), { caustics: 0.8 });
  const glowMat = new THREE.MeshStandardMaterial({ color: 0x143b44, emissive: 0x3ef2ff, emissiveIntensity: 1.9, roughness: 0.4 });
  const warmGlowMat = new THREE.MeshStandardMaterial({ color: 0x4a2b10, emissive: 0xffa12b, emissiveIntensity: 1.8, roughness: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1c6e80, roughness: 0.12, metalness: 0.35, transparent: true, opacity: 0.46,
    emissive: 0x0e7d90, emissiveIntensity: 0.35, side: THREE.DoubleSide, depthWrite: false,
  });

  function box(target, x, y, z, sx, sy, sz, color, rx = 0, ry = 0, rz = 0, localCenter = null) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')));
    if (localCenter) g.translate(localCenter[0], localCenter[1], localCenter[2]);
    else g.translate(x, y, z);
    if (localCenter) g.translate(x, y, z);
    paintGeometry(g, color);
    target.push(g);
    return g;
  }

  function cyl(target, x, y, z, rTop, rBot, h, color, rx = 0, ry = 0, rz = 0, radial = 14, open = false) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, radial, 1, open);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')));
    g.translate(x, y, z);
    paintGeometry(g, color);
    target.push(g);
    return g;
  }

  const padY = -64;
  const HX = 172, HZ = -104; // Hangar center XZ

  // ---- MAIN HANGAR BAY (enterable: West bay door + North airlock + roof shaft) ----
  // Floor slab top at -63.2, roof underside at -50.8
  box(hullParts, HX, -64.0, HZ, 26, 1.6, 22, 0x8fa4a8);
  addWallAABB(HX - 13, HX + 13, -65.0, -63.2, HZ - 11, HZ + 11);

  // Hazard yellow threshold stripe on floor by west door
  box(darkParts, HX - 10.5, -63.15, HZ, 1.2, 0.06, 10, 0xd9b13b);
  box(darkParts, HX - 9.1, -63.15, HZ, 0.35, 0.06, 10, 0xd9b13b);

  // Roof split into 2 slabs leaving a 3.2m skylight slot along Z
  box(hullParts, HX - 7.4, -50.2, HZ, 11.2, 1.2, 22.8, 0xa8bfc3);
  box(hullParts, HX + 7.4, -50.2, HZ, 11.2, 1.2, 22.8, 0xa8bfc3);
  addWallAABB(HX - 13, HX - 1.8, -50.8, -49.6, HZ - 11.4, HZ + 11.4);
  addWallAABB(HX + 1.8, HX + 13, -50.8, -49.6, HZ - 11.4, HZ + 11.4);

  // East solid wall (x = HX + 13 = 185)
  box(hullParts, HX + 13, -56.8, HZ, 1.4, 12.4, 22, 0x9fb6ba);
  addWallAABB(HX + 12.3, HX + 13.7, -63.2, -50.8, HZ - 11, HZ + 11);

  // South wall (z = HZ + 11 = -93) with small window gap high up (visual only, blocked)
  box(hullParts, HX, -56.8, HZ + 11, 26, 12.4, 1.4, 0x9fb6ba);
  addWallAABB(HX - 13, HX + 13, -63.2, -50.8, HZ + 10.3, HZ + 11.7);
  // South window glass panes
  for (const wxOff of [-6, 0, 6]) {
    box(darkParts, HX + wxOff, -55.2, HZ + 10.2, 3.4, 2.6, 0.15, 0x2d5f6e);
    box(darkParts, HX + wxOff, -53.85, HZ + 10.05, 3.8, 0.18, 0.22, 0x5c757c);
    box(darkParts, HX + wxOff, -56.55, HZ + 10.05, 3.8, 0.18, 0.22, 0x5c757c);
    box(glowParts, HX + wxOff, -56.4, HZ + 9.98, 3.1, 0.08, 0.1, 0xffffff);
  }

  // West wall (x = HX - 13 = 159) with wide bay doorway z in [-109.5, -98.5], lintel below y=-53.6
  box(hullParts, HX - 13, -56.8, HZ - 9.25, 1.4, 12.4, 3.5, 0x9fb6ba);   // south of door: z [-115,-111.5]... adjust below
  hullParts.pop();
  // Left/right of west doorway (door center z = -104, width 11 -> z in [-109.5,-98.5])
  box(hullParts, HX - 13, -56.8, HZ - 8.75, 1.4, 12.4, 4.5, 0x9fb6ba);   // z [-115, -110.5]
  box(hullParts, HX - 13, -56.8, HZ + 8.75, 1.4, 12.4, 4.5, 0x9fb6ba);   // z [-97.5, -93]
  box(hullParts, HX - 13, -51.7, HZ, 1.4, 1.8, 13, 0x9fb6ba);             // door lintel
  addWallAABB(HX - 13.7, HX - 12.3, -63.2, -50.8, HZ - 11, HZ - 5.5);
  addWallAABB(HX - 13.7, HX - 12.3, -63.2, -50.8, HZ + 5.5, HZ + 11);
  addWallAABB(HX - 13.7, HX - 12.3, -52.6, -50.8, HZ - 5.5, HZ + 5.5);

  // Jammed blast doors: one half-open on track, one crooked leaning outward
  box(hullParts, HX - 13.4, -58.4, HZ + 6.2, 0.9, 9.6, 4.6, 0x6d878c, 0, 0.12, 0.03);
  box(hullParts, HX - 15.6, -59.0, HZ - 6.4, 0.85, 8.6, 4.2, 0x62797e, 0, -0.28, -0.22);
  addWallAABB(HX - 14, HX - 12.4, -63.2, -53.6, HZ + 3.8, HZ + 8.6);
  addWallAABB(HX - 17, HX - 13.8, -63.2, -55.0, HZ - 8.8, HZ - 4.2);

  // North wall (z = HZ - 11 = -115) with side airlock gap x in [168.5, 174.5]
  box(hullParts, HX - 9.75, -56.8, HZ - 11, 6.5, 12.4, 1.4, 0x9fb6ba);
  box(hullParts, HX + 8.75, -56.8, HZ - 11, 8.5, 12.4, 1.4, 0x9fb6ba);
  box(hullParts, HX - 0.5, -51.3, HZ - 11, 8.5, 1.0, 1.4, 0x9fb6ba);
  addWallAABB(HX - 13, HX - 6.5, -63.2, -50.8, HZ - 11.7, HZ - 10.3);
  addWallAABB(HX + 4.5, HX + 13, -63.2, -50.8, HZ - 11.7, HZ - 10.3);
  addWallAABB(HX - 6.5, HX + 4.5, -51.8, -50.8, HZ - 11.7, HZ - 10.3);

  // Interior pillars (4 steel support columns)
  for (const px of [HX - 7, HX + 7]) {
    for (const pz of [HZ - 6.5, HZ + 6.5]) {
      cyl(darkParts, px, -57, pz, 0.45, 0.5, 12.4, 0x55686e, 0, 0, 0, 8);
      addWallAABB(px - 0.55, px + 0.55, -63.2, -50.8, pz - 0.55, pz + 0.55);
    }
  }

  // Interior consoles along east wall + glowing screens
  for (let i = 0; i < 5; i++) {
    const cz = HZ - 7.5 + i * 3.6;
    box(darkParts, HX + 10.2, -61.6, cz, 2.4, 3.2, 2.8, 0x3b4c52);
    box(darkParts, HX + 9.6, -59.6, cz, 1.4, 1.4, 2.6, 0x2d3c42, 0, 0, -0.35);
    box(glowParts, HX + 8.95, -59.5, cz, 0.12, 1.0, 2.1, 0xffffff, 0, 0, -0.35);
    // Desk keyboard light strip
    box(warmGlowParts, HX + 8.6, -60.0, cz + 0.7, 0.4, 0.08, 0.6);
  }
  // Glowing ceiling strips (2 lit, 1 dark) + skylight beams from roof slot
  box(glowParts, HX - 5.5, -50.86, HZ - 3, 6.5, 0.14, 0.35);
  box(glowParts, HX + 5.5, -50.86, HZ + 3, 6.5, 0.14, 0.35);
  box(warmGlowParts, HX - 5.5, -50.86, HZ + 3, 6.5, 0.12, 0.3); // flickering amber strip

  // Interior emergency fill lights so consoles, pillars & hazard markings read without dive lamp
  const bayLight = new THREE.PointLight(0x4ad8f2, 85, 24, 1.8);
  bayLight.position.set(HX - 3, -53.6, HZ - 1);
  scene.add(bayLight);
  const deskLight = new THREE.PointLight(0xff9d3c, 70, 18, 1.8);
  deskLight.position.set(HX + 7.5, -57.5, HZ + 1);
  scene.add(deskLight);

  // Interior & exterior crates / cargo containers
  const crateCols = [0x6f7d55, 0xc47b38, 0x4a7a86, 0x8d9498, 0x5b6870];
  function crate(x, y, z, sx, sy, sz, yaw, color, collide = true) {
    box(darkParts, x, y, z, sx, sy, sz, color, 0, yaw, 0);
    // Corrugation bands
    for (let k = -1; k <= 1; k++) {
      const ox = k * sx * 0.28;
      box(darkParts, x + Math.cos(yaw) * ox, y, z - Math.sin(yaw) * ox, sx * 0.06, sy * 0.94, sz + 0.08, new THREE.Color(color).multiplyScalar(0.82).getHex(), 0, yaw, 0);
    }
    if (collide) addBoxCollider(x, y, z, sx / 2, sy / 2, sz / 2, yaw);
  }
  crate(HX - 6, -62.1, HZ - 8.2, 3.2, 2.2, 2.4, 0.2, crateCols[0]);
  crate(HX - 2.5, -62.3, HZ - 8.5, 2.6, 1.8, 2.2, -0.12, crateCols[1]);
  crate(HX - 6, -60.0, HZ - 8.2, 2.4, 2.0, 2.0, 0.5, crateCols[2]);
  crate(HX + 4, -62.2, HZ + 8.2, 3.0, 2.0, 2.2, 0.3, crateCols[3]);

  // Exterior cargo container yard
  for (let i = 0; i < 20; i++) {
    const cx = 202 + (rng() - 0.5) * 46, cz = -108 + (rng() - 0.5) * 52;
    if (Math.hypot(cx - 172, cz + 104) < 20 || Math.hypot(cx - 146, cz + 84) < 16) continue;
    const fy = getFloorHeight(cx, cz);
    const sy = 2.6 + rng() * 1.4;
    const yaw = rng() * 3.14;
    crate(cx, fy + sy * 0.36, cz, 6.2, sy, 2.5, yaw, crateCols[i % crateCols.length]);
    if (rng() < 0.3) crate(cx + 0.4, fy + sy * 1.35, cz - 0.2, 6.2, sy, 2.5, yaw + 0.08, crateCols[(i + 2) % crateCols.length]);
  }

  // ---- CYLINDRICAL HABITAT MODULES on legs with ring ribs & lit viewports ----
  function habitatModule(cx, cz, yaw, len, radius, litCount) {
    const fy = getFloorHeight(cx, cz);
    const cy = fy + radius + 3.6;
    cyl(hullParts, cx, cy, cz, radius, radius, len, 0xb5c8cb, Math.PI / 2, yaw, 0, 20);
    // End domes (flattened spheres)
    for (const end of [-1, 1]) {
      const g = new THREE.SphereGeometry(radius, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
      g.rotateX(end > 0 ? Math.PI / 2 : -Math.PI / 2);
      const dist = end * len * 0.5;
      g.translate(cx + Math.sin(yaw) * dist, cy, cz + Math.cos(yaw) * dist);
      paintGeometry(g, 0xa6bec2);
      hullParts.push(g);
    }
    // Ring ribs along module length
    const ribs = Math.floor(len / 3.2);
    for (let r = 0; r <= ribs; r++) {
      const d = -len / 2 + (r / ribs) * len;
      const t = new THREE.TorusGeometry(radius + 0.12, 0.18, 6, 20);
      t.translate(0, 0, d);
      t.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
      t.translate(cx, cy, cz);
      paintGeometry(t, 0x627c82);
      darkParts.push(t);
    }
    // Support legs to seafloor
    for (const d of [-len * 0.36, len * 0.36]) {
      for (const side of [-1, 1]) {
        const lx = side * (radius * 0.72), lz = d;
        const wx = cx + lx * Math.cos(yaw) + lz * Math.sin(yaw);
        const wz = cz - lx * Math.sin(yaw) + lz * Math.cos(yaw);
        cyl(darkParts, wx, (cy - radius * 0.6 + fy) / 2, wz, 0.42, 0.55, cy - radius * 0.6 - fy + 1, 0x53686e, 0, 0, side * 0.18, 8);
      }
    }
    // Side viewport portholes (lit cyan / dark)
    for (let p = 0; p < 6; p++) {
      const d = -len * 0.38 + p * (len * 0.76 / 5);
      for (const side of [-1, 1]) {
        const localX = side * (radius - 0.05), localZ = d;
        const wx = cx + localX * Math.cos(yaw) + localZ * Math.sin(yaw);
        const wz = cz - localX * Math.sin(yaw) + localZ * Math.cos(yaw);
        const target = p < litCount ? glowParts : darkParts;
        const g = new THREE.CylinderGeometry(0.75, 0.75, 0.5, 10);
        g.rotateZ(Math.PI / 2);
        g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
        g.translate(wx, cy + 0.8, wz);
        paintGeometry(g, p < litCount ? 0xffffff : 0x1a2e35);
        target.push(g);
      }
    }
    // Colliders: two cylinder segments along Z axis approximated with OBB chain
    addBoxCollider(cx, cy, cz, radius * 0.92, radius * 0.92, len / 2, yaw);
    // Teal accent band around module
    const band = new THREE.TorusGeometry(radius + 0.08, 0.32, 6, 20);
    band.translate(0, 0, len * 0.22);
    band.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
    band.translate(cx, cy, cz);
    paintGeometry(band, 0x2b9fa8);
    darkParts.push(band);
  }
  habitatModule(196, -90, 0.35, 27, 4.8, 4);
  habitatModule(152, -132, -0.55, 24, 4.5, 2);
  habitatModule(200, -126, -0.28, 25, 4.8, 3);

  // Connecting pressurized walkways (with ring collars)
  function transitTube(x0, z0, x1, z1, y) {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    cyl(darkParts, (x0 + x1) / 2, y, (z0 + z1) / 2, 2.0, 2.0, len, 0x8aa3a8, Math.PI / 2, yaw, 0, 12);
    for (let s = 2; s < len; s += 4) {
      const t = s / len;
      const tx = lerp(x0, x1, t), tz = lerp(z0, z1, t);
      const ring = new THREE.TorusGeometry(2.06, 0.15, 5, 12);
      ring.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
      ring.translate(tx, y, tz);
      paintGeometry(ring, 0x4f666c);
      darkParts.push(ring);
    }
  }
  transitTube(HX + 13, HZ + 4, 190, -90, -57);
  transitTube(HX - 6, HZ - 11, 154, -126, -58);
  transitTube(HX + 11, HZ - 11, 196, -120, -58);

  // ---- OBSERVATION DOME (glass hemisphere + structural ribs + glowing core) ----
  const DX = 146, DZ = -82;
  const domeY = getFloorHeight(DX, DZ) + 2.5;
  cyl(darkParts, DX, domeY - 1.2, DZ, 11.4, 12.2, 3.0, 0x5d747a, 0, 0, 0, 24);
  const domeGlass = new THREE.SphereGeometry(10.8, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52);
  domeGlass.translate(DX, domeY, DZ);
  paintGeometry(domeGlass, 0xffffff);
  glassParts.push(domeGlass);
  // Structural meridian ribs + base ring
  for (let r = 0; r < 8; r++) {
    const rib = new THREE.TorusGeometry(10.95, 0.22, 5, 24, Math.PI);
    rib.applyMatrix4(new THREE.Matrix4().makeRotationZ(Math.PI / 2));
    rib.applyMatrix4(new THREE.Matrix4().makeRotationY((r / 8) * Math.PI));
    rib.translate(DX, domeY, DZ);
    paintGeometry(rib, 0x6e8a90);
    darkParts.push(rib);
  }
  // Interior glowing instrument ring & central column
  const ringGlow = new THREE.TorusGeometry(6.2, 0.35, 6, 32);
  ringGlow.rotateX(Math.PI / 2);
  ringGlow.translate(DX, domeY + 2.2, DZ);
  paintGeometry(ringGlow, 0xffffff);
  glowParts.push(ringGlow);
  cyl(glowParts, DX, domeY + 3.8, DZ, 1.1, 1.5, 6.8, 0xffffff, 0, 0, 0, 10);
  addCylCollider(DX, DZ, domeY - 3, domeY + 11, 11.6);

  // ---- SOLAR PANEL FIELD (tilted, sand-drifted) ----
  for (let r = 0; r < 4; r++) {
    for (let cIdx = 0; cIdx < 4; cIdx++) {
      const sx = 126 + cIdx * 9.5, sz = -140 - r * 7.5;
      const fy = getFloorHeight(sx, sz);
      box(darkParts, sx, fy + 1.2, sz, 8.2, 0.22, 4.6, 0x1d3f66, -0.38, 0.08, 0.03);
      box(darkParts, sx - 2.5, fy + 0.6, sz, 0.3, 1.4, 0.3, 0x4a5c62);
      box(darkParts, sx + 2.5, fy + 0.6, sz, 0.3, 1.4, 0.3, 0x4a5c62);
    }
  }

  // ---- COMMS LATTICE TOWER + ANTENNAS ----
  const TX = 184, TZ = -115;
  const towerBaseY = getFloorHeight(TX, TZ) - 1;
  const towerH = 36;
  for (const lx of [-2.2, 2.2]) {
    for (const lz of [-2.2, 2.2]) {
      cyl(darkParts, TX + lx, towerBaseY + towerH / 2, TZ + lz, 0.22, 0.35, towerH, 0x697e84, 0, 0, 0, 6);
    }
  }
  for (let y = 3; y < towerH; y += 4) {
    const w = lerp(4.6, 4.4, y / towerH);
    box(darkParts, TX, towerBaseY + y, TZ - 2.2, w, 0.2, 0.2, 0x5a7076, 0, 0, 0.35);
    box(darkParts, TX, towerBaseY + y, TZ + 2.2, w, 0.2, 0.2, 0x5a7076, 0, 0, -0.35);
    box(darkParts, TX - 2.2, towerBaseY + y, TZ, 0.2, 0.2, w, 0x5a7076, 0.35, 0, 0);
    box(darkParts, TX + 2.2, towerBaseY + y, TZ, 0.2, 0.2, w, 0x5a7076, -0.35, 0, 0);
  }
  addWallAABB(TX - 2.6, TX + 2.6, towerBaseY, towerBaseY + towerH, TZ - 2.6, TZ + 2.6);
  // Dish on top of tower
  const dish = new THREE.SphereGeometry(3.8, 16, 8, 0, Math.PI * 2, 0, 0.95);
  dish.rotateZ(Math.PI / 2.6);
  dish.translate(TX - 1.5, towerBaseY + towerH - 5, TZ + 1);
  paintGeometry(dish, 0xb8cccf);
  hullParts.push(dish);

  // ---- SUBMERSIBLE resting on seabed near approach path ----
  const subX = 127, subZ = -67;
  const subY = getFloorHeight(subX, subZ) + 2.1;
  const subGroupParts = [];
  const hull = new THREE.SphereGeometry(2.5, 16, 12); hull.scale(1.5, 1, 1);
  paintGeometry(hull, 0xe0a638); subGroupParts.push(hull);
  const canopy = new THREE.SphereGeometry(1.75, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  canopy.rotateX(Math.PI / 2); canopy.translate(2.6, 0.1, 0);
  paintGeometry(canopy, 0x1d4d5e); subGroupParts.push(canopy);
  for (const side of [-2.2, 2.2]) {
    const skid = new THREE.BoxGeometry(6.2, 0.3, 0.35); skid.translate(-0.3, -2.0, side);
    paintGeometry(skid, 0x3a474c); subGroupParts.push(skid);
    const strut = new THREE.BoxGeometry(0.25, 1.4, 0.25); strut.translate(-1.5, -1.4, side * 0.8);
    paintGeometry(strut, 0x3a474c); subGroupParts.push(strut);
    const thr = new THREE.CylinderGeometry(0.85, 0.85, 2.2, 10); thr.rotateZ(Math.PI / 2); thr.translate(-2.4, 0, side * 1.35);
    paintGeometry(thr, 0x4d5d63); subGroupParts.push(thr);
  }
  const subGeo = mergeParts(subGroupParts);
  subGeo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.08, -0.45, 0.12)));
  subGeo.translate(subX, subY, subZ);
  ensureSunAttr(subGeo);
  scene.add(new THREE.Mesh(subGeo, hullMatForSub()));
  addCylCollider(subX, subZ, subY - 2.5, subY + 2.8, 3.8);

  // Build merged meshes
  const hullMesh = new THREE.Mesh(mergeParts(hullParts), metalMat);
  hullMesh.castShadow = true; hullMesh.receiveShadow = true;
  scene.add(hullMesh);
  const darkMesh = new THREE.Mesh(mergeParts(darkParts), darkMat);
  darkMesh.castShadow = true; darkMesh.receiveShadow = true;
  scene.add(darkMesh);
  const glowMesh = new THREE.Mesh(mergeParts(glowParts), glowMat);
  scene.add(glowMesh);
  const warmMesh = new THREE.Mesh(mergeParts(warmGlowParts), warmGlowMat);
  scene.add(warmMesh);
  if (glassParts.length) {
    const glassMesh = new THREE.Mesh(mergeParts(glassParts), glassMat);
    glassMesh.renderOrder = 4;
    scene.add(glassMesh);
  }

  // Beacons (animated emissive intensity) + fake volumetric lamp cones
  const beaconGeo = new THREE.SphereGeometry(0.65, 10, 8);
  const beaconRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
  const beaconAmberMat = new THREE.MeshBasicMaterial({ color: 0xffb02e });
  const beacons = [];
  const beaconSpots = [
    [HX - 12.5, -49.0, HZ - 10.5, 'red'],
    [HX + 12.5, -49.0, HZ + 10.5, 'amber'],
    [TX, towerBaseY + towerH + 0.8, TZ, 'red'],
    [196, getFloorHeight(196, -90) + 13.5, -90, 'amber'],
  ];
  beaconSpots.forEach(([x, y, z, kind]) => {
    const m = new THREE.Mesh(beaconGeo, (kind === 'red' ? beaconRedMat : beaconAmberMat).clone());
    m.position.set(x, y, z);
    scene.add(m);
    beacons.push({ mesh: m, kind, base: new THREE.Color(kind === 'red' ? 0xff3b2f : 0xffb02e) });
  });

  // Volumetric headlight cones (submersible + station floodlights)
  const coneMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(0x8ef4ff) }, uStrength: { value: 0.2 }, uPhase: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vW; void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uStrength; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){
        vec3 V = normalize(cameraPosition - vW);
        float edge = pow(abs(dot(normalize(vN), V)), 2.2);
        float fade = edge * pow(vUv.y, 1.8) * smoothstep(0.0, 0.18, vUv.y);
        gl_FragColor = vec4(uColor, fade * uStrength);
      }
    `,
  });
  function lampCone(x, y, z, dir, length, radius, color, strength) {
    const g = new THREE.ConeGeometry(radius, length, 14, 1, true);
    g.translate(0, -length / 2, 0);
    const m = coneMat.clone();
    m.uniforms.uColor.value = new THREE.Color(color);
    m.uniforms.uStrength.value = strength;
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    const target = new V3(x + dir[0], y + dir[1], z + dir[2]);
    mesh.quaternion.setFromUnitVectors(new V3(0, -1, 0), target.sub(new V3(x, y, z)).normalize());
    mesh.renderOrder = 5;
    scene.add(mesh);
    return m;
  }
  lampCone(subX + 2.8, subY + 0.6, subZ - 1.2, [1, -0.18, -0.45], 38, 7.5, 0x9df6ff, 0.26);
  lampCone(HX - 13.6, -53.2, HZ - 4.5, [-1, -0.22, 0], 32, 7, 0x6cf0ff, 0.24);
  lampCone(DX, domeY + 4, DZ, [0.05, 1, 0], 42, 12, 0x3ee8ff, 0.15);

  function hullMatForSub() {
    const m = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), { caustics: 1.1 });
    return m;
  }

  function update(t) {
    const phase = (t / 24) * Math.PI * 2;
    beacons.forEach((b, i) => {
      const k = Math.pow(Math.max(0, Math.sin(phase * (b.kind === 'red' ? 12 : 8) + i * 1.7)), 10);
      b.mesh.material.color.copy(b.base).multiplyScalar(0.25 + k * 2.2);
    });
    // Flickering amber ceiling strip (fake faulty ballast)
    const flicker = (Math.sin(phase * 72) > -0.2 && Math.sin(phase * 29) > 0.1) ? 1.6 : 0.18;
    warmGlowMat.emissiveIntensity = flicker;
  }

  return {
    update,
    bubbleEmitters: [
      { x: HX - 13.5, y: -55.5, z: HZ - 1, spread: 1.6, height: 24 },
      { x: subX + 1, y: subY + 2, z: subZ, spread: 1.0, height: 28 },
      { x: DX + 4, y: domeY + 6, z: DZ - 3, spread: 1.2, height: 26 },
    ],
  };
}

// ---------------------------------------------------------------------------
// Distant mysterious structures: Gate of Thalassa, Needle Spire, horizon megaliths
// ---------------------------------------------------------------------------
function createMysteriousStructures(scene) {
  const rng = mulberry32(120488);
  const monoMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.42 }), { caustics: 0.4 });
  const runeMat = new THREE.MeshStandardMaterial({ color: 0x061e28, emissive: 0x3cf0ff, emissiveIntensity: 2.4, roughness: 0.35 });
  const violetRuneMat = new THREE.MeshStandardMaterial({ color: 0x1b1038, emissive: 0x7a5cff, emissiveIntensity: 1.9, roughness: 0.35 });

  // ---- THE GATE OF THALASSA ----
  const gateGroup = new THREE.Group();
  gateGroup.position.copy(GATE_POS);
  // Face south up the rift channel toward the expedition vantage point
  gateGroup.rotation.y = 0;
  scene.add(gateGroup);

  const outerRingGeo = new THREE.TorusGeometry(54, 6.4, 12, 72);
  paintGeometry(outerRingGeo, (x, y, z, c) => {
    const v = 0.18 + 0.1 * noise3(x * 0.2, y * 0.2, z * 0.2);
    c.setRGB(v * 0.88, v, v * 1.12);
  });
  const outerRing = new THREE.Mesh(outerRingGeo, monoMat);
  gateGroup.add(outerRing);

  // Outer stepped collar rings
  for (const zOff of [-4.5, 4.5]) {
    const collar = new THREE.TorusGeometry(54, 1.2, 8, 72);
    collar.translate(0, 0, zOff);
    paintGeometry(collar, 0x2a3844);
    const m = new THREE.Mesh(collar, monoMat);
    gateGroup.add(m);
  }

  // 56 radial glowing glyph bars seated on both ring faces + crisp concentric rune bands
  const glyphParts = [];
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2;
    const long = i % 4 === 0 ? 5.0 : 2.9;
    for (const zOff of [6.0, -6.0]) {
      const g = new THREE.BoxGeometry(i % 7 === 0 ? 2.1 : 1.45, long, 1.8);
      g.applyMatrix4(new THREE.Matrix4().makeRotationZ(a - Math.PI / 2));
      g.translate(Math.cos(a) * 54, Math.sin(a) * 54, zOff);
      glyphParts.push(g);
    }
  }
  for (const side of [1, -1]) {
    for (const [r0, r1] of [[49.7, 51.1], [57.2, 58.7]]) {
      const band = new THREE.RingGeometry(r0, r1, 72);
      if (side < 0) band.rotateY(Math.PI);
      band.translate(0, 0, side * 5.45);
      glyphParts.push(band);
    }
  }
  const glyphs = new THREE.Mesh(mergeParts(glyphParts), runeMat);
  gateGroup.add(glyphs);
  const outerNeonRim = new THREE.Mesh(new THREE.TorusGeometry(60.65, 0.42, 6, 80), runeMat);
  gateGroup.add(outerNeonRim);

  // Stepped cyclopean plinth cradling the bottom of the ring down to the trench floor
  {
    const floorLocal = getFloorHeight(GATE_POS.x, GATE_POS.z) - GATE_POS.y - 2;
    const plinthParts = [];
    const tiers = [
      { rTop: 44, rBot: 50, top: -68 },
      { rTop: 33, rBot: 38, top: -62 },
      { rTop: 22, rBot: 27, top: -56 },
    ];
    let base = floorLocal;
    for (const t of tiers) {
      const h = Math.max(2, t.top - base);
      const cg = new THREE.CylinderGeometry(t.rTop, t.rBot, h, 8, 1);
      cg.rotateY(Math.PI / 8);
      cg.translate(0, base + h / 2, 0);
      paintGeometry(cg, (x, y, z, c) => {
        const v = 0.15 + 0.06 * noise3(x * 0.2, y * 0.2, z * 0.2);
        c.setRGB(v * 0.9, v, v * 1.15);
      });
      plinthParts.push(cg);
      base = t.top;
    }
    gateGroup.add(new THREE.Mesh(mergeParts(plinthParts), monoMat));
    const moatRing = new THREE.Mesh(new THREE.TorusGeometry(31.5, 0.42, 6, 48), runeMat);
    moatRing.rotation.x = Math.PI / 2;
    moatRing.position.y = -61.6;
    gateGroup.add(moatRing);
    const topW = GATE_POS.y - 56;
    addBoxCollider(GATE_POS.x, (getFloorHeight(GATE_POS.x, GATE_POS.z) + topW) / 2, GATE_POS.z, 36, (topW - getFloorHeight(GATE_POS.x, GATE_POS.z)) / 2 + 2, 36, 0);
  }

  // Dramatic monument uplights on the Gate face and cyan bounce in the crystal cavern
  const gateLightA = new THREE.PointLight(0x36e8ff, 2400, 210, 1.5);
  gateLightA.position.set(GATE_POS.x, GATE_POS.y - 34, GATE_POS.z + 40);
  scene.add(gateLightA);
  const gateLightB = new THREE.PointLight(0x7a5cff, 1600, 185, 1.5);
  gateLightB.position.set(GATE_POS.x - 34, GATE_POS.y + 14, GATE_POS.z + 30);
  scene.add(gateLightB);
  {
    const sk0 = SKYLIGHTS[0];
    const caveGlow = new THREE.PointLight(0x3de0ff, 380, 64, 1.5);
    caveGlow.position.set(sk0.x, sk0.yFloor + 9, sk0.z);
    scene.add(caveGlow);
    const caveGlowB = new THREE.PointLight(0x8a5cff, 240, 46, 1.5);
    caveGlowB.position.set(-191, -47, 198);
    scene.add(caveGlowB);
  }

  // Slowly oscillating inner ring mechanism
  const innerRingGroup = new THREE.Group();
  const innerTorus = new THREE.TorusGeometry(40, 2.8, 10, 56);
  paintGeometry(innerTorus, 0x2b3c48);
  innerRingGroup.add(new THREE.Mesh(innerTorus, monoMat));
  const innerRimGlow = new THREE.TorusGeometry(37.6, 0.55, 6, 64);
  innerRingGroup.add(new THREE.Mesh(innerRimGlow, runeMat));
  const innerRimGlowBack = new THREE.TorusGeometry(37.6, 0.55, 6, 64);
  innerRingGroup.add(new THREE.Mesh(innerRimGlowBack, runeMat));
  for (let s = 0; s < 8; s++) {
    const a = (s / 8) * Math.PI * 2;
    const spoke = new THREE.BoxGeometry(0.9, 11, 1.2);
    spoke.translate(0, 33, 0);
    spoke.applyMatrix4(new THREE.Matrix4().makeRotationZ(a));
    innerRingGroup.add(new THREE.Mesh(spoke, monoMat));
  }
  gateGroup.add(innerRingGroup);

  // Soft portal mist disc inside the ring (faint, additive, non-occluding)
  const mistUniforms = { uPhase: { value: 0 } };
  const mistMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: mistUniforms,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uPhase; varying vec2 vUv;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float rings = 0.5 + 0.5 * sin(r * 26.0 - uPhase * 4.0);
        float glow = exp(-r * r * 4.5) * 0.12 + pow(max(1.0 - r, 0.0), 6.0) * rings * 0.06;
        float edge = 1.0 - smoothstep(0.86, 1.0, r);
        gl_FragColor = vec4(vec3(0.2, 0.85, 1.0), glow * edge);
      }
    `,
  });
  const mist = new THREE.Mesh(new THREE.CircleGeometry(38, 48), mistMat);
  gateGroup.add(mist);

  // Circle of 7 tall glowing rune obelisks around The Gate
  const obeliskStoneParts = [], obeliskRuneParts = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const ox = GATE_POS.x + Math.cos(a) * 82, oz = GATE_POS.z + Math.sin(a) * 82;
    const fy = getFloorHeight(ox, oz);
    const h = 46 + (i % 3) * 7;
    const yaw = -a + Math.PI / 2;
    const col = new THREE.CylinderGeometry(2.2, 4.4, h, 4, 1);
    col.rotateY(Math.PI / 4);
    col.translate(0, h / 2, 0);
    const tip = new THREE.ConeGeometry(3.1, 7.5, 4);
    tip.rotateY(Math.PI / 4);
    tip.translate(0, h + 3.75, 0);
    const lean = new THREE.Euler((rng() - 0.5) * 0.12, yaw, (rng() - 0.5) * 0.12);
    const m4 = new THREE.Matrix4().makeRotationFromEuler(lean);
    m4.setPosition(ox, fy - 2.5, oz);
    col.applyMatrix4(m4); tip.applyMatrix4(m4);
    paintGeometry(col, 0x25323c); paintGeometry(tip, 0x2c3b46);
    obeliskStoneParts.push(col, tip);

    const slit = new THREE.BoxGeometry(0.85, h * 0.68, 0.7);
    slit.rotateX(-Math.atan(1.56 / h));
    slit.translate(0, h * 0.5, 2.36);
    slit.applyMatrix4(m4);
    obeliskRuneParts.push(slit);
    addBoxCollider(ox, fy + h / 2, oz, 3.6, h / 2 + 4, 3.6, yaw);
  }
  scene.add(new THREE.Mesh(mergeParts(obeliskStoneParts), monoMat));
  scene.add(new THREE.Mesh(mergeParts(obeliskRuneParts), violetRuneMat));

  // ---- THE NEEDLE SPIRE (visible from trench waypoint) ----
  const nsX = trenchCenterX(-25) + 22, nsZ = -25;
  const nsFloor = getFloorHeight(nsX, nsZ);
  const nsH = Math.min(132, -68 - nsFloor);
  const nsParts = [];
  const nsBody = new THREE.CylinderGeometry(2.4, 12.5, nsH, 6, 10);
  const pos = nsBody.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const t = (py + nsH / 2) / nsH;
    const n = 1 + noise3(px * 0.12, py * 0.08, pz * 0.12) * 0.18;
    pos.setXYZ(i, px * n * (1 - t * 0.1), py, pz * n);
  }
  nsBody.translate(nsX, nsFloor + nsH / 2 - 3, nsZ);
  nsBody.computeVertexNormals();
  paintGeometry(nsBody, (x, y) => {
    const v = 0.2 + 0.08 * noise2(x * 0.2, y * 0.2);
    return new THREE.Color(v * 0.85, v, v * 1.15);
  });
  nsParts.push(nsBody);
  scene.add(new THREE.Mesh(mergeParts(nsParts), monoMat));
  addCylCollider(nsX, nsZ, nsFloor, nsFloor + nsH, 11);

  // Glowing ring bands around the Needle Spire
  const bandParts = [];
  for (const frac of [0.28, 0.52, 0.76, 0.9]) {
    const r = lerp(11.2, 3.0, frac) + 0.25;
    const ring = new THREE.TorusGeometry(r, 0.42, 6, 24);
    ring.rotateX(Math.PI / 2);
    ring.translate(nsX, nsFloor + nsH * frac - 3, nsZ);
    bandParts.push(ring);
  }
  scene.add(new THREE.Mesh(mergeParts(bandParts), runeMat));

  // ---- DISTANT HORIZON MEGALITHS (silhouettes looming beyond the trench & plains) ----
  const horizonParts = [], horizonRuneParts = [];
  const farSpots = [
    [545, -65], [588, 42], [635, -110], [620, 165], [560, 245], [510, -235],
    [-430, -265], [-465, 70], [-395, 340], [110, -560], [-120, -590], [260, 560],
  ];
  farSpots.forEach(([fx, fz], i) => {
    const fy = getFloorHeight(fx, fz);
    const h = 115 + (i % 4) * 24;
    const w = 11 + (i % 3) * 4;
    const body = new THREE.CylinderGeometry(w * 0.52, w, h, 4, 1);
    body.rotateY(Math.PI / 4 + i * 0.4);
    body.translate(0, h / 2, 0);
    const tilt = new THREE.Matrix4().makeRotationZ((rng() - 0.5) * 0.16);
    body.applyMatrix4(tilt);
    body.translate(fx, fy - 6, fz);
    paintGeometry(body, 0x283744);
    horizonParts.push(body);

    if (i % 2 === 0) {
      const slit = new THREE.BoxGeometry(1.6, 3.2, 1.6);
      slit.translate(0, h * 0.8, w * 0.36);
      slit.applyMatrix4(tilt);
      slit.translate(fx, fy - 6, fz);
      horizonRuneParts.push(slit);
    }
  });
  // Broken colossal ring far on the eastern abyssal plain
  const brokenRing = new THREE.TorusGeometry(86, 7.5, 8, 48, Math.PI * 1.28);
  brokenRing.rotateY(-1.1);
  brokenRing.translate(590, -112, 30);
  paintGeometry(brokenRing, 0x263542);
  horizonParts.push(brokenRing);

  scene.add(new THREE.Mesh(mergeParts(horizonParts), monoMat));
  scene.add(new THREE.Mesh(mergeParts(horizonRuneParts), runeMat));

  function update(t) {
    const phase = (t / 24) * Math.PI * 2;
    innerRingGroup.rotation.z = Math.sin(phase) * 0.45;
    runeMat.emissiveIntensity = 2.5 + 0.9 * Math.sin(phase * 3);
    violetRuneMat.emissiveIntensity = 1.7 + 0.6 * Math.sin(phase * 3 + 1.5);
    mistUniforms.uPhase.value = phase;
  }

  return { update };
}

// ---------------------------------------------------------------------------
// Hydrothermal smoker chimneys + rising mineral plumes on trench floor
// ---------------------------------------------------------------------------
function createHydrothermalVents(scene) {
  const rng = mulberry32(61827);
  const chimneyParts = [];
  const vents = [];
  for (let i = 0; i < 15; i++) {
    const z = -250 + i * 35 + (rng() - 0.5) * 14;
    const x = trenchCenterX(z) + (rng() - 0.5) * 54;
    const fy = getFloorHeight(x, z);
    const h = 9 + rng() * 13;
    const segs = 5;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const r0 = lerp(3.2, 1.2, t0) * (0.9 + rng() * 0.25);
      const r1 = lerp(3.2, 1.2, (s + 1) / segs);
      const sh = h / segs + 0.5;
      const g = new THREE.CylinderGeometry(r1, r0, sh, 7, 1);
      g.translate(x + (rng() - 0.5) * 0.9, fy + t0 * h + sh / 2 - 0.6, z + (rng() - 0.5) * 0.9);
      paintGeometry(g, (px, py, pz, c) => {
        const heat = clamp(1 - (py - fy) / (h * 0.65), 0, 1);
        const v = 0.26 + 0.14 * noise2(px * 0.5, py * 0.5);
        c.setRGB(v + heat * 0.25, v + heat * 0.08, v * 0.92);
      });
      chimneyParts.push(g);
    }
    vents.push({ x, y: fy + h - 0.5, z });
    addCylCollider(x, z, fy, fy + h, 2.8);
  }
  const rimParts = vents.map((v) => {
    const ring = new THREE.TorusGeometry(1.35, 0.26, 6, 14);
    ring.rotateX(Math.PI / 2);
    ring.translate(v.x, v.y + 0.1, v.z);
    paintGeometry(ring, 0xffffff);
    return ring;
  });
  const rimMesh = new THREE.Mesh(mergeParts(rimParts), new THREE.MeshStandardMaterial({ color: 0x2a0d04, emissive: 0xff5a18, emissiveIntensity: 2.2, roughness: 0.5 }));
  scene.add(rimMesh);
  const geo = mergeParts(chimneyParts);
  ensureSunAttr(geo);
  const mat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), { caustics: 0.1 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);

  // Plume particles
  const per = 46;
  const count = vents.length * per;
  const origin = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let k = 0;
  vents.forEach((v) => {
    for (let i = 0; i < per; i++) {
      origin[k * 3] = v.x + (rng() - 0.5) * 1.6;
      origin[k * 3 + 1] = v.y;
      origin[k * 3 + 2] = v.z + (rng() - 0.5) * 1.6;
      seed[k] = rng();
      k++;
    }
  });
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(origin, 3));
  pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = { uPhase: { value: 0 }, uPixelRatio: { value: 1 } };
  const pm = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uPhase;
      uniform float uPixelRatio;
      varying float vLife;
      varying float vDist;
      void main() {
        float life = fract(aSeed + (uPhase / 6.2831853) * 3.0);
        vLife = life;
        vec3 wp = position;
        wp.y += life * 34.0;
        float spread = 0.6 + life * 7.5;
        wp.x += sin(aSeed * 40.0 + uPhase * 2.0 + life * 5.0) * spread * 0.45 + life * 5.0;
        wp.z += cos(aSeed * 31.0 + uPhase * 2.0 + life * 4.0) * spread * 0.45;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        vDist = -mv.z;
        gl_PointSize = clamp((260.0 / max(vDist, 1.0)) * (0.5 + life * 2.2), 2.0, 48.0) * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLife;
      varying float vDist;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float soft = pow(max(1.0 - r, 0.0), 1.8);
        vec3 hot = vec3(0.95, 0.42, 0.14);
        vec3 cool = vec3(0.16, 0.21, 0.25);
        vec3 col = mix(hot, cool, smoothstep(0.0, 0.2, vLife));
        float alpha = soft * sin(vLife * 3.14159) * 0.26 * (1.0 - smoothstep(120.0, 240.0, vDist));
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const plumes = new THREE.Points(pg, pm);
  plumes.frustumCulled = false;
  scene.add(plumes);

  return { uniforms, bubbleEmitters: vents.slice(0, 5).map((v) => ({ x: v.x, y: v.y, z: v.z, spread: 1.8, height: 36 })) };
}

// Portal framing boulders around cave mouths
function createPortalBoulders(scene, rockMat) {
  const rng = mulberry32(5531);
  const parts = [];
  const mouths = [
    { ci: 0, u: 0 }, { ci: 0, u: 1 }, { ci: 1, u: 1 },
  ];
  mouths.forEach(({ ci, u }) => {
    const cc = caveCurves[ci];
    const p = cc.curve.getPointAt(u);
    const t = cc.curve.getTangentAt(u);
    const side = new V3(-t.z, 0, t.x).normalize();
    for (const s of [-1, 1]) {
      for (let k = 0; k < 5; k++) {
        const off = s * (12.5 + rng() * 7);
        const along = (rng() - 0.5) * 14;
        const x = p.x + side.x * off + t.x * along;
        const z = p.z + side.z * off + t.z * along;
        const y = getFloorHeight(x, z);
        const s0 = 3.2 + rng() * 4.5;
        const g = new THREE.IcosahedronGeometry(s0, 1);
        g.scale(1.1, 0.85 + rng() * 0.4, 1.0);
        g.rotateY(rng() * 6.28);
        g.translate(x, y + s0 * 0.35, z);
        paintGeometry(g, (px, py, pz, c) => {
          const v = 0.42 + 0.16 * noise3(px * 0.2, py * 0.2, pz * 0.2);
          c.setRGB(v * 0.95, v, v * 1.03);
        });
        parts.push(g);
        addCylCollider(x, z, y - 2, y + s0 * 1.2, s0 * 0.85);
      }
    }
  });
  const geo = mergeParts(parts);
  ensureSunAttr(geo);
  const mesh = new THREE.Mesh(geo, rockMat);
  mesh.castShadow = true; mesh.receiveShadow = true;
  scene.add(mesh);
}

// ---------------------------------------------------------------------------
// Main entry: assemble all structures & return per-frame update hooks
// ---------------------------------------------------------------------------
export function createStructures(scene) {
  createCaveShells(scene);
  const skylightUniforms = createCaveShells.skylightUniforms;
  createCaveDetails(scene);

  const rockMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02 }), { caustics: 0.8 });
  createRockFormations(scene, rockMat, rockMat);
  createPortalBoulders(scene, rockMat);
  createSunkenCity(scene);

  const station = createResearchStation(scene);
  const monoliths = createMysteriousStructures(scene);
  const vents = createHydrothermalVents(scene);

  // Skylight god-ray shaft descriptors (for terrain.createGodRays extraShafts)
  const skylightShafts = SKYLIGHTS.map((sk) => ({
    x: sk.x, y: sk.yApex + 2, z: sk.z,
    s: sk.radius * 0.24, lenScale: (sk.yApex - sk.yFloor + 4) / 70, boost: 2.4,
  }));

  // Cave mouth & interior bubble cracks
  const caveBubbles = [];
  caveCurves.forEach((cc) => {
    for (const u of [0.08, 0.5, 0.86]) {
      const p = cc.curve.getPointAt(u);
      caveBubbles.push({ x: p.x + 3, y: p.y + 0.5, z: p.z - 2, spread: 2.2, height: 14 });
    }
  });

  function update(t) {
    if (skylightUniforms) skylightUniforms.uPhase.value = (t / 24) * Math.PI * 2;
    station.update(t);
    monoliths.update(t);
  }

  return {
    skylightShafts,
    bubbleEmitters: [...station.bubbleEmitters, ...vents.bubbleEmitters, ...caveBubbles],
    ventPlumeUniforms: vents.uniforms,
    update,
  };
}
