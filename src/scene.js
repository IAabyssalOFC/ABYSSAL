import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { DURATION, sharedUniforms, clamp, lerp, smoothstep } from './core.js';
import {
  WORLD_RADIUS, WAYPOINTS,
  getFloorHeight, getZoneInfo, resolveColliders, constrainCaveFull,
  queryCave, caveCurves, SKYLIGHTS,
} from './layout.js';
import {
  createTerrain, createWaterSurface, createWaterBackdrop,
  createGodRays, createMarineSnow, createBubbles,
} from './terrain.js';
import { createFlora, createJellyfish, createFishSchools } from './flora.js';
import { createStructures } from './structures.js';
import { createUnderwaterAudio } from './audio.js';
import { LoreSystem } from './lore.js';
import { createLevel1 } from './level1.js';

const params = new URLSearchParams(location.search);
const ui = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Renderer, scene, camera, lights
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance'
});

renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.25));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

document.body.prepend(renderer.domElement);

const canvas = renderer.domElement;
canvas.setAttribute('aria-label', 'ABYSSAL 3D underwater world');

const scene = new THREE.Scene();

const fogColor = new THREE.Color(0x159ab2);
scene.background = fogColor;
scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0064);

// ---------------------------------------------------------------------------
// LEVEL SYSTEM
// ---------------------------------------------------------------------------

let currentLevel = 'ocean';

const level1 = createLevel1();
level1.position.set(1200, 0, 0);
level1.visible = false;
scene.add(level1);

const camera = new THREE.PerspectiveCamera(
  66,
  innerWidth / innerHeight,
  0.12,
  950
);

camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight(0x9cf4ff, 0x265c68, 1.5);
scene.add(hemi);

const ambient = new THREE.AmbientLight(0x1b5468, 0.35);
scene.add(ambient);

const sun = new THREE.DirectionalLight(0xfff0d2, 3.0);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -58;
sun.shadow.camera.right = 58;
sun.shadow.camera.top = 58;
sun.shadow.camera.bottom = -58;
sun.shadow.camera.near = 2;
sun.shadow.camera.far = 250;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.55;

scene.add(sun);
scene.add(sun.target);

const diveLight = new THREE.SpotLight(
  0xd4faff,
  0,
  64,
  Math.PI * 0.26,
  0.68,
  1.85
);

diveLight.castShadow = false;
scene.add(diveLight);
scene.add(diveLight.target);

const lampFill = new THREE.PointLight(0x6ee8ff, 0, 28, 1.3);
scene.add(lampFill);

// ---------------------------------------------------------------------------
// Build the ocean world
// ---------------------------------------------------------------------------
createTerrain(scene);

const waterSurface = createWaterSurface(scene);
const backdrop = createWaterBackdrop(scene);

const structures = createStructures(scene);
const godRays = createGodRays(scene, structures.skylightShafts);
const snow = createMarineSnow(scene, 4200);
const bubbles = createBubbles(scene, structures.bubbleEmitters);

const flora = createFlora(scene);
const jellyfish = createJellyfish(scene);
const fish = createFishSchools(scene);

const audio = createUnderwaterAudio();

const lampConeGeo = new THREE.ConeGeometry(6.5, 36, 20, 1, true);
lampConeGeo.translate(0, -18, 0);

const lampConeMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,

  uniforms: {
    uOpacity: { value: 0 }
  },

  vertexShader: `
    varying vec2 vUv;

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: `
    uniform float uOpacity;
    varying vec2 vUv;

    void main() {
      float f = pow(vUv.y, 1.8) * smoothstep(0.0, 0.08, vUv.y);
      gl_FragColor = vec4(vec3(0.55, 0.93, 1.0), f * uOpacity);
    }
  `,
});

const lampCone = new THREE.Mesh(lampConeGeo, lampConeMat);
lampCone.frustumCulled = false;
lampCone.renderOrder = 6;
scene.add(lampCone);

const sonarMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,

  uniforms: {
    uOpacity: { value: 0 }
  },

  vertexShader: `
    varying vec2 vUv;
    varying vec3 vN;
    varying vec3 vW;

    void main() {
      vUv = uv;

      vec4 wp = modelMatrix * vec4(position, 1.0);

      vW = wp.xyz;
      vN = normalize(mat3(modelMatrix) * normal);

      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,

  fragmentShader: `
    uniform float uOpacity;

    varying vec2 vUv;
    varying vec3 vN;
    varying vec3 vW;

    void main() {
      vec2 g = abs(fract(vUv * vec2(48.0, 24.0)) - 0.5);

      float line =
        (1.0 - smoothstep(0.0, 0.06, min(g.x, g.y))) * 0.55;

      float rim = pow(
        1.0 - abs(dot(
          normalize(vN),
          normalize(cameraPosition - vW)
        )),
        2.0
      );

      gl_FragColor = vec4(
        vec3(0.28, 0.95, 1.0),
        (line + rim * 0.85) * uOpacity
      );
    }
  `,
});

const sonarSphere = new THREE.Mesh(
  new THREE.SphereGeometry(1, 40, 26),
  sonarMat
);

sonarSphere.visible = false;
sonarSphere.frustumCulled = false;
sonarSphere.renderOrder = 8;
scene.add(sonarSphere);

// ---------------------------------------------------------------------------
// Postprocessing
// ---------------------------------------------------------------------------
const composer = new EffectComposer(renderer);

const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(innerWidth, innerHeight),
  0.3,
  0.52,
  1.05
);

composer.addPass(bloomPass);
composer.addPass(new OutputPass());

let useComposer = true;

// ---------------------------------------------------------------------------
// Atmosphere
// ---------------------------------------------------------------------------
const ATMO_KEYS = [
  {
    d: 0,
    fog: 0x16a4bb,
    zen: 0x4ee0ea,
    nad: 0x09546e,
    sun: 0xffefd2,
    sunI: 2.2,
    hemiSky: 0x94eef8,
    hemiGnd: 0x2c6a72,
    hemiI: 1.05,
    dens: 0.0064,
    caust: 1.15,
    bloom: 0.26,
    expo: 0.98
  },
  {
    d: 32,
    fog: 0x0a6b8e,
    zen: 0x26aacb,
    nad: 0x043a50,
    sun: 0xb6f2ff,
    sunI: 1.35,
    hemiSky: 0x70deee,
    hemiGnd: 0x1e5060,
    hemiI: 0.92,
    dens: 0.0076,
    caust: 1.0,
    bloom: 0.3,
    expo: 1.0
  },
  {
    d: 70,
    fog: 0x094c6d,
    zen: 0x18769a,
    nad: 0x032036,
    sun: 0x64c8f0,
    sunI: 0.95,
    hemiSky: 0x389ac2,
    hemiGnd: 0x102a40,
    hemiI: 0.72,
    dens: 0.009,
    caust: 0.5,
    bloom: 0.38,
    expo: 1.06
  },
  {
    d: 140,
    fog: 0x05263f,
    zen: 0x0b4268,
    nad: 0x020c1a,
    sun: 0x3882b8,
    sunI: 0.28,
    hemiSky: 0x1a5680,
    hemiGnd: 0x061322,
    hemiI: 0.46,
    dens: 0.0106,
    caust: 0.1,
    bloom: 0.46,
    expo: 1.1
  },
  {
    d: 230,
    fog: 0x020f1c,
    zen: 0x051c34,
    nad: 0x01050b,
    sun: 0x24608c,
    sunI: 0.07,
    hemiSky: 0x0e3450,
    hemiGnd: 0x03090f,
    hemiI: 0.3,
    dens: 0.0118,
    caust: 0.0,
    bloom: 0.5,
    expo: 1.12
  },
].map((k) => ({
  ...k,
  fogC: new THREE.Color(k.fog),
  zenC: new THREE.Color(k.zen),
  nadC: new THREE.Color(k.nad),
  sunC: new THREE.Color(k.sun),
  hsC: new THREE.Color(k.hemiSky),
  hgC: new THREE.Color(k.hemiGnd),
}));

const tmpC1 = new THREE.Color();
const tmpC2 = new THREE.Color();
const tmpC3 = new THREE.Color();

const caveFogC = new THREE.Color(0x051f2f);

const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();

const SUN_OFFSET = new THREE.Vector3(32, 112, 24);

