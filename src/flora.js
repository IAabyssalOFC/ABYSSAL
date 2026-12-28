import * as THREE from 'three';
import {
  mulberry32, paintGeometry, setGlowAttr, mergeParts, limbBetween,
  applyOceanShader, ChunkedInstances, composeMatrix, noise3, fbm2, clamp, lerp, smoothstep,
} from './core.js';
import { getFloorHeight, queryCave, caveCurves, trenchCenterX, SKYLIGHTS, isClearOfExclusions } from './layout.js';

const V3 = THREE.Vector3;

// ---------------------------------------------------------------------------
// Procedural coral / sponge / plant archetype geometries
// ---------------------------------------------------------------------------
function makeStaghorn(seed) {
  const rng = mulberry32(seed);
  const parts = [];
  const maxH = 3.4;
  const aoColor = (x, y, z, c) => {
    const t = clamp(y / maxH, 0, 1);
    const v = 0.58 + 0.44 * Math.pow(t, 0.75);
    c.setRGB(v, v * 0.97, v * 0.97);
  };
  function branch(start, dir, len, r, depth) {
    const end = start.clone().addScaledVector(dir, len);
    parts.push(limbBetween(start, end, r, r * 0.5, 4, aoColor));
    if (depth <= 0) return;
    const kids = depth === 2 ? 3 : 2;
    for (let i = 0; i < kids; i++) {
      const a = (i / kids) * Math.PI * 2 + rng() * 0.9;
      const spread = 0.52 + rng() * 0.42;
      const nd = dir.clone().add(new V3(Math.cos(a) * spread, 0.32, Math.sin(a) * spread)).normalize();
      const origin = start.clone().lerp(end, 0.6 + rng() * 0.38);
      branch(origin, nd, len * (0.6 + rng() * 0.16), r * 0.6, depth - 1);
    }
  }
  for (let s = 0; s < 5; s++) {
    const a = (s / 5) * Math.PI * 2 + rng() * 0.5;
    const dir = new V3(Math.cos(a) * 0.58, 1, Math.sin(a) * 0.58).normalize();
    branch(new V3(Math.cos(a) * 0.2, -0.12, Math.sin(a) * 0.2), dir, 1.25 + rng() * 0.4, 0.12, 2);
  }
  return mergeParts(parts);
}

function makeBrainCoral() {
  const g = new THREE.SphereGeometry(1.25, 18, 12);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    y *= 0.68;
    if (y < -0.1) y *= 0.4; // flat bottom
    const bump = 1 + 0.1 * noise3(x * 1.8, y * 1.8, z * 1.8);
    x *= bump; z *= bump; y *= bump;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  paintGeometry(g, (x, y, z, c) => {
    const groove = 0.5 + 0.5 * Math.sin(x * 13 + Math.sin(z * 9 + y * 6) * 3.2);
    const v = 0.52 + 0.48 * groove;
    c.setRGB(v, v * 0.97, v * 0.94);
  });
  return g.toNonIndexed();
}

