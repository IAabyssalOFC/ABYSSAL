import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Deterministic randomness & noise (no unseeded randomness anywhere)
// ---------------------------------------------------------------------------
export const SEED = 20261228;

export function mulberry32(a) {
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rand = mulberry32(SEED);

export function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + SEED;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function hash3(x, y, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ SEED;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = fade(xf), v = fade(yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v) * 2 - 1;
}

export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const n000 = hash3(xi, yi, zi), n100 = hash3(xi + 1, yi, zi);
  const n010 = hash3(xi, yi + 1, zi), n110 = hash3(xi + 1, yi + 1, zi);
  const n001 = hash3(xi, yi, zi + 1), n101 = hash3(xi + 1, yi, zi + 1);
  const n011 = hash3(xi, yi + 1, zi + 1), n111 = hash3(xi + 1, yi + 1, zi + 1);
  const nx00 = lerp(n000, n100, u), nx10 = lerp(n010, n110, u);
  const nx01 = lerp(n001, n101, u), nx11 = lerp(n011, n111, u);
  return lerp(lerp(nx00, nx10, v), lerp(nx01, nx11, v), w) * 2 - 1;
}

export function fbm2(x, y, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, y * freq) * amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

export function fbm3(x, y, z, octaves = 3) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x * freq, y * freq, z * freq) * amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export function composeMatrix(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const e = new THREE.Euler(rx, ry, rz, 'YXZ');
  _q.setFromEuler(e);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(sx, sy, sz));
}

// Paint per-vertex color with an optional AO function (x,y,z in local space)
export function paintGeometry(geo, colorOrFn) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (typeof colorOrFn === 'function') {
      const res = colorOrFn(x, y, z, c, i);
      if (res && res.isColor) c.copy(res);
    } else if (typeof colorOrFn === 'number' && !Number.isInteger(colorOrFn)) c.setRGB(colorOrFn, colorOrFn, colorOrFn);
    else c.set(colorOrFn);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export function setGlowAttr(geo, valueOrFn) {
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    arr[i] = typeof valueOrFn === 'function' ? valueOrFn(pos.getX(i), pos.getY(i), pos.getZ(i)) : valueOrFn;
  }
  geo.setAttribute('aGlow', new THREE.BufferAttribute(arr, 1));
  return geo;
}

// Merge arbitrary geometries safely: non-indexed, position/normal/color only (+ optional aGlow)
export function mergeParts(parts, withGlow = false) {
  const cleaned = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.color) paintGeometry(g, 0xffffff);
    if (withGlow && !g.attributes.aGlow) setGlowAttr(g, 0);
    for (const key of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'color'].includes(key) && !(withGlow && key === 'aGlow')) {
        g.deleteAttribute(key);
      }
    }
    return g;
  });
  const merged = mergeGeometries(cleaned, false);
  cleaned.forEach((g) => g.dispose());
  parts.forEach((g) => g.dispose());
  return merged;
}

// Tapered cylinder between two points (low radial segments for cheap organic branches)
export function limbBetween(a, b, r0, r1, radial = 5, colorFn = null) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, radial, 1, true);
  g.translate(0, len / 2, 0);
  _q.setFromUnitVectors(_up, dir.normalize());
  _m4.compose(a, _q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(_m4);
  paintGeometry(g, colorFn || (0xffffff));
  return g;
}

// ---------------------------------------------------------------------------
// Shared shader uniforms (all animation uses uPhase which is periodic in DURATION)
// ---------------------------------------------------------------------------
export const DURATION = 24;

export const sharedUniforms = {
  uPhase: { value: 0 },
  uCausticColor: { value: new THREE.Color(0x8beaf2) },
  uCausticStrength: { value: 1.0 },
  uGlowBoost: { value: 1.35 },
  uLampOn: { value: 0.0 },
};

// GLSL snippet for animated procedural caustics (pure ALU, periodic in uPhase)
const CAUSTIC_GLSL = /* glsl */ `
uniform float uPhase;
uniform vec3 uCausticColor;
uniform float uCausticStrength;
float abyssCaustic(vec2 p, float ph) {
  vec2 q = p * 0.115;
  float t = ph;
  float a = sin(q.x * 1.7 + t + sin(q.y * 1.3 - t)) + cos(q.y * 1.9 - t + cos(q.x * 1.1 + t));
  float b = sin((q.x + q.y) * 1.35 + t * 2.0) + cos((q.x - q.y) * 1.55 - t * 2.0);
  float v = 1.0 - abs(a * 0.5 + b * 0.25);
  return pow(max(v, 0.0), 3.6);
}
`;

/**
 * Enhance a MeshStandardMaterial with underwater caustics, optional per-instance glow
 * (aGlow attribute * vColor), kelp/plant sway, and sun-exposure attribute (aSun).
 */