let caveFactorSmooth = 0;
function updateAtmosphere(dt, simTime) {
  // ---------------------------------------------------------
  // LEVEL 1: THE FLOODED COMPLEX
  // ---------------------------------------------------------
  if (currentLevel === 'level1') {
    const indoorFog = new THREE.Color(0x252c32);

    scene.background.copy(indoorFog);
    scene.fog.color.copy(indoorFog);
    scene.fog.density = 0.018;

    hemi.color.set(0x89949b);
    hemi.groundColor.set(0x20252a);
    hemi.intensity = 0.42;

    ambient.color.set(0x65717a);
    ambient.intensity = 0.22;

    sun.color.set(0x9ba7ad);
    sun.intensity = 0.08;

    diveLight.intensity = 0;
    lampFill.intensity = 0;
    lampCone.visible = false;

    sharedUniforms.uCausticStrength.value = 0;

    bloomPass.strength = 0.18;
    renderer.toneMappingExposure = 0.88;

    return 0;
  }

  // ---------------------------------------------------------
  // OCEAN ATMOSPHERE
  // ---------------------------------------------------------
  const depth = clamp(-camera.position.y, 0, 240);

  let i = 0;

  while (i < ATMO_KEYS.length - 2 && depth > ATMO_KEYS[i + 1].d) {
    i++;
  }

  const a = ATMO_KEYS[i];
    const b = ATMO_KEYS[i + 1];

  const t = clamp((depth - a.d) / (b.d - a.d), 0, 1);

  fogColor.copy(a.fogC).lerp(b.fogC, t);

  tmpC1.copy(a.zenC).lerp(b.zenC, t);
  tmpC2.copy(a.nadC).lerp(b.nadC, t);

  let caveTarget = 0;

  const cq = queryCave(camera.position.x, camera.position.z);

  if (cq && cq.dist < cq.r * 1.15) {
    const inH = 1 - smoothstep(
      cq.r * 0.75,
      cq.r * 1.15,
      cq.dist
    );

    const belowRoof = clamp(
      (cq.y + cq.ry + 2.0 - camera.position.y) / 4,
      0,
      1
    );

    caveTarget = inH * belowRoof;

    for (const sk of SKYLIGHTS) {
      const ds = Math.hypot(
        camera.position.x - sk.x,
        camera.position.z - sk.z
      );

      const skyInfluence = 1 - smoothstep(
        sk.radius * 0.4,
        sk.radius * 1.8,
        ds
      );

      caveTarget *= (1 - skyInfluence * 0.72);
    }
  }

  caveFactorSmooth = paused
    ? caveTarget
    : lerp(caveFactorSmooth, caveTarget, Math.min(1, dt * 2.5));

  const cf = caveFactorSmooth;

  fogColor.lerp(caveFogC, cf * 0.82);
  tmpC1.lerp(caveFogC, cf * 0.8);
  tmpC2.lerp(caveFogC, cf * 0.7);

  scene.fog.color.copy(fogColor);

  scene.fog.density = lerp(
    lerp(a.dens, b.dens, t),
    0.0115,
    cf
  );

  scene.background.copy(fogColor);

  sun.color.copy(a.sunC).lerp(b.sunC, t);
  sun.intensity = lerp(a.sunI, b.sunI, t) * (1 - cf * 0.94);

  hemi.color.copy(a.hsC).lerp(b.hsC, t);
  hemi.groundColor.copy(a.hgC).lerp(b.hgC, t);

  hemi.intensity = lerp(a.hemiI, b.hemiI, t) * (1 - cf * 0.62);

  ambient.intensity =
    lerp(0.24, 0.11, smoothstep(30, 170, depth)) + cf * 0.04;

  const texel = 116 / 1024;

  const tx = Math.round(camera.position.x / texel) * texel;
  const tz = Math.round(camera.position.z / texel) * texel;
  const ty = Math.round((camera.position.y - 8) / texel) * texel;

  sun.target.position.set(tx, ty, tz);

  sun.position.set(
    tx + SUN_OFFSET.x,
    ty + SUN_OFFSET.y,
    tz + SUN_OFFSET.z
  );

  sun.target.updateMatrixWorld();

  sharedUniforms.uCausticStrength.value = lerp(
    a.caust,
    b.caust,
    t
  );

  const shallow = 1 - smoothstep(10, 130, depth);

  waterSurface.update(
    camera.position,
    fogColor,
    scene.fog.density,
    shallow,
    sharedUniforms.uPhase.value
  );

  backdrop.update(
    camera.position,
    fogColor,
    tmpC1,
    tmpC2,
    shallow
  );

  godRays.uniforms.uPhase.value = sharedUniforms.uPhase.value;
  godRays.uniforms.uColor.value.copy(sun.color);

  godRays.uniforms.uGlobalIntensity.value = lerp(
    0.85,
    1.0,
    cf
  );

  jellyfish.uniforms.uFogColor.value.copy(fogColor);
  jellyfish.uniforms.uFogDensity.value = scene.fog.density;

  snow.uniforms.uFogColor.value.copy(fogColor);
  snow.uniforms.uFogDensity.value = scene.fog.density;
  snow.uniforms.uBioFactor.value = smoothstep(18, 75, depth);

  const lampIntensityTarget = player.lampOn
    ? (340 + cf * 220)
    : 0;

  diveLight.intensity = paused
    ? lampIntensityTarget
    : lerp(
        diveLight.intensity,
        lampIntensityTarget,
        Math.min(1, dt * 8)
      );

  lampFill.intensity = player.lampOn
    ? 12 + cf * 8
    : 0;

  if (!player.lampUserToggled) {
    const wantLamp = cf > 0.34 || depth > 78;

    if (wantLamp !== player.lampOn) {
      player.lampOn = wantLamp;
    }
  }

  camera.getWorldDirection(tmpV1);

  diveLight.position.copy(camera.position).addScaledVector(tmpV1, 0.6);

  diveLight.target.position
    .copy(camera.position)
    .addScaledVector(tmpV1, 30)
    .add(tmpV2.set(0, -1.6, 0));

  lampFill.position
    .copy(camera.position)
    .addScaledVector(tmpV1, 1.5);

  lampCone.visible = diveLight.intensity > 20;

  if (lampCone.visible) {
    lampCone.position.copy(diveLight.position);

    lampCone.quaternion.setFromUnitVectors(
      tmpV3.set(0, -1, 0),
      tmpV1
    );

    lampConeMat.uniforms.uOpacity.value =
      0.052 * clamp(diveLight.intensity / 1700, 0.4, 1.5);
  }

  renderer.toneMappingExposure = lerp(a.expo, b.expo, t);
  bloomPass.strength = lerp(a.bloom, b.bloom, t);

  return cf;
}

// ---------------------------------------------------------------------------
// Player state
// ---------------------------------------------------------------------------
const player = {
  pos: WAYPOINTS[0].pos.clone(),
  vel: new THREE.Vector3(),
  yaw: WAYPOINTS[0].yaw,
  pitch: WAYPOINTS[0].pitch,
  roll: 0,
  lampOn: false,
  lampUserToggled: false,
};

// ---------------------------------------------------------------------------
// LORE SYSTEM: document prompt and reading screen
// ---------------------------------------------------------------------------
const lorePrompt = document.createElement('div');

lorePrompt.style.cssText = `
  position:fixed;
  bottom:110px;
  left:50%;
  transform:translateX(-50%);
  color:#baf7ff;
  background:rgba(2,15,25,0.88);
  border:1px solid rgba(103,242,255,0.45);
  padding:12px 20px;
  font:13px monospace;
  letter-spacing:1px;
  z-index:30;
  pointer-events:none;
  display:none;
  text-align:center;
`;

document.body.appendChild(lorePrompt);

const loreReader = document.createElement('div');

loreReader.style.cssText = `
  position:fixed;
  inset:0;
  display:none;
  align-items:center;
  justify-content:center;
  background:rgba(0,5,12,0.88);
  z-index:100;
  padding:20px;
  box-sizing:border-box;
`;