function makePlateCoral() {
  const rng = mulberry32(31415);
  const parts = [];
  const tiers = [
    { r: 1.75, y: 0.35, ox: 0, oz: 0 },
    { r: 1.25, y: 0.85, ox: 0.3, oz: -0.2 },
    { r: 0.85, y: 1.28, ox: -0.15, oz: 0.25 },
  ];
  tiers.forEach((t, ti) => {
    const seg = 14;
    const posArr = [];
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const r0 = t.r * (0.85 + 0.25 * rng()), r1 = t.r * (0.85 + 0.25 * rng());
      const y0 = t.y + Math.sin(a0 * 3) * 0.06, y1 = t.y + Math.sin(a1 * 3) * 0.06;
      // top fan triangle
      posArr.push(t.ox, t.y + 0.08, t.oz, t.ox + Math.cos(a1) * r1, y1, t.oz + Math.sin(a1) * r1, t.ox + Math.cos(a0) * r0, y0, t.oz + Math.sin(a0) * r0);
      // underside fan
      posArr.push(t.ox, t.y - 0.12, t.oz, t.ox + Math.cos(a0) * r0, y0 - 0.12, t.oz + Math.sin(a0) * r0, t.ox + Math.cos(a1) * r1, y1 - 0.12, t.oz + Math.sin(a1) * r1);
      // rim quad (2 tris)
      posArr.push(
        t.ox + Math.cos(a0) * r0, y0, t.oz + Math.sin(a0) * r0,
        t.ox + Math.cos(a1) * r1, y1, t.oz + Math.sin(a1) * r1,
        t.ox + Math.cos(a0) * r0, y0 - 0.12, t.oz + Math.sin(a0) * r0,
        t.ox + Math.cos(a1) * r1, y1, t.oz + Math.sin(a1) * r1,
        t.ox + Math.cos(a1) * r1, y1 - 0.12, t.oz + Math.sin(a1) * r1,
        t.ox + Math.cos(a0) * r0, y0 - 0.12, t.oz + Math.sin(a0) * r0
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
    g.computeVertexNormals();
    paintGeometry(g, (x, y, z, c) => {
      const rr = Math.hypot(x - t.ox, z - t.oz) / t.r;
      const v = 0.6 + 0.4 * rr - ti * 0.06;
      c.setRGB(v, v, v);
    });
    parts.push(g);
  });
  return mergeParts(parts);
}

function makeSeaFan() {
  const parts = [];
  // Short holdfast stem
  const stem = new THREE.CylinderGeometry(0.045, 0.075, 0.42, 5, 1, false);
  stem.translate(0, 0.2, 0);
  paintGeometry(stem, 0x6d4b4b);
  setGlowAttr(stem, 0.05);
  parts.push(stem.toNonIndexed());
  stem.dispose();

  // Three overlapping ruffled fan blades tilted toward the light
  const blades = [
    { yaw: 0, pitch: -0.28, s: 1.0 },
    { yaw: 0.52, pitch: -0.18, s: 0.78 },
    { yaw: -0.5, pitch: -0.2, s: 0.82 },
  ];
  for (const b of blades) {
    const R = 2.15, halfAng = 1.08, aSeg = 20, rSeg = 5;
    const posArr = [], colArr = [];
    const vert = (ir, ia) => {
      const tr = ir / rSeg, ta = ia / aSeg;
      const ang = (ta * 2 - 1) * halfAng;
      const lobe = 1 + 0.1 * Math.sin(ang * 13) + 0.06 * Math.sin(ang * 23);
      const r = Math.pow(tr, 0.85) * R * lobe;
      const x = Math.sin(ang) * r;
      const y = Math.cos(ang) * r + 0.36;
      const z = tr * tr * 0.85 + Math.sin(ang * 7 + tr * 4) * 0.08 * tr;
      return [x, y, z];
    };
    const pushV = (p, shade) => { posArr.push(p[0], p[1], p[2]); colArr.push(shade, shade, shade); };
    for (let ir = 0; ir < rSeg; ir++) {
      for (let ia = 0; ia < aSeg; ia++) {
        const p00 = vert(ir, ia), p10 = vert(ir + 1, ia), p01 = vert(ir, ia + 1), p11 = vert(ir + 1, ia + 1);
        const s0 = 0.72 + (ir / rSeg) * 0.32, s1 = 0.72 + ((ir + 1) / rSeg) * 0.32;
        pushV(p00, s0); pushV(p01, s0); pushV(p10, s1);
        pushV(p10, s1); pushV(p01, s0); pushV(p11, s1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colArr), 3));
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(b.pitch, b.yaw, 0, 'YXZ'));
    m.scale(new V3(b.s, b.s, b.s));
    g.applyMatrix4(m);
    g.computeVertexNormals();
    setGlowAttr(g, 0.32);
    parts.push(g);
  }
  return mergeParts(parts, true);
}

function makeTubeSponge() {
  const rng = mulberry32(9911);
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng() * 0.7;
    const dist = i === 0 ? 0 : 0.38 + rng() * 0.22;
    const h = 1.4 + rng() * 1.3;
    const rTop = 0.3 + rng() * 0.14;
    const rBot = rTop * 0.48;
    const ox = Math.cos(a) * dist, oz = Math.sin(a) * dist;
    const outer = new THREE.CylinderGeometry(rTop * 1.3, rBot, h, 9, 4, true);
    const pos = outer.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const px = pos.getX(v), py = pos.getY(v), pz = pos.getZ(v);
      const t = clamp((py + h / 2) / h, 0, 1);
      const flare = 1 + 0.28 * Math.pow(t, 4) + 0.07 * Math.sin(Math.atan2(pz, px) * 5 + i);
      pos.setXYZ(v, px * flare + t * t * 0.12, py, pz * flare);
    }
    outer.translate(ox, h / 2 - 0.1, oz);
    outer.rotateZ((rng() - 0.5) * 0.14);
    paintGeometry(outer, (x, y, z, c) => {
      const v = 0.45 + 0.55 * clamp(y / h, 0, 1);
      c.setRGB(v, v * 0.92, v * 0.96);
    });
    parts.push(outer);
    const innerCap = new THREE.CircleGeometry(rTop * 1.1, 9);
    innerCap.rotateX(-Math.PI / 2);
    innerCap.translate(ox, h - 0.28, oz);
    paintGeometry(innerCap, 0x160d1c);
    parts.push(innerCap);
  }
  return mergeParts(parts, true);
}

function makeAnemone(glowTips = true) {
  const rng = mulberry32(glowTips ? 4401 : 4402);
  const parts = [];
  const base = new THREE.CylinderGeometry(0.42, 0.55, 0.45, 8, 1, false);
  base.translate(0, 0.2, 0);
  paintGeometry(base, 0x777777);
  setGlowAttr(base, 0);
  parts.push(base);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + rng() * 0.2;
    const tilt = 0.45 + (i % 3) * 0.22 + rng() * 0.15;
    const start = new V3(Math.cos(a) * 0.2, 0.4, Math.sin(a) * 0.2);
    const end = new V3(Math.cos(a) * Math.sin(tilt) * 0.95, 0.4 + Math.cos(tilt) * 0.95, Math.sin(a) * Math.sin(tilt) * 0.95);
    const t = limbBetween(start, end, 0.055, 0.025, 4, 0xffffff);
    setGlowAttr(t, glowTips ? (x, y) => (y > 0.85 ? 1.0 : 0.2) : 0);
    parts.push(t);
  }
  return mergeParts(parts, true);
}