export function applyOceanShader(material, opts = {}) {
  const {
    caustics = 1.0,
    glow = 0.0,          // >0 enables per-instance emissive glow scaled by aGlow
    glowPulse = 0.0,     // subtle pulse amount
    sway = 0.0,          // plant sway amount (uses uv.y or position.y)
    swayHeight = 4.0,    // reference height for sway weight
    sandRipples = false,
    useSunAttr = false,
  } = opts;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPhase = sharedUniforms.uPhase;
    shader.uniforms.uCausticColor = sharedUniforms.uCausticColor;
    shader.uniforms.uCausticStrength = sharedUniforms.uCausticStrength;
    shader.uniforms.uMatCaustics = { value: caustics };
    shader.uniforms.uMatGlow = { value: glow };
    shader.uniforms.uGlowPulse = { value: glowPulse };
    shader.uniforms.uSway = { value: sway };
    shader.uniforms.uSwayHeight = { value: swayHeight };
    shader.uniforms.uUseSunAttr = { value: useSunAttr ? 1.0 : 0.0 };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uPhase;
        uniform float uSway;
        uniform float uSwayHeight;
        varying vec3 vAbyssWorld;
        varying vec3 vAbyssNormal;
        varying float vGlowAttr;
        varying float vSunExp;
        attribute float aGlow;
        attribute float aSun;
      `)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vGlowAttr = aGlow;
        vSunExp = aSun;
        if (uSway > 0.0) {
          vec4 iw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            iw = instanceMatrix * iw;
          #endif
          vec3 originW = (modelMatrix * iw).xyz;
          float hFrac = clamp(max(position.y, 0.0) / uSwayHeight, 0.0, 2.5);
          float bend = hFrac * hFrac * uSway;
          float s1 = sin(uPhase * 2.0 + originW.x * 0.07 + originW.z * 0.05 + position.y * 0.22);
          float s2 = cos(uPhase * 3.0 + originW.z * 0.11 - position.y * 0.17);
          transformed.x += s1 * bend;
          transformed.z += s2 * bend * 0.7;
          transformed.y -= abs(s1) * bend * 0.12;
        }
        vec4 awp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          awp = instanceMatrix * awp;
        #endif
        awp = modelMatrix * awp;
        vAbyssWorld = awp.xyz;
        vec3 awn = objectNormal;
        #ifdef USE_INSTANCING
          awn = mat3(instanceMatrix) * awn;
        #endif
        vAbyssNormal = normalize(mat3(modelMatrix) * awn);
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        ${CAUSTIC_GLSL}
        uniform float uMatCaustics;
        uniform float uMatGlow;
        uniform float uGlowPulse;
        uniform float uUseSunAttr;
        varying vec3 vAbyssWorld;
        varying vec3 vAbyssNormal;
        varying float vGlowAttr;
        varying float vSunExp;
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        if (uMatCaustics > 0.001) {
          float depthFade = smoothstep(-110.0, -8.0, vAbyssWorld.y);
          float upFacing = clamp(vAbyssNormal.y * 0.75 + 0.25, 0.0, 1.0);
          float c1 = abyssCaustic(vAbyssWorld.xz + vAbyssWorld.y * 0.28, uPhase);
          float c2 = abyssCaustic(vAbyssWorld.xz * 1.37 - vAbyssWorld.y * 0.2 + 13.7, -uPhase * 2.0);
          float caust = (c1 + c2 * 0.6) * depthFade * upFacing * mix(1.0, vSunExp, uUseSunAttr) * uMatCaustics * uCausticStrength;
          diffuseColor.rgb *= (1.0 + caust * 0.85);
          diffuseColor.rgb += uCausticColor * caust * 0.045;
        }
        ${sandRipples ? /* glsl */ `
          float ripple = sin(vAbyssWorld.x * 2.3 + vAbyssWorld.z * 0.9 + sin(vAbyssWorld.z * 0.4) * 2.0);
          diffuseColor.rgb *= 0.94 + 0.06 * ripple;
        ` : ''}
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        if (uMatGlow > 0.0 && vGlowAttr > 0.0) {
          #ifdef USE_COLOR
            vec3 glowCol = vColor.rgb;
          #else
            vec3 glowCol = vec3(0.3, 0.9, 1.0);
          #endif
          float pulse = 1.0 + uGlowPulse * sin(uPhase * 6.0 + vAbyssWorld.x * 0.35 + vAbyssWorld.z * 0.31);
          totalEmissiveRadiance += glowCol * uMatGlow * vGlowAttr * pulse;
        }
      `);
  };
  material.customProgramCacheKey = () => `abyss-${caustics}-${glow}-${glowPulse}-${sway}-${swayHeight}-${sandRipples}-${useSunAttr}`;
  return material;
}

// Ensure geometry has aSun attribute (1 = full sunlit, 0 = occluded inside cave)
export function ensureSunAttr(geo, defaultVal = 1) {
  if (!geo.attributes.aSun) {
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n).fill(defaultVal);
    geo.setAttribute('aSun', new THREE.BufferAttribute(arr, 1));
  }
  if (!geo.attributes.aGlow) setGlowAttr(geo, 0);
  return geo;
}

// Spatially chunked InstancedMesh manager: buckets instances into grid cells so
// Three.js frustum culling discards whole chunks behind the camera.
export class ChunkedInstances {
  constructor(scene, geometry, material, transforms, colors, cellSize = 180, { castShadow = false, receiveShadow = true } = {}) {
    this.meshes = [];
    this.baseCounts = [];
    ensureSunAttr(geometry);
    const buckets = new Map();
    for (let i = 0; i < transforms.length; i++) {
      const m = transforms[i];
      const x = m.elements[12], z = m.elements[14];
      const key = `${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(i);
    }
    for (const indices of buckets.values()) {
      const im = new THREE.InstancedMesh(geometry, material, indices.length);
      im.castShadow = castShadow;
      im.receiveShadow = receiveShadow;
      for (let j = 0; j < indices.length; j++) {
        const idx = indices[j];
        im.setMatrixAt(j, transforms[idx]);
        if (colors) im.setColorAt(j, colors[idx]);
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      scene.add(im);
      this.meshes.push(im);
      this.baseCounts.push(indices.length);
    }
  }
  setRatio(r) {
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i].count = Math.max(0, Math.round(this.baseCounts[i] * r));
    }
  }
}