loreReader.innerHTML = `
  <div style="
    width:min(520px,100%);
    background:#d1cbb5;
    color:#242820;
    padding:30px;
    box-sizing:border-box;
    border:5px solid #777765;
    box-shadow:0 0 45px rgba(0,0,0,0.7);
    font-family:monospace;
  ">
    <div id="lore-subtitle" style="font-size:11px;letter-spacing:2px;margin-bottom:12px;"></div>
    <h2 id="lore-title" style="font-size:22px;margin:0 0 22px;"></h2>
    <p id="lore-text" style="font-size:14px;line-height:1.9;white-space:pre-line;"></p>
    <div style="text-align:right;margin-top:25px;font-size:11px;">
      PRESS ESC TO CLOSE
    </div>
  </div>
`;

document.body.appendChild(loreReader);

const loreSystem = new LoreSystem(scene, camera, renderer, {
  onPrompt(message) {
    lorePrompt.textContent = message;
    lorePrompt.style.display = message ? 'block' : 'none';
  },

  onRead(doc) {
    if (!doc) {
      loreReader.style.display = 'none';
      return;
    }

    loreReader.querySelector('#lore-subtitle').textContent = doc.subtitle;
    loreReader.querySelector('#lore-title').textContent = doc.title;
    loreReader.querySelector('#lore-text').textContent = doc.text;

    loreReader.style.display = 'flex';
  },
});

let simT = 0;
let paused = false;
let acc = 0;

const STEP = 1 / 60;

let sonarStartT = -100;

function sample(t) {
  simT = t;

  const loopT = ((t % DURATION) + DURATION) % DURATION;
  const phase = (loopT / DURATION) * Math.PI * 2;

  sharedUniforms.uPhase.value = phase;

  jellyfish.update(loopT);
  fish.update(loopT);
  structures.update(loopT);

  flora.halos.uniforms.uPhase.value = phase;
  snow.uniforms.uPhase.value = phase;
  bubbles.uniforms.uPhase.value = phase;
  structures.ventPlumeUniforms.uPhase.value = phase;

  if (currentLevel === 'level1') {
    camera.position.copy(player.pos);
  } else {
    camera.position.set(
      player.pos.x + Math.sin(phase * 2) * 0.06,
      player.pos.y + Math.sin(phase) * 0.14,
      player.pos.z + Math.cos(phase) * 0.06
    );
  }

  camera.rotation.set(
    player.pitch,
    player.yaw,
    player.roll,
    'YXZ'
  );

  camera.updateMatrixWorld();
}
// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const keys = new Set();

let welcomeDismissed = false;
let dragging = false;

let dragLastX = 0;
let dragLastY = 0;
let dragDist = 0;

let activeLookTouch = null;
let lastTouchX = 0;
let lastTouchY = 0;

let joyPointerId = null;

const touchMove = { x: 0, y: 0 };
const touchFlags = { up: false, down: false, boost: false };

function isTouchDevice() {
  return (
    ('ontouchstart' in window) ||
    navigator.maxTouchPoints > 0 ||
    innerWidth < 768
  );
}

let touchMode = isTouchDevice();

function anyModalOpen() {
  return (
    !ui('map-modal').classList.contains('hidden') ||
    !ui('help-modal').classList.contains('hidden') ||
    loreReader.style.display === 'flex'
  );
}

function requestLockSafe() {
  try {
    const p = canvas.requestPointerLock();

    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch (e) {
    // Pointer lock unavailable.
  }
}

function dismissWelcome(captureMouse) {
  if (!welcomeDismissed) {
    welcomeDismissed = true;

    ui('welcome').classList.add('dismissed');

    if (touchMode) {
      ui('touch-ui').classList.remove('hidden');
    }
  }

  audio.init();

  if (
    document.activeElement &&
    document.activeElement.blur
  ) {
    document.activeElement.blur();
  }

  if (captureMouse && !touchMode) {
    requestLockSafe();
  }

    updateResumePill();
}

function updateResumePill() {
  const show =
    welcomeDismissed &&
    !touchMode &&
    document.pointerLockElement !== canvas &&
    !anyModalOpen() &&
    !paused;

  ui('resume-pill-wrap').classList.toggle('hidden', !show);
}

document.addEventListener('pointerlockchange', () => {
  updateResumePill();
});

document.addEventListener('pointerlockerror', () => {
  updateResumePill();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
  }

  if (e.repeat) {
    if (!anyModalOpen()) {
      keys.add(e.code);
    }

    return;
  }

  if (e.code === 'Escape') {
    if (loreReader.style.display === 'flex') {
      loreSystem.closeDocument();
      keys.clear();
      updateResumePill();
      return;
    }

    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch (err) {
        // Ignore.
      }
    }

    keys.clear();

    if (!ui('map-modal').classList.contains('hidden')) {
      closeModal('map-modal');
      return;
    }

    if (!ui('help-modal').classList.contains('hidden')) {
      closeModal('help-modal');
      return;
    }
  }

  if (e.code === 'KeyM') {
    if (ui('help-modal').classList.contains('hidden')) {
      toggleMapModal();
    } else {
      closeModal('help-modal');
    }

    return;
  }

  if (e.code === 'KeyH') {
    toggleModal('help-modal');
    return;
  }

  if (anyModalOpen()) {
    return;
  }

  // Enter Level 1.
  if (e.code === 'KeyL') {
    enterLevel1();
    return;
  }

  // Return to the underwater world.
  if (e.code === 'KeyO') {
    returnToOcean();
    return;
  }

  if (e.code === 'KeyR') {
    loreSystem.interact();
    return;
  }

  if (
    !welcomeDismissed &&
    (
      e.code === 'Enter' ||
      e.code === 'KeyW' ||
      e.code === 'Space'
    )
  ) {
    dismissWelcome(e.code === 'Enter');
  }

  keys.add(e.code);

  if (e.code === 'KeyF') {
    toggleLamp();
  }

  if (e.code === 'KeyE') {
    triggerSonar();
  }

  if (e.code.startsWith('Digit')) {
    const n = Number(e.code.slice(5));

    if (n >= 1 && n <= WAYPOINTS.length) {
      travelToWaypoint(WAYPOINTS[n - 1]);
    }
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();

  dragging = false;

  touchFlags.up = false;
  touchFlags.down = false;
  touchFlags.boost = false;
});

canvas.addEventListener('pointerdown', (e) => {
  if (paused) return;

  if (e.pointerType === 'touch') {
    touchMode = true;

    if (anyModalOpen()) return;

    if (!welcomeDismissed) {
      dismissWelcome(false);
      return;
    }

    if (activeLookTouch === null) {
      activeLookTouch = e.pointerId;

      lastTouchX = e.clientX;
      lastTouchY = e.clientY;

      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (err) {
        // Ignore.
      }
    }

    return;
  }

  if (!welcomeDismissed) {
    dismissWelcome(false);
    return;
  }

  if (anyModalOpen()) return;

  dragging = true;

  dragLastX = e.clientX;
  dragLastY = e.clientY;
  dragDist = 0;

  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (err) {
    // Ignore.
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (
    document.pointerLockElement === canvas &&
    !paused
  ) {
    player.yaw -= e.movementX * 0.0022;

    player.pitch = clamp(
      player.pitch - e.movementY * 0.0022,
      -1.48,
      1.48
    );

    return;
  }

  if (e.pointerType === 'touch') {
    if (
      e.pointerId !== activeLookTouch ||
      paused
    ) {
      return;
    }

    const dx = e.clientX - lastTouchX;
    const dy = e.clientY - lastTouchY;

    lastTouchX = e.clientX;
    lastTouchY = e.clientY;

    player.yaw -= dx * 0.0044;

    player.pitch = clamp(
      player.pitch - dy * 0.0044,
      -1.48,
      1.48
    );

    return;
  }

  if (!dragging || paused) return;

  const dx = e.clientX - dragLastX;
  const dy = e.clientY - dragLastY;

  dragDist += Math.abs(dx) + Math.abs(dy);

  dragLastX = e.clientX;
  dragLastY = e.clientY;

  player.yaw -= dx * 0.003;

  player.pitch = clamp(
    player.pitch - dy * 0.003,
    -1.48,
    1.48
  );
});

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'touch') {
    if (e.pointerId === activeLookTouch) {
      activeLookTouch = null;
    }

    return;
  }

  const wasDrag = dragDist > 6;

  dragging = false;

  if (
    !wasDrag &&
    welcomeDismissed &&
    !anyModalOpen() &&
    document.pointerLockElement !== canvas &&
    !paused &&
    e.pointerType !== 'touch'
  ) {
    requestLockSafe();
  }
});