function makeGlowStalks() {
  const rng = mulberry32(88012);
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.4;
    const lean = 0.25 + rng() * 0.45;
    const h = 1.1 + rng() * 1.7;
    const sx = Math.cos(a), sz = Math.sin(a);
    const p0 = new V3(sx * 0.14, -0.05, sz * 0.14);
    const p1 = new V3(sx * (0.14 + Math.sin(lean) * h), h * 0.55, sz * (0.14 + Math.sin(lean) * h));
    const p2 = new V3(sx * (0.14 + Math.sin(lean) * h * 1.35), h, sz * (0.14 + Math.sin(lean) * h * 1.35));
    const s1 = limbBetween(p0, p1, 0.04, 0.032, 4, 0x9999aa);
    setGlowAttr(s1, 0.32);
    const s2 = limbBetween(p1, p2, 0.032, 0.025, 4, 0xbbbbcc);
    setGlowAttr(s2, 0.5);
    parts.push(s1, s2);
    const bulb = new THREE.SphereGeometry(0.1 + rng() * 0.03, 8, 6);
    bulb.scale(1, 1.3, 1);
    bulb.translate(p2.x, p2.y, p2.z);
    paintGeometry(bulb, 0xd8d8d8);
    setGlowAttr(bulb, 0.85);
    parts.push(bulb);
  }
  return mergeParts(parts, true);
}

export function makeCrystalCluster() {
  const rng = mulberry32(7719);
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.4;
    const tilt = i === 0 ? 0.08 : 0.25 + rng() * 0.5;
    const h = i === 0 ? 2.5 : 1.2 + rng() * 1.3;
    const r = 0.24 + rng() * 0.12;
    const cg = new THREE.CylinderGeometry(r * 0.48, r, h, 6, 1, false);
    cg.translate(0, h / 2, 0);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(Math.sin(a) * tilt, a, Math.cos(a) * tilt));
    m.setPosition(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28);
    cg.applyMatrix4(m);
    paintGeometry(cg, (x, y, z, c) => {
      const v = 0.5 + 0.5 * clamp(y / h, 0, 1);
      c.setRGB(v * 0.85, v * 0.95, v);
    });
    setGlowAttr(cg, (x, y) => 0.15 + 0.65 * clamp(y / h, 0, 1));
    parts.push(cg);
  }
  return mergeParts(parts, true);
}

function makeKelpClump() {
  const rng = mulberry32(55190);
  const parts = [];
  const blades = 7;
  const H = 14;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + rng() * 0.5;
    const h = H * (0.72 + rng() * 0.38);
    const segs = 9;
    const ox = Math.cos(a) * 0.5, oz = Math.sin(a) * 0.5;
    const dirX = Math.cos(a), dirZ = Math.sin(a);
    const posArr = [];
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const w0 = 0.28 * Math.sin(Math.PI * clamp(t0 * 0.85 + 0.15, 0.05, 0.98));
      const w1 = 0.28 * Math.sin(Math.PI * clamp(t1 * 0.85 + 0.15, 0.05, 0.98));
      const cx0 = ox + dirX * t0 * t0 * 2.2, cz0 = oz + dirZ * t0 * t0 * 2.2, y0 = t0 * h;
      const cx1 = ox + dirX * t1 * t1 * 2.2, cz1 = oz + dirZ * t1 * t1 * 2.2, y1 = t1 * h;
      // Ribbon width axis perpendicular to outward dir, twisted slightly
      const tw = a + t0 * 1.8;
      const wx0 = -Math.sin(tw) * w0, wz0 = Math.cos(tw) * w0;
      const tw1 = a + t1 * 1.8;
      const wx1 = -Math.sin(tw1) * w1, wz1 = Math.cos(tw1) * w1;
      posArr.push(
        cx0 - wx0, y0, cz0 - wz0, cx1 - wx1, y1, cz1 - wz1, cx0 + wx0, y0, cz0 + wz0,
        cx0 + wx0, y0, cz0 + wz0, cx1 - wx1, y1, cz1 - wz1, cx1 + wx1, y1, cz1 + wz1
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
    g.computeVertexNormals();
    paintGeometry(g, (x, y, z, c) => {
      const t = clamp(y / H, 0, 1);
      // Golden-green tips, darker holdfast
      c.setRGB(lerp(0.38, 1.0, t), lerp(0.42, 1.0, t), lerp(0.3, 0.75, t));
    });
    setGlowAttr(g, (x, y) => Math.pow(clamp(y / H, 0, 1), 3.0) * 0.95);
    parts.push(g);
  }
  return mergeParts(parts, true);
}

// ---------------------------------------------------------------------------
// Placement helpers
// ---------------------------------------------------------------------------
function slopeAt(x, z, y) {
  const dx = (getFloorHeight(x + 1.5, z) - y) / 1.5;
  const dz = (getFloorHeight(x, z + 1.5) - y) / 1.5;
  return Math.hypot(dx, dz);
}

