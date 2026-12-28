import * as THREE from 'three';
import { applyOceanShader, ensureSunAttr, noise2, fbm2, clamp, lerp, smoothstep, mulberry32 } from './core.js';
import { getFloorHeight, getSunExposure, trenchCenterX, queryCave } from './layout.js';

// Non-uniform axis samples: dense near play area, stretching far past fog range
function buildAxis(innerHalf, innerStep, outerMax, steps) {
  const inner = [];
  for (let v = -innerHalf; v <= innerHalf + 0.001; v += innerStep) inner.push(v);
  const posOuter = [];
  let cur = innerHalf, step = innerStep;
  for (let i = 0; i < steps; i++) {
    step *= 1.22;
    cur += step;
    posOuter.push(Math.min(cur, outerMax));
  }
  const negOuter = posOuter.slice().reverse().map((v) => -v);
  return [...negOuter, ...inner, ...posOuter];
}

export function createTerrain(scene) {
  const axis = buildAxis(280, 3.6, 1650, 18);
  const n = axis.length;
  const positions = new Float32Array(n * n * 3);
  const colors = new Float32Array(n * n * 3);
  const aSun = new Float32Array(n * n);
  const heights = new Float32Array(n * n);

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const idx = j * n + i;
      const x = axis[i], z = axis[j];
      const y = getFloorHeight(x, z);
      heights[idx] = y;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      aSun[idx] = getSunExposure(x, z);
    }
  }

  const indices = [];
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSun', new THREE.BufferAttribute(aSun, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const c = new THREE.Color();
  const sand = new THREE.Color(0xa5a880);
  const reefRock = new THREE.Color(0x687066);
  const pinkCrust = new THREE.Color(0x8d6b7d);
  const basalt = new THREE.Color(0x2d3c46);
  const limestone = new THREE.Color(0x5c6860);
  const silt = new THREE.Color(0x4c605b);
  const abyssMud = new THREE.Color(0x1e2f3d);
  const ventCrust = new THREE.Color(0x5c3b28);

  const posAttr = geo.attributes.position;
  const normAttr = geo.attributes.normal;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i);
    const ny = normAttr.getY(i);
    const slope = 1 - clamp(ny, 0, 1);

    const patch = fbm2(x * 0.035 + 3, z * 0.035, 3) * 0.5 + 0.5;
    c.copy(sand).lerp(reefRock, smoothstep(0.42, 0.78, patch));
    if (patch > 0.62 && y > -38) c.lerp(pinkCrust, (patch - 0.62) * 1.4);

    // Steep cliffs -> dark basalt
    c.lerp(basalt, smoothstep(0.12, 0.42, slope));

    // Cave headland limestone
    const headD = Math.hypot(x + 204, z - 228);
    if (headD < 150) c.lerp(limestone, (1 - smoothstep(60, 150, headD)) * 0.65);

    // Ruins terrace silty grey
    const ruinD = Math.hypot(x + 165, z + 125);
    if (ruinD < 95) c.lerp(silt, (1 - smoothstep(55, 95, ruinD)) * 0.75);

    // Trench / deep abyss coloring
    const abyssF = smoothstep(-55, -150, y);
    c.lerp(abyssMud, abyssF * 0.88);
    const dTr = Math.abs(x - trenchCenterX(z));
    if (dTr < 46 && y < -185) {
      const ventPatch = smoothstep(0.62, 0.85, noise2(x * 0.08, z * 0.08) * 0.5 + 0.5);
      c.lerp(ventCrust, ventPatch * 0.7);
    }

    // Subtle concavity AO from neighbors
    const gridIdx = i % n === n - 1 || i === 0 ? i : i;
    void gridIdx;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });
  applyOceanShader(mat, { caustics: 0.95, sandRipples: true, useSunAttr: true });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return { mesh, material: mat };
}