canvas.addEventListener('pointercancel', (e) => {
  if (e.pointerId === activeLookTouch) {
    activeLookTouch = null;
  }

  dragging = false;
});

// ---------------------------------------------------------------------------
// Mobile joystick
// ---------------------------------------------------------------------------
const joyZone = ui('joystick-zone');
const joyThumb = ui('joystick-thumb');

function updateJoy(clientX, clientY) {
  const r = joyZone.getBoundingClientRect();

  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;

  let dx = clientX - cx;
  let dy = clientY - cy;

  const maxR = 44;
  const d = Math.hypot(dx, dy);

  if (d > maxR) {
    dx = (dx / d) * maxR;
    dy = (dy / d) * maxR;
  }

  joyThumb.style.transform = `translate(${dx}px, ${dy}px)`;

  touchMove.x = dx / maxR;
  touchMove.y = -dy / maxR;
}

joyZone.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();

  audio.init();

  joyPointerId = e.pointerId;

  try {
    joyZone.setPointerCapture(e.pointerId);
  } catch (err) {
    // Ignore.
  }

  updateJoy(e.clientX, e.clientY);
});

joyZone.addEventListener('pointermove', (e) => {
  if (e.pointerId !== joyPointerId) return;

  e.preventDefault();

  updateJoy(e.clientX, e.clientY);
});

function releaseJoy(e) {
  if (e.pointerId !== joyPointerId) return;

  joyPointerId = null;

  touchMove.x = 0;
  touchMove.y = 0;

  joyThumb.style.transform = 'translate(0px, 0px)';
}

joyZone.addEventListener('pointerup', releaseJoy);
joyZone.addEventListener('pointercancel', releaseJoy);

// ---------------------------------------------------------------------------
// Mobile hold buttons
// ---------------------------------------------------------------------------
function bindHoldButton(id, flagName) {
  const el = ui(id);

  const on = (e) => {
    e.preventDefault();
    e.stopPropagation();

    audio.init();

    touchFlags[flagName] = true;

    el.classList.add('active');

    try {
      el.setPointerCapture(e.pointerId);
    } catch (err) {
      // Ignore.
    }
  };

  const off = (e) => {
    e.preventDefault();

    touchFlags[flagName] = false;

    el.classList.remove('active');
  };

  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
}

bindHoldButton('touch-up', 'up');
bindHoldButton('touch-down', 'down');
bindHoldButton('touch-boost', 'boost');

ui('touch-lamp').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleLamp();
});

// ---------------------------------------------------------------------------
// Physics
// ---------------------------------------------------------------------------
let boundaryToastCooldown = 0;

function stepPhysics(dt) {
  const canMove = welcomeDismissed && !anyModalOpen();

  let ix = 0;
  let iy = 0;
  let iz = 0;

  let boost = false;

  if (canMove) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) iz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) iz -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;

    if (keys.has('Space')) iy += 1;

    if (
      keys.has('KeyC') ||
      keys.has('ControlLeft') ||
      keys.has('ControlRight')
    ) {
      iy -= 1;
    }

    ix += touchMove.x;
    iz += touchMove.y;

    if (touchFlags.up) iy += 1;
    if (touchFlags.down) iy -= 1;

    boost =
      keys.has('ShiftLeft') ||
      keys.has('ShiftRight') ||
      touchFlags.boost;
  }

  // ---------------------------------------------------------
  // LEVEL 1 WALKING MOVEMENT
  // ---------------------------------------------------------
  if (currentLevel === 'level1') {
    const speed = boost ? 7.0 : 4.2;

    const forwardX = -Math.sin(player.yaw);
    const forwardZ = -Math.cos(player.yaw);

    const rightX = Math.cos(player.yaw);
    const rightZ = -Math.sin(player.yaw);

    let moveX = forwardX * iz + rightX * ix;
    let moveZ = forwardZ * iz + rightZ * ix;

    const moveLength = Math.hypot(moveX, moveZ);

    if (moveLength > 1) {
      moveX /= moveLength;
      moveZ /= moveLength;
    }

    player.pos.x += moveX * speed * dt;
    player.pos.z += moveZ * speed * dt;

    // Keep the player inside the corridor for now.
    player.pos.x = clamp(player.pos.x, 1194.75, 1205.25);
    player.pos.z = clamp(player.pos.z, -53, 47);

    // Indoor walking height.
    player.pos.y = 1.7;

    player.vel.set(
      moveX * speed,
      0,
      moveZ * speed
    );

    player.pitch = clamp(player.pitch, -1.2, 1.2);
    player.roll = lerp(player.roll, 0, Math.min(1, dt * 6));

    return;
  }

  // ---------------------------------------------------------
  // ORIGINAL UNDERWATER SWIMMING MOVEMENT
  // ---------------------------------------------------------
  const yaw = player.yaw;
  const pitch = player.pitch;

  const fx = -Math.sin(yaw) * Math.cos(pitch);
  const fy = Math.sin(pitch);
  const fz = -Math.cos(yaw) * Math.cos(pitch);

  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);

  const ax = fx * iz + rx * ix;
  const ay = fy * iz + iy;
  const az = fz * iz + rz * ix;

  const mag = Math.hypot(ax, ay, az);
  const accel = boost ? 76 : 36;

  if (mag > 0.001) {
    const scale = Math.min(1, mag) / mag;

    player.vel.x += ax * scale * accel * dt;
    player.vel.y += ay * scale * accel * dt;
    player.vel.z += az * scale * accel * dt;
  }

  const drag = Math.exp(-3.0 * dt);

  player.vel.multiplyScalar(drag);

  player.vel.y +=
    0.32 * dt * (1 - clamp(Math.abs(iy), 0, 1));

  player.pos.addScaledVector(player.vel, dt);

  resolveColliders(player.pos, player.vel, 1.15);
  constrainCaveFull(player.pos, player.vel, 1.05);

  const floorY = getFloorHeight(
    player.pos.x,
    player.pos.z
  );

  if (player.pos.y < floorY + 1.75) {
    player.pos.y = floorY + 1.75;

    if (player.vel.y < 0) {
      player.vel.y = 0;
    }
  }

  if (player.pos.y > -1.5) {
    player.pos.y = -1.5;

    if (player.vel.y > 0) {
      player.vel.y = 0;
    }
  }

  const r = Math.hypot(
    player.pos.x,
    player.pos.z
  );

  if (r > WORLD_RADIUS) {
    const push = (r - WORLD_RADIUS) * 2.2;

    player.pos.x -= (player.pos.x / r) * push * dt;
    player.pos.z -= (player.pos.z / r) * push * dt;

    if (simT > boundaryToastCooldown) {
      boundaryToastCooldown = simT + 45;

      showToast(
        'UNCHARTED WATERS',
        'Turning back from open abyss',
        'Strong offshore currents push divers back toward surveyed sector 07.',
        3600
      );
    }

    if (r > WORLD_RADIUS + 80) {
      const k = (WORLD_RADIUS + 80) / r;

      player.pos.x *= k;
      player.pos.z *= k;
    }
  }

  const targetRoll = -clamp(ix, -1, 1) * 0.055;

  player.roll = lerp(
    player.roll,
    targetRoll,
    Math.min(1, dt * 4)
  );
}
// ---------------------------------------------------------------------------
// Lamp, sonar, discovery, toasts, travel, modals
// ---------------------------------------------------------------------------
function toggleLamp() {
  if (currentLevel === 'level1') return;

  player.lampUserToggled = true;
  player.lampOn = !player.lampOn;

  ui('btn-lamp').setAttribute(
    'aria-pressed',
    String(player.lampOn)
  );
}

function triggerSonar() {
  if (currentLevel === 'level1') return;

  sonarStartT = simT;
  sonarSphere.position.copy(player.pos);

  audio.init();
  audio.ping();
}