// ---------------------------------------------------------------------------
// Bioluminescent halo sprites (one draw call, additive soft glows)
// ---------------------------------------------------------------------------
function createGlowHalos(scene, halos) {
  const n = halos.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  halos.forEach((h, i) => {
    pos[i * 3] = h.x; pos[i * 3 + 1] = h.y; pos[i * 3 + 2] = h.z;
    col[i * 3] = h.color.r; col[i * 3 + 1] = h.color.g; col[i * 3 + 2] = h.color.b;
    size[i] = h.size;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const uniforms = { uPhase: { value: 0 }, uPixelRatio: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSize;
      uniform float uPhase;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vFade;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float d = max(-mv.z, 0.5);
        gl_PointSize = clamp((aSize * 170.0 / d) * uPixelRatio, 1.0, 42.0 * uPixelRatio);
        float pulse = 0.82 + 0.18 * sin(uPhase * 6.0 + position.x * 0.7);
        vFade = pulse * (1.0 - smoothstep(65.0, 145.0, d)) * smoothstep(5.0, 14.0, d);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vFade;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float glow = pow(max(1.0 - r, 0.0), 2.6);
        if (glow * vFade < 0.004) discard;
        gl_FragColor = vec4(vColor, glow * vFade * 0.17);
      }
    `,
    vertexColors: true,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return { points: pts, uniforms };
}

// ---------------------------------------------------------------------------
// Main flora builder
// ---------------------------------------------------------------------------
export function createFlora(scene) {
  const rng = mulberry32(202604);
  const chunked = []; // for quality scaling

  // Shared materials
  const coralMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 }), { caustics: 0.85 });
  const fanMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }), { caustics: 0.8, glow: 0.7, sway: 0.12, swayHeight: 3.2 });
  const spongeMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), { caustics: 1.0 });
  const anemoneMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 }), { caustics: 0.9, glow: 1.05, glowPulse: 0.18 });
  const glowPlantMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, color: 0xffffff }), { caustics: 0.3, glow: 1.75, glowPulse: 0.22 });
  const crystalMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.1, flatShading: true }), { caustics: 0.15, glow: 0.62, glowPulse: 0.1 });
  const kelpMat = applyOceanShader(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, side: THREE.DoubleSide }), { caustics: 0.85, glow: 0.85, sway: 1.15, swayHeight: 14 });

  const palettes = {
    shallowCoral: [0xff3d7f, 0xff7a2e, 0xffc62e, 0xc33dff, 0x1fd1b8, 0xff5040, 0xe846b8, 0x5ad650].map((h) => new THREE.Color(h)),
    fan: [0xff5c8a, 0xff9c42, 0xc45cff, 0xffcf5c, 0xff5d68].map((h) => new THREE.Color(h)),
    sponge: [0xc98a4b, 0x9e6bb8, 0xd99a52, 0xb8566e, 0x6fa89e].map((h) => new THREE.Color(h)),
    kelp: [0x2f9e6e, 0x43b581, 0x64b45c, 0x239b7a, 0x86a94a].map((h) => new THREE.Color(h)),
    bioGlow: [0x2ef4ff, 0x3f8cff, 0xb04dff, 0xff45d4, 0x39ffc2, 0x78ff6b].map((h) => new THREE.Color(h)),
    crystal: [0x0fb8d4, 0x3b62ff, 0x8b2ef0, 0x0fd9b0].map((h) => new THREE.Color(h)),
    deepGlow: [0x2ee8ff, 0x1f7bff, 0x8a3dff, 0x35ffcc].map((h) => new THREE.Color(h)),
  };

  function scatter(count, tryFn) {
    const transforms = [], colors = [];
    let attempts = 0;
    while (transforms.length < count && attempts < count * 16) {
      attempts++;
      const r = tryFn(transforms.length);
      if (r) { transforms.push(r.m); colors.push(r.c); }
    }
    return { transforms, colors };
  }

  // 1. Staghorn thickets on shallow reef
  {
    const { transforms, colors } = scatter(560, () => {
      const a = rng() * Math.PI * 2, rad = 12 + Math.pow(rng(), 0.75) * 265;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = getFloorHeight(x, z);
      if (y < -36 || y > -7) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.2) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.5) return null;
      if (Math.hypot(x + 165, z + 125) < 55 && rng() < 0.6) return null;
      const s = 0.8 + rng() * 1.1;
      const m = composeMatrix(x, y - 0.2, z, (rng() - 0.5) * 0.12, rng() * 6.28, (rng() - 0.5) * 0.12, s, s * (0.85 + rng() * 0.4), s);
      const col = palettes.shallowCoral[Math.floor(rng() * palettes.shallowCoral.length)].clone().multiplyScalar(0.85 + rng() * 0.3);
      return { m, c: col };
    });
    chunked.push(new ChunkedInstances(scene, makeStaghorn(101), coralMat, transforms, colors, 150, { castShadow: false }));
  }

  // 2. Brain / boulder corals
  {
    const { transforms, colors } = scatter(175, () => {
      const a = rng() * Math.PI * 2, rad = 10 + Math.pow(rng(), 0.8) * 250;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = getFloorHeight(x, z);
      if (y < -42) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.15) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.42) return null;
      const s = 0.8 + rng() * 1.7;
      return {
        m: composeMatrix(x, y - 0.25 * s, z, 0, rng() * 6.28, 0, s, s * (0.8 + rng() * 0.3), s),
        c: palettes.shallowCoral[Math.floor(rng() * palettes.shallowCoral.length)],
      };
    });
    chunked.push(new ChunkedInstances(scene, makeBrainCoral(), coralMat, transforms, colors, 170));
  }

  // 3. Table / plate corals (also colonize ruins!)
  {
    const { transforms, colors } = scatter(235, () => {
      const ruinsBias = rng() < 0.28;
      const x = ruinsBias ? -165 + (rng() - 0.5) * 140 : (rng() - 0.5) * 500;
      const z = ruinsBias ? -125 + (rng() - 0.5) * 140 : (rng() - 0.5) * 500;
      const y = getFloorHeight(x, z);
      if (y < -46 || y > -8) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.15) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.4) return null;
      const s = 0.8 + rng() * 1.5;
      return { m: composeMatrix(x, y - 0.1, z, (rng() - 0.5) * 0.12, rng() * 6.28, (rng() - 0.5) * 0.12, s, s, s), c: palettes.fan[Math.floor(rng() * palettes.fan.length)] };
    });
    chunked.push(new ChunkedInstances(scene, makePlateCoral(), coralMat, transforms, colors, 170));
  }

  // 4. Sea fans (DoubleSide swaying)
  {
    const { transforms, colors } = scatter(300, () => {
      const a = rng() * Math.PI * 2, rad = 14 + rng() * 330;
      const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      const y = getFloorHeight(x, z);
      if (y < -58 || y > -12) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.15) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.55) return null;
      const s = 0.8 + rng() * 1.6;
      return { m: composeMatrix(x, y - 0.1, z, 0, rng() * 6.28, 0, s, s, s), c: palettes.fan[Math.floor(rng() * palettes.fan.length)] };
    });
    chunked.push(new ChunkedInstances(scene, makeSeaFan(), fanMat, transforms, colors, 180));
  }

  // 5. Tube sponges (shallow + around facility + glow edges)
  {
    const { transforms, colors } = scatter(195, () => {
      const stationBias = rng() < 0.3;
      const x = stationBias ? 176 + (rng() - 0.5) * 120 : (rng() - 0.5) * 520;
      const z = stationBias ? -102 + (rng() - 0.5) * 120 : (rng() - 0.5) * 520;
      const y = getFloorHeight(x, z);
      if (y < -72) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.1) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.45) return null;
      const s = 0.85 + rng() * 1.5;
      return { m: composeMatrix(x, y - 0.1, z, 0, rng() * 6.28, 0, s, s, s), c: palettes.sponge[Math.floor(rng() * palettes.sponge.length)] };
    });
    chunked.push(new ChunkedInstances(scene, makeTubeSponge(), spongeMat, transforms, colors, 180));
  }

  // 6. Fluorescent anemones (shallow tips glow softly, twilight ones glow bright)
  {
    const { transforms, colors } = scatter(420, () => {
      const inGlowBed = rng() < 0.5;
      const a = rng() * Math.PI * 2, rad = 10 + rng() * 290;
      const x = inGlowBed ? -48 + (rng() + rng() - 1) * 90 : Math.cos(a) * rad;
      const z = inGlowBed ? 164 + (rng() + rng() - 1) * 90 : Math.sin(a) * rad;
      const y = getFloorHeight(x, z);
      if (y < -55) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.15) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.4) return null;
      const s = (inGlowBed ? 1.15 : 0.8) + rng() * (inGlowBed ? 1.4 : 1.3);
      const col = (inGlowBed || y < -30 ? palettes.bioGlow : palettes.shallowCoral)[Math.floor(rng() * 6)].clone();
      return { m: composeMatrix(x, y - 0.08, z, 0, rng() * 6.28, 0, s, s, s), c: col };
    });
    chunked.push(new ChunkedInstances(scene, makeAnemone(true), anemoneMat, transforms, colors, 170));
  }

  // 7. Bioluminescent bulb stalks — dense in Glow Gardens, trench walls, cave rims
  const haloList = [];
  {
    const { transforms, colors } = scatter(780, (i) => {
      let x, z;
      const bucket = i % 10;
      if (bucket < 6) {
        // Glow Gardens cluster (with patchy density noise so it forms natural beds)
        x = -48 + (rng() + rng() - 1) * 98;
        z = 164 + (rng() + rng() - 1) * 98;
        if (fbm2(x * 0.03, z * 0.03, 2) < -0.08) return null;
      } else if (bucket < 8) {
        // Along trench walls & rims
        const zc = -300 + rng() * 620;
        const side = rng() < 0.5 ? -1 : 1;
        x = trenchCenterX(zc) + side * (48 + rng() * 62);
        z = zc;
      } else {
        // Cave mouths & scattered deep twilight pockets
        const u = 0.04 + rng() * 0.92;
        const cv = caveCurves[i % caveCurves.length].curve;
        const p = cv.getPointAt(u);
        const t = cv.getTangentAt(u);
        const side = rng() < 0.5 ? -1 : 1;
        x = p.x + (-t.z) * side * (3.5 + rng() * 5);
        z = p.z + t.x * side * (3.5 + rng() * 5);
      }
      const y = getFloorHeight(x, z);
      if (!isClearOfExclusions(x, z)) return null;
      const s = 0.9 + rng() * 1.25;
      const pal = y < -70 ? palettes.deepGlow : palettes.bioGlow;
      const col = pal[Math.floor(rng() * pal.length)].clone();
      if (rng() < 0.5) haloList.push({ x, y: y + s * 1.3, z, color: col, size: 1.8 + s * 0.85 });
      return { m: composeMatrix(x, y - 0.05, z, 0, rng() * 6.28, 0, s, s, s), c: col };
    });
    chunked.push(new ChunkedInstances(scene, makeGlowStalks(), glowPlantMat, transforms, colors, 160));
  }

  // 8. Glowing cave crystals along cave walls & cavern floors
  {
    const { transforms, colors } = scatter(230, (i) => {
      const ci = i % caveCurves.length;
      const cv = caveCurves[ci].curve;
      const u = 0.06 + rng() * 0.88;
      const p = cv.getPointAt(u);
      const t = cv.getTangentAt(u);
      const side = rng() < 0.5 ? -1 : 1;
      // Find local radius near u
      const sampleQ = queryCave(p.x, p.z);
      const r = sampleQ ? sampleQ.r : 13;
      const off = side * r * (0.42 + rng() * 0.36);
      const x = p.x + (-t.z) * off;
      const z = p.z + t.x * off;
      const fy = getFloorHeight(x, z);
      if (!isClearOfExclusions(x, z)) return null;
      const s = 0.8 + rng() * 1.5;
      if (rng() < 0.42) {
        const col = palettes.crystal[Math.floor(rng() * palettes.crystal.length)].clone();
        haloList.push({ x, y: fy + s, z, color: col, size: 2.0 + s * 1.0 });
      }
      const tilt = (rng() - 0.5) * 0.35 - side * 0.25;
      return {
        m: composeMatrix(x, fy - 0.15, z, 0, rng() * 6.28, tilt, s, s * (0.9 + rng() * 0.6), s),
        c: palettes.crystal[Math.floor(rng() * palettes.crystal.length)].clone(),
      };
    });
    chunked.push(new ChunkedInstances(scene, makeCrystalCluster(), crystalMat, transforms, colors, 120));
  }

  // 9. Giant swaying kelp forests (Luminous Gardens & twilight fringe)
  {
    const { transforms, colors } = scatter(390, () => {
      const clump = rng() < 0.72;
      const x = clump ? -58 + (rng() - 0.5) * 230 : (rng() - 0.5) * 560;
      const z = clump ? 172 + (rng() - 0.5) * 230 : (rng() - 0.5) * 560;
      const y = getFloorHeight(x, z);
      if (y < -62 || y > -20) return null;
      const c = queryCave(x, z);
      if (c && c.dist < c.r * 1.3) return null;
      if (!isClearOfExclusions(x, z) || slopeAt(x, z, y) > 0.36) return null;
      if (Math.hypot(x - 176, z + 102) < 70) return null;
      const s = 0.72 + rng() * 0.75;
      return { m: composeMatrix(x, y - 0.3, z, 0, rng() * 6.28, 0, s, s * (0.85 + rng() * 0.4), s), c: palettes.kelp[Math.floor(rng() * palettes.kelp.length)] };
    });
    chunked.push(new ChunkedInstances(scene, makeKelpClump(), kelpMat, transforms, colors, 190));
  }

  const halos = createGlowHalos(scene, haloList);

  return {
    chunked,
    halos,
    setRatio(r) { chunked.forEach((c) => c.setRatio(r)); },
  };
}

// ---------------------------------------------------------------------------
// Jellyfish bloom (instanced pulsing bells + trailing tentacles, additive glow)
// ---------------------------------------------------------------------------
export function createJellyfish(scene) {
  const parts = [];
  const bell = new THREE.SphereGeometry(1.2, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const bPos = bell.attributes.position;
  const bGlow = new Float32Array(bPos.count);
  for (let i = 0; i < bPos.count; i++) {
    const y = bPos.getY(i);
    // brighter rim (low y) and apex dome, softer mid-body
    bGlow[i] = y < 0.35 ? 1.0 : 0.42;
  }
  bell.setAttribute('aGlow', new THREE.BufferAttribute(bGlow, 1));
  parts.push(bell);

  for (let t = 0; t < 8; t++) {
    const a = (t / 8) * Math.PI * 2;
    const r = t % 2 === 0 ? 0.85 : 0.45;
    const ox = Math.cos(a) * r, oz = Math.sin(a) * r;
    const len = t % 2 === 0 ? 3.4 : 2.5;
    const w = 0.045;
    const arr = [];
    const segs = 5;
    for (let s = 0; s < segs; s++) {
      const y0 = -s / segs * len, y1 = -(s + 1) / segs * len;
      arr.push(ox - w, y0, oz, ox - w, y1, oz, ox + w, y0, oz);
      arr.push(ox + w, y0, oz, ox - w, y1, oz, ox + w, y1, oz);
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
    tg.computeVertexNormals();
    setGlowAttr(tg, 0.8);
    parts.push(tg);
  }
  // Manual merge preserving aGlow (all non-indexed or toNonIndexed)
  const nonIdx = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  let total = 0;
  nonIdx.forEach((g) => { total += g.attributes.position.count; });
  const pos = new Float32Array(total * 3);
  const glow = new Float32Array(total);
  let o = 0;
  nonIdx.forEach((g) => {
    pos.set(g.attributes.position.array, o * 3);
    glow.set(g.attributes.aGlow.array, o);
    o += g.attributes.position.count;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uPhase: { value: 0 },
      uFogColor: { value: new THREE.Color(0x0a4c64) },
      uFogDensity: { value: 0.009 },
    },
    vertexShader: /* glsl */ `
      attribute float aGlow;
      uniform float uPhase;
      varying float vGlow;
      varying vec3 vColor;
      varying float vDist;
      varying float vRim;
      void main() {
        float seed = instanceMatrix[3][0] * 0.37 + instanceMatrix[3][2] * 0.53;
        float pulse = sin(uPhase * 8.0 + seed);
        vec3 p = position;
        float radial = 1.0 + pulse * 0.16 * clamp((p.y + 1.2) / 2.4, 0.0, 1.0);
        p.x *= radial;
        p.z *= radial;
        if (p.y < 0.0) {
          float t = -p.y / 3.4;
          p.x += sin(uPhase * 8.0 + seed + t * 5.0) * t * 0.35;
          p.z += cos(uPhase * 6.0 + seed + t * 4.0) * t * 0.35;
          p.y *= 1.0 - pulse * 0.08;
        }
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vec4 mv = viewMatrix * wp;
        vDist = -mv.z;
        vGlow = aGlow;
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(0.3, 0.9, 1.0);
        #endif
        vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vRim = 1.0 - abs(dot(n, normalize(cameraPosition - wp.xyz)));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPhase;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying float vGlow;
      varying vec3 vColor;
      varying float vDist;
      varying float vRim;
      void main() {
        float intensity = vGlow * (0.85 + vRim * 1.15) * (0.85 + 0.15 * sin(uPhase * 8.0));
        float fogF = exp(-pow(vDist * uFogDensity * 0.85, 2.0));
        float nearFade = smoothstep(1.2, 4.5, vDist);
        gl_FragColor = vec4(vColor * intensity, intensity * fogF * nearFade * 0.85);
      }
    `,
  });

  const rng = mulberry32(33119);
  const COUNT = 88;
  const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
  mesh.frustumCulled = false;
  const items = [];
  const cols = [0x42f5ff, 0xb366ff, 0xff5cd6, 0x5bffcb, 0x6fa8ff];
  for (let i = 0; i < COUNT; i++) {
    let cx, cz, cy, s;
    if (i < 48) {
      // Glow Gardens bloom
      cx = -46 + (rng() - 0.5) * 130;
      cz = 164 + (rng() - 0.5) * 130;
      cy = getFloorHeight(cx, cz) + 5 + rng() * 11;
      s = 0.65 + rng() * 0.8;
    } else if (i < 68) {
      // Deep trench drifters
      cz = -220 + rng() * 420;
      cx = trenchCenterX(cz) + (rng() - 0.5) * 110;
      cy = -85 - rng() * 95;
      s = 1.0 + rng() * 1.2;
    } else {
      // Cave grotto glow-jellies (few, small)
      const cv = caveCurves[i % caveCurves.length].curve;
      const p = cv.getPointAt(0.2 + rng() * 0.6);
      cx = p.x + (rng() - 0.5) * 8;
      cz = p.z + (rng() - 0.5) * 8;
      cy = p.y + 0.6 + rng() * 2.6;
      s = 0.28 + rng() * 0.24;
    }
    const caveBound = i >= 68;
    items.push({ cx, cy, cz, s, phase: rng() * 6.28, rx: caveBound ? 1.6 + rng() * 1.4 : 3 + rng() * 7, rz: caveBound ? 1.6 + rng() * 1.4 : 3 + rng() * 7, ry: caveBound ? 0.6 + rng() * 0.6 : 1.5 + rng() * 3 });
    mesh.setColorAt(i, new THREE.Color(cols[i % cols.length]));
  }
  mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3(), sc = new THREE.Vector3();
  function update(t) {
    const ph = (t / 24) * Math.PI * 2;
    for (let i = 0; i < COUNT; i++) {
      const it = items[i];
      const x = it.cx + Math.sin(ph + it.phase) * it.rx;
      const z = it.cz + Math.cos(ph + it.phase * 1.3) * it.rz;
      const y = it.cy + Math.sin(ph * 2 + it.phase) * it.ry;
      e.set(Math.sin(ph + it.phase) * 0.18, it.phase + ph * 0.5, Math.cos(ph + it.phase) * 0.18);
      q.setFromEuler(e);
      v.set(x, y, z);
      sc.setScalar(it.s);
      m4.compose(v, q, sc);
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  update(0);

  return { mesh, uniforms: mat.uniforms, update };
}

// ---------------------------------------------------------------------------
// Fish schools: one InstancedMesh, deterministic analytic swim paths of t
// ---------------------------------------------------------------------------
function makeFishGeo() {
  // Low-poly streamlined body + tail fin along Z (nose at +Z)
  const verts = [
    // top ridge & belly ridge body triangles (4-sided elongated octa body)
  ];
  const nose = [0, 0, 0.65], tailBase = [0, 0, -0.5];
  const top = [0, 0.22, 0.05], bot = [0, -0.2, 0.05], left = [-0.13, 0, 0.05], right = [0.13, 0, 0.05];
  const tris = [
    nose, top, left, nose, right, top, nose, bot, right, nose, left, bot,
    tailBase, left, top, tailBase, top, right, tailBase, right, bot, tailBase, bot, left,
  ];
  for (const p of tris) verts.push(...p);
  // Tail fin (two triangles)
  verts.push(0, 0, -0.42, 0, 0.3, -0.88, 0, 0, -0.78);
  verts.push(0, 0, -0.42, 0, 0, -0.78, 0, -0.3, -0.88);
  // Dorsal fin
  verts.push(0, 0.2, 0.22, 0, 0.36, -0.18, 0, 0.18, -0.26);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  geo.computeVertexNormals();
  paintGeometry(geo, (x, y, z, c) => {
    const v = y > 0.05 ? 1.0 : y < -0.05 ? 0.75 : 0.92;
    c.setRGB(v, v, v);
  });
  return geo;
}

export function createFishSchools(scene) {
  const geo = makeFishGeo();
  // Tail wag in vertex shader via onBeforeCompile on standard material
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.35, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPhase = { value: 0 };
    mat.userData.shader = shader;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uPhase;')
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        float tailW = clamp((-position.z + 0.1) / 0.95, 0.0, 1.0);
        float fSeed = instanceMatrix[3][0] * 0.7 + instanceMatrix[3][2] * 0.4;
        transformed.x += sin(uPhase * 96.0 + fSeed) * tailW * tailW * 0.26;
      `);
  };

  const SCHOOL_DEFS = [
    { cx: 15, cz: 8, y: -11, rx: 48, rz: 38, n: 85, speed: 1, spread: 6.5, col: 0xffd23f },
    { cx: -40, cz: -35, y: -14, rx: 55, rz: 40, n: 70, speed: -1, spread: 7.5, col: 0x3fa9ff },
    { cx: 45, cz: -75, y: -12, rx: 42, rz: 36, n: 65, speed: 1, spread: 5.5, col: 0xff7b3a },
    { cx: -165, cz: -125, y: -38, rx: 52, rz: 42, n: 55, speed: 1, spread: 6, col: 0xb8ecff },
    { cx: 176, cz: -102, y: -48, rx: 46, rz: 40, n: 50, speed: -1, spread: 7, col: 0x5ff2c8 },
    { cx: -55, cz: 172, y: -30, rx: 44, rz: 44, n: 45, speed: 1, spread: 8, col: 0x78d9ff },
    { cx: 270, cz: -20, y: -95, rx: 38, rz: 45, n: 30, speed: -1, spread: 10, col: 0x4c86a8 },
  ];
  const TOTAL = SCHOOL_DEFS.reduce((s, d) => s + d.n, 0);
  const mesh = new THREE.InstancedMesh(geo, mat, TOTAL);
  mesh.frustumCulled = false;

  const rng = mulberry32(60606);
  const fish = [];
  let idx = 0;
  SCHOOL_DEFS.forEach((s, si) => {
    for (let i = 0; i < s.n; i++) {
      fish.push({
        school: si,
        ox: (rng() - 0.5) * s.spread * 2,
        oy: (rng() - 0.5) * s.spread * 0.75,
        oz: (rng() - 0.5) * s.spread * 2,
        ph: rng() * 6.28,
        scale: 0.55 + rng() * 0.6,
      });
      const c = new THREE.Color(s.col).multiplyScalar(0.85 + rng() * 0.3);
      mesh.setColorAt(idx++, c);
    }
  });
  mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  function update(t) {
    const ph = (t / 24) * Math.PI * 2;
    for (let i = 0; i < fish.length; i++) {
      const f = fish[i], s = SCHOOL_DEFS[f.school];
      const a = ph * s.speed + f.ph * 0.14;
      // Closed loop path with gentle secondary weave
      const cx = s.cx + Math.cos(a) * s.rx + Math.sin(ph * 2 + f.ph) * 1.5;
      const cz = s.cz + Math.sin(a) * s.rz + Math.cos(ph * 2 + f.ph) * 1.5;
      const cy = s.y + Math.sin(ph * 2 + f.ph * 0.5) * 1.6;
      // Tangent for heading
      const vx = -Math.sin(a) * s.rx * s.speed;
      const vz = Math.cos(a) * s.rz * s.speed;
      const yaw = Math.atan2(vx, vz);
      // Offset rotated into school heading frame
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      pos.set(
        cx + f.ox * cosY + f.oz * sinY,
        cy + f.oy + Math.sin(ph * 3 + f.ph * 3) * 0.4,
        cz - f.ox * sinY + f.oz * cosY
      );
      euler.set(0, yaw, Math.sin(ph * 2 + f.ph) * 0.12);
      q.setFromEuler(euler);
      sc.setScalar(f.scale);
      m4.compose(pos, q, sc);
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mat.userData.shader) mat.userData.shader.uniforms.uPhase.value = ph;
  }
  update(0);

  return { mesh, update };
}