// Water surface plane viewed from below (Snell's window + total internal reflection)
export function createWaterSurface(scene) {
  const geo = new THREE.PlaneGeometry(4200, 4200, 1, 1);
  geo.rotateX(Math.PI / 2); // face downward
  const uniforms = {
    uPhase: { value: 0 },
    uFogColor: { value: new THREE.Color(0x0e6f86) },
    uFogDensity: { value: 0.007 },
    uSunDir: { value: new THREE.Vector3(0.28, 0.92, 0.25).normalize() },
    uShallowBright: { value: 1.0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPhase;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uSunDir;
      uniform float uShallowBright;
      varying vec3 vWorld;

      float wave(vec2 p) {
        float w = 0.0;
        w += sin(p.x * 0.22 + uPhase * 2.0) * 0.5;
        w += sin(p.y * 0.19 - uPhase * 2.0) * 0.5;
        w += sin((p.x + p.y) * 0.31 + uPhase * 4.0) * 0.28;
        w += cos((p.x - p.y * 1.3) * 0.43 - uPhase * 4.0) * 0.2;
        w += sin(p.x * 0.91 - p.y * 0.73 + uPhase * 6.0) * 0.11;
        return w;
      }

      void main() {
        vec3 toFrag = vWorld - cameraPosition;
        float dist = length(toFrag);
        vec3 dir = toFrag / max(dist, 0.001);

        vec2 p = vWorld.xz;
        float e = 0.35;
        float hC = wave(p);
        float hX = wave(p + vec2(e, 0.0));
        float hZ = wave(p + vec2(0.0, e));
        vec3 n = normalize(vec3((hC - hX) * 0.45, 1.0, (hC - hZ) * 0.45));

        // Angle of view ray against surface normal
        float cosA = clamp(dot(dir, n), 0.0, 1.0);
        float snell = smoothstep(0.58, 0.78, cosA);
        float shimmer = 0.5 + 0.5 * sin(hC * 5.0 + uPhase * 6.0);

        vec3 deepReflect = uFogColor * 1.15 + vec3(0.0, 0.05, 0.07);
        vec3 windowSky = mix(vec3(0.22, 0.78, 0.86), vec3(0.85, 0.98, 1.0), smoothstep(0.55, 0.98, cosA + shimmer * 0.14));
        float sunSpec = pow(max(dot(reflect(-dir, n), uSunDir), 0.0), 24.0);

        vec3 col = mix(deepReflect, windowSky * (0.85 + shimmer * 0.35), snell) + vec3(1.0, 0.97, 0.85) * sunSpec * 0.85;
        col *= mix(0.06, 1.25, uShallowBright);

        float fogF = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -0.15;
  mesh.renderOrder = -2;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    mesh, uniforms,
    update(camPos, fogColor, fogDensity, shallowFactor, phase) {
      mesh.position.x = camPos.x;
      mesh.position.z = camPos.z;
      uniforms.uFogColor.value.copy(fogColor);
      uniforms.uFogDensity.value = fogDensity;
      uniforms.uShallowBright.value = shallowFactor;
      uniforms.uPhase.value = phase;
    },
  };
}

// Camera-centered water volume dome: horizon always matches fogColor
export function createWaterBackdrop(scene) {
  const geo = new THREE.SphereGeometry(1450, 32, 20);
  const uniforms = {
    uFogColor: { value: new THREE.Color(0x0d6f86) },
    uZenithColor: { value: new THREE.Color(0x36c3d2) },
    uNadirColor: { value: new THREE.Color(0x052636) },
    uSunDir: { value: new THREE.Vector3(0.25, 0.94, 0.2).normalize() },
    uSunGlow: { value: 0.5 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform vec3 uZenithColor;
      uniform vec3 uNadirColor;
      uniform vec3 uSunDir;
      uniform float uSunGlow;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float up = d.y;
        vec3 col = mix(uFogColor, uNadirColor, smoothstep(0.0, -0.75, up));
        col = mix(col, uZenithColor, pow(clamp(up, 0.0, 1.0), 1.6));
        float sun = pow(max(dot(d, uSunDir), 0.0), 9.0) * uSunGlow;
        col += vec3(0.35, 0.75, 0.8) * sun;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -100;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    mesh, uniforms,
    update(camPos, fogColor, zenith, nadir, shallow) {
      mesh.position.copy(camPos);
      uniforms.uFogColor.value.copy(fogColor);
      uniforms.uZenithColor.value.copy(zenith);
      uniforms.uNadirColor.value.copy(nadir);
      uniforms.uSunGlow.value = shallow * 0.55;
    },
  };
}

// Volumetric sun shafts: instanced soft cones, additive & camera-faded
export function createGodRays(scene, extraShafts = []) {
  const rng = mulberry32(77123);
  const geo = new THREE.CylinderGeometry(1.6, 6.5, 70, 16, 1, true);
  geo.translate(0, -35, 0); // origin at top of shaft

  const positions = [];
  for (let i = 0; i < 72; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * 310;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.hypot(x - 168, z + 98) < 46 || Math.hypot(x + 165, z + 125) < 34) continue;
    positions.push({ x, y: -0.5, z, s: 0.7 + rng() * 1.2, lenScale: 0.42, phase: rng() * 6.28, boost: 1 });
  }
  extraShafts.forEach((s) => positions.push({ ...s, boost: s.boost || 2.8 }));

  const boostArr = new Float32Array(positions.map((p) => p.boost || 1));
  geo.setAttribute('aBoost', new THREE.InstancedBufferAttribute(boostArr, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uPhase: { value: 0 },
      uColor: { value: new THREE.Color(0x7fe8ff) },
      uGlobalIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying float vSeed;
      attribute float aBoost;
      varying float vBoost;
      void main() {
        vBoost = aBoost;
        vUv = uv;
        vSeed = instanceMatrix[3][0] * 0.13 + instanceMatrix[3][2] * 0.07;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPhase;
      uniform vec3 uColor;
      uniform float uGlobalIntensity;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying float vSeed;
      varying float vBoost;
      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float center = pow(abs(dot(normalize(vNormalW), V)), 3.4);
        float vFade = smoothstep(0.0, 0.32, vUv.y) * pow(vUv.y, 1.4);
        float flicker = 0.68 + 0.32 * sin(uPhase * 3.0 + vSeed * 5.0);
        float depthFade = mix(smoothstep(-36.0, -5.0, vWorld.y), 1.0, step(1.5, vBoost));
        float distFade = 1.0 - smoothstep(110.0, 250.0, length(cameraPosition - vWorld));
        float a = center * vFade * flicker * depthFade * distFade * 0.052 * uGlobalIntensity * vBoost;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, positions.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler(0.22, 0, -0.28); // tilt shafts along angled sunlight
  q.setFromEuler(euler);
  positions.forEach((p, i) => {
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.s || 1, p.lenScale || 1, p.s || 1));
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  scene.add(mesh);
  return { mesh, uniforms: mat.uniforms };
}

// Marine snow / plankton points wrapping seamlessly around the camera
export function createMarineSnow(scene, count = 4200) {
  const rng = mulberry32(99117);
  const BOX = 70;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const bio = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rng() - 0.5) * BOX;
    pos[i * 3 + 1] = (rng() - 0.5) * BOX;
    pos[i * 3 + 2] = (rng() - 0.5) * BOX;
    seed[i] = rng() * 6.283;
    bio[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aBio', new THREE.BufferAttribute(bio, 1));

  const uniforms = {
    uPhase: { value: 0 },
    uFogColor: { value: new THREE.Color(0x0e6f86) },
    uFogDensity: { value: 0.007 },
    uBioFactor: { value: 0.2 },
    uPixelRatio: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aBio;
      uniform float uPhase;
      uniform float uPixelRatio;
      varying float vBio;
      varying float vAlpha;
      void main() {
        float B = 70.0;
        vec3 p = position;
        p.x += sin(uPhase + aSeed) * 1.8;
        p.z += cos(uPhase * 2.0 + aSeed) * 1.6;
        p.y += (uPhase / 6.2831853) * 14.0; // one full 14m drift per loop, wrapped below
        vec3 rel = mod(p - cameraPosition + B * 0.5, B) - B * 0.5;
        vec3 wp = cameraPosition + rel;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        float d = -mv.z;
        gl_PointSize = clamp((42.0 / max(d, 1.0)) * (0.6 + aBio * 0.9) * uPixelRatio, 1.0, 7.0);
        vAlpha = smoothstep(35.0, 24.0, d) * smoothstep(0.8, 3.0, d);
        vBio = step(0.86, aBio);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor;
      uniform float uBioFactor;
      varying float vBio;
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        float disc = smoothstep(0.5, 0.12, r);
        vec3 base = mix(uFogColor * 2.4 + vec3(0.08, 0.1, 0.1), vec3(0.25, 1.0, 0.85) * 1.8, vBio * uBioFactor);
        float a = disc * vAlpha * mix(0.42, 0.85, vBio);
        if (a < 0.01) discard;
        gl_FragColor = vec4(base, a);
      }
    `,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 6;
  scene.add(points);
  return { points, uniforms };
}

// Rising bubble streams at fixed vents / cracks
export function createBubbles(scene, emitters) {
  const rng = mulberry32(4451);
  const perEmitter = 38;
  const count = emitters.length * perEmitter;
  const origin = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const height = new Float32Array(count);
  let k = 0;
  emitters.forEach((e) => {
    for (let i = 0; i < perEmitter; i++) {
      origin[k * 3] = e.x + (rng() - 0.5) * e.spread;
      origin[k * 3 + 1] = e.y;
      origin[k * 3 + 2] = e.z + (rng() - 0.5) * e.spread;
      seed[k] = rng();
      height[k] = e.height || 22;
      k++;
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(origin, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aHeight', new THREE.BufferAttribute(height, 1));
  const uniforms = {
    uPhase: { value: 0 },
    uPixelRatio: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aHeight;
      uniform float uPhase;
      uniform float uPixelRatio;
      varying float vLife;
      void main() {
        float life = fract(aSeed + (uPhase / 6.2831853) * 4.0); // 4 exact rises per loop
        vLife = sin(life * 3.14159);
        vec3 wp = position;
        wp.y += life * aHeight;
        wp.x += sin(uPhase * 8.0 + aSeed * 40.0 + life * 12.0) * (0.15 + life * 0.6);
        wp.z += cos(uPhase * 8.0 + aSeed * 31.0 + life * 10.0) * (0.15 + life * 0.6);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_PointSize = clamp((95.0 / max(-mv.z, 1.0)) * (0.4 + life * 0.9), 1.0, 9.0) * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLife;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        float ring = smoothstep(0.5, 0.36, r) * (0.35 + 0.65 * smoothstep(0.22, 0.4, r));
        gl_FragColor = vec4(vec3(0.65, 0.95, 1.0), ring * vLife * 0.55);
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return { points: pts, uniforms };
}