// ---------------------------------------------------------------------------
// LEVEL TRANSITIONS
// ---------------------------------------------------------------------------
function enterLevel1() {
  dismissWelcome(false);

  closeModal('map-modal');
  closeModal('help-modal');

  if (loreReader.style.display === 'flex') {
    loreSystem.closeDocument();
  }

  currentLevel = 'level1';

  level1.visible = true;

  player.pos.set(1200, 1.7, 42);
  player.vel.set(0, 0, 0);

  player.yaw = 0;
  player.pitch = 0;
  player.roll = 0;

  player.lampOn = false;
  player.lampUserToggled = false;

  keys.clear();

  if (document.pointerLockElement === canvas) {
    try {
      document.exitPointerLock();
    } catch (e) {
      // Ignore.
    }
  }

  showToast(
    'LEVEL 01',
    'THE FLOODED COMPLEX',
    'An abandoned facility. Something is wrong here.',
    5000
  );

  updateResumePill();
}

function returnToOcean() {
  if (currentLevel !== 'level1') return;

  currentLevel = 'ocean';
  level1.visible = false;

  const gate = WAYPOINTS.find((w) => w.id === 'gate');

  if (gate) {
    player.pos.copy(gate.pos);
    player.yaw = gate.yaw;
    player.pitch = gate.pitch;
  } else {
    player.pos.copy(WAYPOINTS[0].pos);
    player.yaw = WAYPOINTS[0].yaw;
    player.pitch = WAYPOINTS[0].pitch;
  }

  player.vel.set(0, 0, 0);
  player.roll = 0;

  player.lampOn = false;
  player.lampUserToggled = false;

  keys.clear();

  showToast(
    'EXPEDITION',
    'RETURNED TO THE OCEAN',
    'The Gate of Thalassa is behind you.',
    3500
  );
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------
let discovered = new Set(['reef']);

try {
  const saved = JSON.parse(
    localStorage.getItem('abyssal.discovered') || 'null'
  );

  if (Array.isArray(saved)) {
    saved.forEach((id) => discovered.add(id));
  }
} catch (e) {
  // Storage unavailable.
}

function saveDiscovered() {
  try {
    localStorage.setItem(
      'abyssal.discovered',
      JSON.stringify([...discovered])
    );
  } catch (e) {
    // Ignore.
  }
}

function showToast(
  overline,
  title,
  sub,
  duration = 3800
) {
  const root = ui('toast-root');

  while (root.children.length >= 2) {
    root.firstElementChild.remove();
  }

  const el = document.createElement('div');

  el.className = 'toast';

  el.innerHTML = `
    <div class="t-over"></div>
    <div class="t-title"></div>
    <div class="t-sub"></div>
  `;

  el.children[0].textContent = overline;
  el.children[1].textContent = title;
  el.children[2].textContent = sub || '';

  root.appendChild(el);

  setTimeout(() => {
    el.classList.add('fade-out');

    setTimeout(() => {
      el.remove();
    }, 480);
  }, duration);
}

let travelling = false;

function teleportPlayer(
  pos,
  yaw,
  pitch,
  label,
  overline = 'EXPEDITION TRAVEL'
) {
  const veil = ui('teleport-veil');

  if (paused) {
    player.pos.copy(pos);
    player.vel.set(0, 0, 0);

    player.yaw = yaw;
    player.pitch = pitch;
    player.roll = 0;

    return;
  }

  travelling = true;
  veil.classList.add('active');

  setTimeout(() => {
    player.pos.copy(pos);

    const fy = getFloorHeight(pos.x, pos.z);

    if (pos.y < fy + 2.2) {
      player.pos.y = fy + 2.2;
    }

    player.vel.set(0, 0, 0);

    player.yaw = yaw;
    player.pitch = pitch;
    player.roll = 0;

    setTimeout(() => {
      veil.classList.remove('active');
      travelling = false;
    }, 70);
      }, 240);

  if (label) {
    showToast(
      overline,
      label,
      `Depth ${(-pos.y).toFixed(0)} m · Sector 07`,
      3200
    );
  }
}

function travelToWaypoint(w) {
  closeModal('map-modal');
  closeModal('help-modal');

  dismissWelcome(false);

  teleportPlayer(
    w.pos,
    w.yaw,
    w.pitch,
    w.title,
    w.zone.toUpperCase()
  );

  ui('waypoint-dock')
    .querySelectorAll('.wp-chip')
    .forEach((b) => {
      b.classList.toggle(
        'active',
        b.dataset.id === w.id
      );
    });
}

function updateDiscovery() {
  if (currentLevel !== 'ocean') return;

  for (const w of WAYPOINTS) {
    if (discovered.has(w.id)) continue;

    const d = Math.hypot(
      player.pos.x - w.pos.x,
      (player.pos.y - w.pos.y) * 1.4,
      player.pos.z - w.pos.z
    );

    if (d < 52) {
      discovered.add(w.id);

      saveDiscovered();

      showToast(
        'SITE DISCOVERED',
        w.title,
        `${w.zone} · ${w.depthLabel}`,
        4400
      );

      buildSiteList();
    }
  }
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------
function toggleModal(id) {
  if (ui(id).classList.contains('hidden')) {
    openModal(id);
  } else {
    closeModal(id);
  }
}

function toggleMapModal() {
  toggleModal('map-modal');
}

function openModal(id) {
  ['map-modal', 'help-modal'].forEach((other) => {
    if (other !== id) {
      closeModal(other);
    }
  });

  ui(id).classList.remove('hidden');

  if (welcomeDismissed) {
    ui('welcome').style.display = 'none';
  }

  keys.clear();

  if (document.pointerLockElement === canvas) {
    try {
      document.exitPointerLock();
    } catch (e) {
      // Ignore.
    }
  }

  if (id === 'map-modal') {
    buildSiteList();
    drawSonarMap();
  }

  updateResumePill();
}

function closeModal(id) {
  ui(id).classList.add('hidden');
  updateResumePill();
}

// ---------------------------------------------------------------------------
// Waypoint dock and site list
// ---------------------------------------------------------------------------
function buildWaypointDock() {
  const dock = ui('waypoint-dock');

  dock.innerHTML = '';

  WAYPOINTS.forEach((w, i) => {
    const btn = document.createElement('button');

    btn.type = 'button';

    btn.className =
      'wp-chip' + (w.id === 'reef' ? ' active' : '');

    btn.dataset.id = w.id;

    btn.innerHTML = `
      <span class="num">0${i + 1}</span>
      <span></span>
    `;

    btn.children[1].textContent = w.short;

    btn.title = `${w.title} (${w.depthLabel}) — press ${i + 1}`;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      travelToWaypoint(w);
    });

    dock.appendChild(btn);
  });
}

function buildSiteList() {
  const list = ui('site-list');

  if (!list) return;

  list.innerHTML = '';

  WAYPOINTS.forEach((w) => {
    const card = document.createElement('div');

    card.className = 'site-card';

    const isLogged = discovered.has(w.id);

    card.innerHTML = `
      <div class="site-card-top">
        <span class="site-card-title"></span>
        <span class="site-card-depth"></span>
      </div>

      <p class="site-card-blurb"></p>

      <div class="site-card-foot">
        <span class="site-status ${isLogged ? 'logged' : ''}"></span>
        <button type="button" class="site-visit-btn">
          Dive Here
        </button>
      </div>
    `;

    card.querySelector('.site-card-title').textContent = w.title;
    card.querySelector('.site-card-depth').textContent = w.depthLabel;
    card.querySelector('.site-card-blurb').textContent = w.blurb;

    const st = card.querySelector('.site-status');

    st.textContent = isLogged
      ? '✓ LOGGED'
      : w.zone.toUpperCase();

    card.querySelector('.site-visit-btn').addEventListener(
      'click',
      () => travelToWaypoint(w)
    );

    list.appendChild(card);
  });

  ui('compass-sites-count').textContent =
    `${discovered.size} / ${WAYPOINTS.length} sites logged`;
}

// ---------------------------------------------------------------------------
// Compass ribbon
// ---------------------------------------------------------------------------
const compassCanvas = ui('compass-canvas');
const cctx = compassCanvas.getContext('2d');

const CARDINALS = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW'
};

function wrapDeg(d) {
  return ((d + 180) % 360 + 360) % 360 - 180;
}

function drawCompass() {
  const W = compassCanvas.width;
  const H = compassCanvas.height;

  cctx.clearRect(0, 0, W, H);

  const heading =
    ((-player.yaw * 180 / Math.PI) % 360 + 360) % 360;

  const span = 60;

  const xFor = (degOffset) =>
    W / 2 + (degOffset / span) * (W * 0.47);

  cctx.font = '700 21px ui-monospace, monospace';
  cctx.textAlign = 'center';
  cctx.textBaseline = 'top';

  for (let deg = 0; deg < 360; deg += 15) {
    const off = wrapDeg(deg - heading);

    if (Math.abs(off) > span) continue;

    const x = xFor(off);
    const major = deg % 45 === 0;

    cctx.strokeStyle = major
      ? 'rgba(160, 245, 255, 0.85)'
      : 'rgba(140, 225, 245, 0.35)';

    cctx.lineWidth = 3;

    cctx.beginPath();
    cctx.moveTo(x, 2);
    cctx.lineTo(x, major ? 12 : 8);
    cctx.stroke();

    if (CARDINALS[deg] !== undefined) {
      cctx.fillStyle =
        CARDINALS[deg] === 'N'
          ? '#67f2ff'
          : '#d5f8ff';

      cctx.fillText(CARDINALS[deg], x, 15);
    }
  }

  const sonarRecent = (simT - sonarStartT) < 9;

  WAYPOINTS.forEach((w) => {
    const dx = w.pos.x - player.pos.x;
    const dz = w.pos.z - player.pos.z;

    if (Math.hypot(dx, dz) < 14) return;

    const poiBrg = Math.atan2(dx, -dz) * 180 / Math.PI;
    const off = wrapDeg(poiBrg - heading);

    if (Math.abs(off) > span) return;

    const x = xFor(off);
    const lit = discovered.has(w.id) || sonarRecent;

    cctx.fillStyle = lit
      ? '#67f2ff'
      : 'rgba(180, 230, 245, 0.45)';

    cctx.beginPath();
    cctx.moveTo(x, 62);
    cctx.lineTo(x + 8, 54);
    cctx.lineTo(x, 46);
    cctx.lineTo(x - 8, 54);
    cctx.closePath();
    cctx.fill();
  });

  cctx.strokeStyle = '#ffffff';
  cctx.lineWidth = 3;

  cctx.beginPath();
  cctx.moveTo(W / 2, 0);
  cctx.lineTo(W / 2, 18);
  cctx.stroke();

  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

  const dirName = dirs[Math.round(heading / 45) % 8];

  ui('compass-brg').textContent =
    `${String(Math.round(heading)).padStart(3, '0')}° ${dirName}`;
}

// ---------------------------------------------------------------------------
// Bathymetric sonar chart
// ---------------------------------------------------------------------------
const MAP_HALF = 660;

const mapBase = document.createElement('canvas');

mapBase.width = 384;
mapBase.height = 384;

function worldToMap(x, z, size = 640) {
  return [
    (x / MAP_HALF * 0.5 + 0.5) * size,
    (z / MAP_HALF * 0.5 + 0.5) * size
  ];
}

function buildMapBase() {
  const N = mapBase.width;

  const ctx = mapBase.getContext('2d');
  const img = ctx.createImageData(N, N);
  const d = img.data;

  for (let j = 0; j < N; j++) {
    const z = (j / (N - 1) * 2 - 1) * MAP_HALF;

    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1) * 2 - 1) * MAP_HALF;

      const h = getFloorHeight(x, z);

      let r, g, b;

      if (h > -26) {
        const t = clamp((h + 38) / 12, 0, 1);

        r = lerp(36, 92, t);
        g = lerp(160, 222, t);
        b = lerp(168, 206, t);
      } else if (h > -60) {
        const t = (h + 60) / 34;

        r = lerp(22, 36, t);
        g = lerp(112, 160, t);
        b = lerp(146, 168, t);
      } else if (h > -120) {
        const t = (h + 120) / 60;

        r = lerp(12, 22, t);
        g = lerp(62, 112, t);
        b = lerp(102, 146, t);
      } else {
        const t = clamp((h + 215) / 95, 0, 1);

        r = lerp(5, 12, t);
        g = lerp(24, 62, t);
        b = lerp(46, 102, t);
      }

      const contour = Math.abs(
        ((h / 12) % 1 + 1) % 1 - 0.5
      );

      const lineBoost = contour > 0.46 ? 16 : 0;

      const k = (j * N + i) * 4;

      d[k] = clamp(r + lineBoost, 0, 255);
      d[k + 1] = clamp(g + lineBoost, 0, 255);
      d[k + 2] = clamp(b + lineBoost * 0.8, 0, 255);
      d[k + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
}

buildMapBase();

const sonarMapCanvas = ui('sonar-map');

function drawSonarMap() {\
  const ctx = sonarMapCanvas.getContext('2d');
  const S = sonarMapCanvas.width;

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(mapBase, 0, 0, S, S);

  ctx.save();

  ctx.strokeStyle = 'rgba(110, 245, 255, 0.85)';
  ctx.lineWidth = 3;
  ctx.setLineDash([5, 4]);

  caveCurves.forEach((cc) => {
    ctx.beginPath();

    for (let i = 0; i <= 60; i++) {
      const p = cc.curve.getPointAt(i / 60);
      const [mx, my] = worldToMap(p.x, p.z, S);

      if (i === 0) {
        ctx.moveTo(mx, my);
      } else {
        ctx.lineTo(mx, my);
      }
    }

    ctx.stroke();
  });

  ctx.restore();

  ctx.font = '700 13px ui-monospace, monospace';
  ctx.textBaseline = 'middle';

  WAYPOINTS.forEach((w, i) => {
    const [mx, my] = worldToMap(w.pos.x, w.pos.z, S);

    ctx.beginPath();
    ctx.arc(mx, my, 13, 0, Math.PI * 2);

    ctx.fillStyle = discovered.has(w.id)
      ? 'rgba(40, 220, 240, 0.92)'
      : 'rgba(5, 34, 52, 0.92)';

    ctx.fill();

    ctx.lineWidth = 2;
    ctx.strokeStyle = '#67f2ff';
    ctx.stroke();

    ctx.fillStyle = discovered.has(w.id)
      ? '#032430'
      : '#d7fbff';

    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), mx, my + 1);

    const LBL_POS = {
      reef: [-20, 2, 'right'],
      glow: [-20, 12, 'right'],
      caves: [-20, 2, 'right'],
      spires: [20, 10, 'left'],
      ruins: [-20, -4, 'right'],
      station: [0, -26, 'center'],
      trench: [20, -8, 'left'],
      gate: [0, 32, 'center'],
    };

    const [ox, oy, align] =
      LBL_POS[w.id] || [20, 0, 'left'];

    ctx.font = '600 12px system-ui, sans-serif';

    const label = w.short;
    const tw = ctx.measureText(label).width;

    let tx = mx + ox;
    let rx = mx + ox;

    if (align === 'right') {
      rx = mx + ox - tw - 9;
      tx = rx + 5;
    } else if (align === 'center') {
      rx = mx - tw / 2 - 5;
      tx = mx;
      ctx.textAlign = 'center';
    }

    if (align !== 'center') {
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = 'rgba(2, 18, 28, 0.82)';

    ctx.beginPath();
    ctx.roundRect(rx, my + oy - 10, tw + 10, 20, 5);
    ctx.fill();

    ctx.fillStyle = '#d9fbff';

    ctx.fillText(
      label,
      align === 'center' ? mx : tx,
      my + oy + 0.5
    );

    ctx.font = '700 13px ui-monospace, monospace';
  });

  const sAge = simT - sonarStartT;

  if (sAge >= 0 && sAge < 2.5) {
    const [px, py] = worldToMap(
      player.pos.x,
      player.pos.z,
      S
    );

    const rr = (sAge / 2.5) * (S * 0.28);

    ctx.beginPath();
    ctx.arc(px, py, rr, 0, Math.PI * 2);

    ctx.strokeStyle =
      `rgba(103, 242, 255, ${(1 - sAge / 2.5) * 0.8})`;

    ctx.lineWidth = 3;
    ctx.stroke();
  }

  const [px, py] = worldToMap(
    player.pos.x,
    player.pos.z,
    S
  );

  const fx = -Math.sin(player.yaw);
  const fz = -Math.cos(player.yaw);

  const ang = Math.atan2(fx, -fz);

  ctx.save();

  ctx.translate(px, py);
  ctx.rotate(ang);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-22, -46);
  ctx.lineTo(22, -46);
  ctx.closePath();

  ctx.fillStyle = 'rgba(103, 242, 255, 0.16)';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(0, -12);
  ctx.lineTo(9, 9);
  ctx.lineTo(-9, 9);
  ctx.closePath();

  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.strokeStyle = '#67f2ff';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();

  ui('map-coords').textContent =
    `${Math.round(player.pos.x)}, ${Math.round(player.pos.z)} m`;
}

sonarMapCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();

  if (currentLevel !== 'ocean') return;

  const r = sonarMapCanvas.getBoundingClientRect();

  const nx = (e.clientX - r.left) / r.width;
  const ny = (e.clientY - r.top) / r.height;

  const wx = (nx - 0.5) * 2 * MAP_HALF;
  const wz = (ny - 0.5) * 2 * MAP_HALF;

  audio.init();

  let nearest = null;
  let bestD = 60;

  for (const w of WAYPOINTS) {
    const d = Math.hypot(
      w.pos.x - wx,
      w.pos.z - wz
    );

    if (d < bestD) {
      bestD = d;
      nearest = w;
    }
  }

  if (nearest) {
    travelToWaypoint(nearest);
    return;
  }

  const fy = getFloorHeight(wx, wz);

  const dest = new THREE.Vector3(
    wx,
    fy + 7,
    wz
  );

  let nearAny = WAYPOINTS[0];
  let minDist = Infinity;

  for (const w of WAYPOINTS) {
    const d = Math.hypot(
      w.target.x - wx,
      w.target.z - wz
    );

    if (d < minDist) {
      minDist = d;
      nearAny = w;
    }
  }

  const dx = nearAny.target.x - wx;
  const dz = nearAny.target.z - wz;

  const yaw = Math.atan2(-dx, -dz);

  teleportPlayer(
    dest,
    yaw,
    -0.12,
    `Free-Dive Point (${Math.round(wx)}, ${Math.round(wz)})`,
    'SONAR CHART DIVE'
  );

  closeModal('map-modal');
});

// ---------------------------------------------------------------------------
// UI button bindings
// ---------------------------------------------------------------------------
ui('btn-dive').addEventListener('click', () => {
  dismissWelcome(true);
});

ui('btn-freelook').addEventListener('click', () => {
  dismissWelcome(false);
});

ui('btn-resume').addEventListener('click', () => {
  audio.init();
  requestLockSafe();
});

ui('btn-explore').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleModal('map-modal');
});

ui('btn-close-map').addEventListener('click', () => {
  closeModal('map-modal');
});

ui('btn-help').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleModal('help-modal');
});

ui('btn-close-help').addEventListener('click', () => {
  closeModal('help-modal');
});

ui('btn-sonar').addEventListener('click', (e) => {
  e.stopPropagation();
  triggerSonar();
});

ui('btn-lamp').addEventListener('click', (e) => {
  e.stopPropagation();

  audio.init();
  toggleLamp();
});

ui('btn-audio').addEventListener('click', (e) => {
  e.stopPropagation();

  audio.init();

  const nowMuted = audio.setMuted(!audio.muted);

  ui('btn-audio').setAttribute(
    'aria-pressed',
    String(!nowMuted)
  );

  showToast(
    'AUDIO',
    nowMuted ? 'Sound muted' : 'Underwater audio enabled',
    nowMuted
      ? ''
      : 'Procedural ambience · bubbles · cave echoes · whale calls',
    2200
  );
});

['map-modal', 'help-modal'].forEach((id) => {
  ui(id).addEventListener('click', (e) => {
    if (e.target === ui(id)) {
      closeModal(id);
    }
  });
});

// ---------------------------------------------------------------------------
// Quality presets
// ---------------------------------------------------------------------------
let qualityMode = 'auto';

let dprCap = Math.min(devicePixelRatio || 1, 1.15);

let autoLevel = 0;
let fpsEMA = 60;
let qualityTimer = 0;
let startupWarmup = 0;

function updateDPR() {
  renderer.setPixelRatio(dprCap);
  composer.setPixelRatio(dprCap);

  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);

  snow.uniforms.uPixelRatio.value = dprCap;
  bubbles.uniforms.uPixelRatio.value = dprCap;
  flora.halos.uniforms.uPixelRatio.value = dprCap;
  structures.ventPlumeUniforms.uPixelRatio.value = dprCap;
}

function updateQualityLabels() {
  const label = qualityMode.toUpperCase();

  ui('quality-label').textContent = label;

  ui('btn-quality-modal').textContent =
    `Graphics: ${qualityMode[0].toUpperCase() + qualityMode.slice(1)}`;
}

function applyQuality(mode) {
  qualityMode = mode;
  autoLevel = 0;

  if (mode === 'high') {
    dprCap = Math.min(devicePixelRatio || 1, 1.5);
    useComposer = true;
    flora.setRatio(1.0);
  } else if (mode === 'medium') {
    dprCap = Math.min(devicePixelRatio || 1, 1.15);
    useComposer = true;
    flora.setRatio(0.85);
  } else if (mode === 'low') {
    dprCap = Math.min(devicePixelRatio || 1, 0.85);
    useComposer = false;
    flora.setRatio(0.5);
  } else {
    dprCap = Math.min(devicePixelRatio || 1, 1.15);
    useComposer = true;
    flora.setRatio(0.85);
  }

  updateDPR();
  updateQualityLabels();
}

function cycleQuality() {
  const order = ['auto', 'high', 'medium', 'low'];

  const next =
    order[(order.indexOf(qualityMode) + 1) % order.length];

  applyQuality(next);

  showToast(
    'GRAPHICS',
    `Quality: ${next[0].toUpperCase() + next.slice(1)}`,
    next === 'low'
      ? 'Bloom off, lighter coral density — best for older Chromebooks.'
      : next === 'high'
        ? 'Full coral density, higher resolution & bloom.'
        : 'Optimized balance for smooth underwater exploration.',
        2600
  );
}

ui('btn-quality').addEventListener('click', (e) => {
  e.stopPropagation();
  cycleQuality();
});

ui('btn-quality-modal').addEventListener('click', (e) => {
  e.stopPropagation();
  cycleQuality();
});

function stepAutoQuality(dir) {
  const nextLevel = clamp(autoLevel + dir, 0, 4);

  if (nextLevel === autoLevel) return;

  autoLevel = nextLevel;

  if (autoLevel <= 1) {
    dprCap = autoLevel === 1
      ? Math.min(devicePixelRatio || 1, 0.9)
      : Math.min(devicePixelRatio || 1, 1.15);

    flora.setRatio(0.85);
    useComposer = true;
  } else if (autoLevel === 2) {
    dprCap = Math.min(devicePixelRatio || 1, 0.9);

    flora.setRatio(0.62);
    useComposer = true;
  } else if (autoLevel === 3) {
    dprCap = 0.82;

    flora.setRatio(0.62);
    useComposer = false;
  } else {
    dprCap = 0.8;

    flora.setRatio(0.45);
    useComposer = false;
  }

  updateDPR();
}

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------
function resize() {
  const w = innerWidth;
  const h = innerHeight;

  camera.aspect = w / h;
  camera.fov = camera.aspect < 0.85 ? 78 : 66;

  camera.updateProjectionMatrix();

  updateDPR();
}

window.addEventListener('resize', () => {
  resize();

  if (paused) {
    sample(simT);
    updateAtmosphere(2, simT);
    drawScene();
  }
});

// ---------------------------------------------------------------------------
// HUD updates
// ---------------------------------------------------------------------------
const ZONE_CODES = {
  reef: 'EPI',
  twilight: 'MESO',
  glow: 'BIO',
  caves: 'KARST',
  station: 'BASE',
  ruins: 'RUIN',
  trench: 'BATHY',
  spires: 'BAS',
  gate: '???',
  abyss: 'BATHY',
};

const BRG_DIRS = [
  'N',
  'NE',
  'E',
  'SE',
  'S',
  'SW',
  'W',
  'NW'
];

function updateHUD() {
  if (currentLevel === 'level1') {
    document.body.dataset.uiTheme = 'liminal';

    ui('depth-val').textContent = '--';
    ui('temp-val').textContent = '--';
    ui('press-val').textContent = '--';
    ui('speed-val').textContent = player.vel.length().toFixed(1);

    ui('light-bar-fill').style.width = '12%';

    ui('biome-name').textContent = 'THE FLOODED COMPLEX';
    ui('biome-sub').textContent = 'LEVEL 01 · UNKNOWN FACILITY';
    ui('zone-code').textContent = 'LIM';

    ui('m-depth').textContent = 'LEVEL 01';
    ui('m-temp').textContent = '--';

    ui('m-brg').textContent =
      BRG_DIRS[
        Math.round(
          (((-player.yaw * 180 / Math.PI) % 360 + 360) % 360) / 45
        ) % 8
      ];

    ui('btn-lamp').setAttribute(
      'aria-pressed',
      'false'
    );

    drawCompass();

    return;
  }

  const depth = Math.max(0, -player.pos.y);

  const temp = 3.8 + 22.5 * Math.exp(-depth / 38);
  const press = 1 + depth / 10;
  const speed = player.vel.length();

  ui('depth-val').textContent = depth.toFixed(1);
  ui('temp-val').textContent = `${temp.toFixed(1)}°`;
  ui('press-val').textContent = press.toFixed(1);
  ui('speed-val').textContent = speed.toFixed(1);

  ui('light-bar-fill').style.width =
    `${clamp(100 * Math.exp(-depth / 44) * (1 - caveFactorSmooth * 0.88), 2, 100)}%`;

  const z = getZoneInfo(
    player.pos.x,
    player.pos.y,
    player.pos.z
  );

  const uiThemeByZone = {
    reef: 'ocean',
    twilight: 'deep',
    glow: 'deep',
    caves: 'deep',
    station: 'facility',
    ruins: 'archive',
    trench: 'deep',
    spires: 'deep',
    gate: 'gate',
    abyss: 'deep'
  };

  document.body.dataset.uiTheme = uiThemeByZone[z.id] || 'ocean';

  ui('biome-name').textContent = z.name;
  ui('biome-sub').textContent = z.subtitle;
  ui('zone-code').textContent = ZONE_CODES[z.id] || 'EPI';

  ui('m-depth').textContent = `${depth.toFixed(1)}m`;
  ui('m-temp').textContent = `${temp.toFixed(1)}°C`;

  const heading =
    ((-player.yaw * 180 / Math.PI) % 360 + 360) % 360;

  ui('m-brg').textContent =
    BRG_DIRS[Math.round(heading / 45) % 8];

  ui('btn-lamp').setAttribute(
    'aria-pressed',
    String(player.lampOn)
  );

  drawCompass();
}

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------
renderer.info.autoReset = false;

function drawScene() {
  renderer.info.reset();

  if (useComposer) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

function updateSonarVisual() {
  if (currentLevel === 'level1') {
    sonarSphere.visible = false;
    return;
  }

  const age = simT - sonarStartT;

  if (age >= 0 && age < 2.5) {
    sonarSphere.visible = true;

    sonarSphere.position.copy(player.pos);

    const s = 2 + age * 64;

    sonarSphere.scale.setScalar(s);

    sonarMat.uniforms.uOpacity.value =
      Math.pow(1 - age / 2.5, 1.6) * 0.42;
  } else {
    sonarSphere.visible = false;
  }
}

let hudTimer = 0;
let discoveryTimer = 0;
let mapTimer = 0;

// ---------------------------------------------------------------------------
// Developer probes
// ---------------------------------------------------------------------------
window.__seek = (t) => {
  const v = Number(t);

  paused = true;
  acc = 0;

  const tv = Number.isFinite(v) && v > 0 ? v : 0;

  document.body.classList.add('probe-paused');

  sample(tv);
  updateSonarVisual();

  loreSystem.update(0, player.pos, simT);

  updateAtmosphere(2, simT);

  drawScene();
};

window.__play = () => {
  paused = false;

  document.body.classList.remove('probe-paused');
};

window.__gameProbe = () => ({
  x: player.pos.x,
  y: player.pos.y,
  z: player.pos.z,

  depth: -player.pos.y,

  yaw: player.yaw,
  pitch: player.pitch,

  lampOn: player.lampOn,
  quality: qualityMode,
  composer: useComposer,

  level: currentLevel,

  zone: currentLevel === 'level1'
    ? 'level1'
    : getZoneInfo(
        player.pos.x,
        player.pos.y,
        player.pos.z
      ).id,

  calls: renderer.info.render.calls,
  triangles: renderer.info.render.triangles,

  paused,
  simT,
});

// ---------------------------------------------------------------------------
// URL starting positions
// ---------------------------------------------------------------------------
if (params.get('level') === '1') {
  currentLevel = 'level1';

  level1.visible = true;

  player.pos.set(1200, 1.7, 42);
  player.vel.set(0, 0, 0);

  player.yaw = 0;
  player.pitch = 0;
  player.roll = 0;

  welcomeDismissed = true;

  ui('welcome').style.display = 'none';
}

if (params.has('view')) {
  const id = params.get('view');

  const w = WAYPOINTS.find(
    (item) => item.id === id
  );

  if (w) {
    currentLevel = 'ocean';
    level1.visible = false;

    player.pos.copy(w.pos);
    player.yaw = w.yaw;
    player.pitch = w.pitch;
    player.roll = 0;
  }

  welcomeDismissed = true;

  ui('welcome').style.display = 'none';
}

if (
  params.has('x') ||
  params.has('y') ||
  params.has('z')
) {
  if (params.has('x')) {
    player.pos.x = Number(params.get('x'));
  }

  if (params.has('y')) {
    player.pos.y = Number(params.get('y'));
  }

  if (params.has('z')) {
    player.pos.z = Number(params.get('z'));
  }

  if (params.has('yaw')) {
    player.yaw = Number(params.get('yaw'));
  }

  if (params.has('pitch')) {
    player.pitch = Number(params.get('pitch'));
  }

  welcomeDismissed = true;

  ui('welcome').style.display = 'none';
}

if (params.get('hud') === '0') {
  document.body.classList.add('hud-hidden');

  welcomeDismissed = true;

  ui('welcome').style.display = 'none';
}

// ---------------------------------------------------------------------------
// Initial setup
// ---------------------------------------------------------------------------
buildWaypointDock();
buildSiteList();

applyQuality('auto');

sample(0);

updateAtmosphere(2, 0);
updateSonarVisual();

loreSystem.update(0, player.pos, simT);

updateHUD();
drawScene();

window.__SCENE_READY__ = true;

const tParam = params.get('t');

if (tParam !== null) {
  window.__seek(Number(tParam));
}

// ---------------------------------------------------------------------------
// Main animation loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  if (paused) return;

  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.1);

  if (!paused) {
    startupWarmup += dt;
    acc += dt;

    let steps = 0;
        while (acc >= STEP && steps < 8) {
      stepPhysics(STEP);

      acc -= STEP;
      simT += STEP;

      steps++;
    }

    sample(simT);
  }

  const cf = updateAtmosphere(dt, simT);

  if (!paused) {
    updateSonarVisual();

    // LORE SYSTEM
    if (currentLevel === 'ocean') {
      loreSystem.update(dt, player.pos, simT);
    } else {
      lorePrompt.style.display = 'none';
    }

    hudTimer += dt;

    if (hudTimer > 0.12) {
      hudTimer = 0;
      updateHUD();
    }

    discoveryTimer += dt;

    if (discoveryTimer > 0.3) {
      discoveryTimer = 0;
      updateDiscovery();
    }

    if (!ui('map-modal').classList.contains('hidden')) {
      mapTimer += dt;

      if (mapTimer > 0.12) {
        mapTimer = 0;
        drawSonarMap();
      }
    }

    if (welcomeDismissed && currentLevel === 'ocean') {
      audio.update(
        dt,
        -player.pos.y,
        cf,
        player.vel.length()
      );
    }

    if (rawDt > 0 && rawDt < 0.5) {
      fpsEMA = lerp(
        fpsEMA,
        1 / rawDt,
        0.06
      );
    }

    qualityTimer += dt;

    if (
      qualityMode === 'auto' &&
      qualityTimer > 4 &&
      startupWarmup > 5 &&
      !document.hidden
    ) {
      qualityTimer = 0;

      if (fpsEMA < 33 && autoLevel < 4) {
        stepAutoQuality(1);
      }
    }
  }

  drawScene();
});
