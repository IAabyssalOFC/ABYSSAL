import * as THREE from 'three';
import { clamp, lerp, smoothstep, fbm2, noise2 } from './core.js';

// ---------------------------------------------------------------------------
// Macro layout constants
// ---------------------------------------------------------------------------
export const WORLD_RADIUS = 860;      // soft boundary for divers
export const SURFACE_Y = 0;

export function trenchCenterX(z) {
  return 322 + 34 * Math.sin(z * 0.0052) + 13 * Math.sin(z * 0.0127);
}

// Flattened terraces where man-made structures sit
const PADS = [
  { x: -165, z: -125, r: 78, blend: 55, y: -50 },   // Sunken Quarter
  { x: 176, z: -102, r: 62, blend: 48, y: -64 },    // Station Kronos-7
  { x: 108, z: 128, r: 58, blend: 45, y: -40 },     // Basalt Choir plateau
];

export function baseTerrainHeight(x, z) {
  // Domain-warped seabed
  const wx = x + 28 * noise2(x * 0.004 + 3.1, z * 0.004);
  const wz = z + 28 * noise2(x * 0.004, z * 0.004 + 7.7);

  // Gentle sunlit reef shelf in the middle, deepening outward
  const r = Math.hypot(x, z);
  let h = -19.5 - 26 * smoothstep(110, 430, r) - 34 * smoothstep(380, 820, r);

  // Undulating sand dunes & reef mounds
  h += fbm2(wx * 0.011, wz * 0.011, 4) * 7.5;
  h += fbm2(x * 0.045 + 11, z * 0.045, 3) * 1.7;

  // Coral bommie mounds in shallow basin
  const moundN = noise2(x * 0.028 - 5, z * 0.028 + 2);
  if (moundN > 0.15) h += (moundN - 0.15) * 26 * (1 - smoothstep(140, 260, r));

  // Cave headland mountain ridge around (-205, 228)
  const caveRidgeD = Math.hypot((x + 204) * 0.85, (z - 228) * 1.05);
  const ridgeHeight = 26 * (1 - smoothstep(25, 125, caveRidgeD)) + fbm2(x * 0.03, z * 0.03, 3) * 5;
  h = Math.max(h, lerp(h, -28 + fbm2(x * 0.04, z * 0.04, 3) * 4, smoothstep(120, 35, caveRidgeD)) + ridgeHeight * 0.18);

  // Glow garden gentle basin
  const glowD = Math.hypot(x + 58, z - 170);
  h -= 27 * (1 - smoothstep(55, 165, glowD));

  // Ruins & station pads (smooth terraces)
  for (const p of PADS) {
    const d = Math.hypot(x - p.x, z - p.z);
    const w = 1 - smoothstep(p.r, p.r + p.blend, d);
    h = lerp(h, p.y + fbm2(x * 0.04, z * 0.04, 2) * 0.8, w);
  }

  // The Kronos Deep Trench rift
  const tcx = trenchCenterX(z);
  const dTrench = Math.abs(x - tcx);
  const riftActive = 1 - smoothstep(330, 480, Math.abs(z));
  if (dTrench < 170) {
    const floorY = -212 + fbm2(x * 0.02, z * 0.02, 3) * 9;
    const rimY = -74 + fbm2(x * 0.025, z * 0.025, 3) * 9;
    // Terraced sheer walls
    const t = smoothstep(46, 102, dTrench);
    let wallH = lerp(floorY, rimY, Math.pow(t, 0.78));
    const terrace = Math.sin(t * 30.0) * 4.2 * smoothstep(0.04, 0.2, t) * (1 - smoothstep(0.8, 1.0, t));
    wallH += terrace;
    // East side beyond rift descends to abyssal plain
    const eastPlain = smoothstep(tcx, tcx + 260, x);
    const outerTarget = lerp(rimY, -158 + fbm2(x * 0.015, z * 0.015, 3) * 12, eastPlain);
    wallH = lerp(wallH, outerTarget, smoothstep(95, 155, dTrench));
    const blendW = (1 - smoothstep(105, 170, dTrench)) * riftActive;
    h = lerp(h, wallH, blendW);
  }

  return h;
}

// ---------------------------------------------------------------------------
// Cave network: CatmullRom centerlines (y = cave floor elevation) + radii
// ---------------------------------------------------------------------------
const CAVE_DEFS = [
  {
    pts: [
      [-158, -45, 146],
      [-182, -52, 186],
      [-210, -57, 224],
      [-242, -62, 262],
      [-278, -68, 296],
    ],
    radii: [10.5, 13, 20, 13.5, 10],
  },
  {
    pts: [
      [-182, -52, 186],
      [-156, -56, 218],
      [-132, -60, 246],
      [-104, -65, 282],
    ],
    radii: [11, 15.5, 12.5, 10],
  },
];

export const caveCurves = [];
export const SKYLIGHTS = []; // { x, yFloor, z, yApex, radius, u, curveIndex }

const CAVE_SAMPLES = [];     // dense samples for fast spatial queries
const CELL = 24;
const caveGrid = new Map();

function gridKey(cx, cz) { return `${cx},${cz}`; }

(function buildCaveSamples() {
  CAVE_DEFS.forEach((def, ci) => {
    const curve = new THREE.CatmullRomCurve3(
      def.pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      false, 'catmullrom', 0.5
    );
    curve.arcLengthDivisions = 400;
    const length = curve.getLength();
    caveCurves.push({ curve, radii: def.radii, length });

    // Skylights over interior caverns (fractions of curve length)
    const skyUs = ci === 0 ? [0.43] : [0.42];
    skyUs.forEach((su) => {
      const idx = Math.min(def.radii.length - 1, Math.round(su * (def.radii.length - 1)));
      SKYLIGHTS.push({ curveIndex: ci, u: su, radius: ci === 0 ? 7.2 : 5.2, rGuess: def.radii[idx] });
    });

    const steps = Math.ceil(length / 1.8);
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const p = curve.getPointAt(u);
      // Piecewise linear radius along control points by arc fraction
      const segF = u * (def.radii.length - 1);
      const si = Math.min(def.radii.length - 2, Math.floor(segF));
      const sf = segF - si;
      const r = lerp(def.radii[si], def.radii[si + 1], sf);
      const tan = curve.getTangentAt(u);
      const endDist = Math.min(u * length, (1 - u) * length);
      // Portal openness ramps 0 at mouth -> 1 inside (24m ramp)
      const insideFactor = smoothstep(4, 28, endDist);
      const s = {
        x: p.x, y: p.y, z: p.z,
        r: r * lerp(0.94, 1, insideFactor),
        ry: r * 1.02,
        insideFactor,
        curveIndex: ci,
        u,
        tanX: tan.x, tanZ: tan.z,
      };
      const idx = CAVE_SAMPLES.push(s) - 1;
      const cx = Math.floor(s.x / CELL), cz = Math.floor(s.z / CELL);
      // Register into surrounding cells within influence radius so neighbor lookups never miss
      const reach = Math.ceil((s.r * 2.6 + 4) / CELL);
      for (let dx = -reach; dx <= reach; dx++) {
        for (let dz = -reach; dz <= reach; dz++) {
          const k = gridKey(cx + dx, cz + dz);
          if (!caveGrid.has(k)) caveGrid.set(k, []);
          caveGrid.get(k).push(idx);
        }
      }
    }

    // Finalize skylight world positions
    for (const sk of SKYLIGHTS.filter((s) => s.curveIndex === ci)) {
      const sp = curve.getPointAt(sk.u);
      const segF = sk.u * (def.radii.length - 1);
      const si = Math.min(def.radii.length - 2, Math.floor(segF));
      const sf = segF - si;
      const r = lerp(def.radii[si], def.radii[si + 1], sf);
      sk.x = sp.x; sk.yFloor = sp.y; sk.z = sp.z;
      sk.ry = r * 1.02;
      sk.yApex = sp.y + sk.ry;
    }
  });
})();

// Returns nearest cave cross-section info at (x,z)
export function queryCave(x, z) {
  const k = gridKey(Math.floor(x / CELL), Math.floor(z / CELL));
  const list = caveGrid.get(k);
  if (!list) return null;
  let best = null;
  let bestD2 = Infinity;
  for (let i = 0; i < list.length; i++) {
    const s = CAVE_SAMPLES[list[i]];
    const dx = x - s.x, dz = z - s.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; best = s; }
  }
  if (!best) return null;
  const d = Math.sqrt(bestD2);
  return { ...best, dist: d };
}

// True if point lies inside the open water of a cave tunnel OTHER than excludeCurveIndex
// (used to cull interpenetrating vault shell triangles at tunnel junctions)
export function insideOtherCaveTunnel(excludeCurveIndex, x, y, z) {
  let bestD2 = Infinity, best = null;
  for (let i = 0; i < CAVE_SAMPLES.length; i++) {
    const s = CAVE_SAMPLES[i];
    if (s.curveIndex === excludeCurveIndex) continue;
    const d2 = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
    if (d2 < bestD2) { bestD2 = d2; best = s; }
  }
  if (!best) return false;
  const d = Math.sqrt(bestD2);
  return d < best.r * 0.98 && y > best.y - best.r * 0.5 && y < best.y + best.ry * 0.92;
}

// Full terrain floor height including carved cave tunnels
export function getFloorHeight(x, z) {
  let h = baseTerrainHeight(x, z);
  const c = queryCave(x, z);
  if (c && c.dist < c.r * 2.3) {
    const floorNoise = noise2(x * 0.16, z * 0.16) * 0.55 + noise2(x * 0.05, z * 0.05) * 1.1;
    const caveFloor = c.y + floorNoise;
    // Outside tunnel footprint, guarantee rock overburden above the cave vault (away from mouths)
    const overburdenTarget = c.y + c.ry + 7.5 + noise2(x * 0.05 + 4, z * 0.05) * 2.5;
    const moundMask = smoothstep(c.r * 0.78, c.r * 1.35, c.dist) * (1 - smoothstep(c.r * 1.45, c.r * 2.3, c.dist));
    const neededMound = Math.max(0, overburdenTarget - h) * moundMask * c.insideFactor;
    h += neededMound;

    const floorBlend = 1 - smoothstep(c.r * 0.72, c.r * 1.06, c.dist);
    h = lerp(h, caveFloor, floorBlend);
  }
  return h;
}

// Sunlight exposure at terrain point: 0.12 deep inside caves, 1 on skylight rims and open seabed
export function getSunExposure(x, z) {
  const c = queryCave(x, z);
  if (!c || c.dist > c.r * 1.05) return 1.0;
  const inTunnel = 1 - smoothstep(c.r * 0.7, c.r * 1.05, c.dist);
  let exposure = lerp(1.0, 0.16, inTunnel);
  for (const sk of SKYLIGHTS) {
    const ds = Math.hypot(x - sk.x, z - sk.z);
    const lit = 1 - smoothstep(sk.radius * 0.4, sk.radius * 2.4, ds);
    exposure = Math.max(exposure, lit * 1.15);
  }
  return Math.min(1.2, exposure);
}

// Centered cave constraint with exact horizontal push toward tunnel center
export function constrainCaveFull(pos, vel, radius = 0.9) {
  const k = gridKey(Math.floor(pos.x / CELL), Math.floor(pos.z / CELL));
  const list = caveGrid.get(k);
  if (!list) return false;
  let best = null, bestD2 = Infinity;
  for (let i = 0; i < list.length; i++) {
    const s = CAVE_SAMPLES[list[i]];
    const dx = pos.x - s.x, dz = pos.z - s.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; best = s; }
  }
  if (!best) return false;
  const d = Math.sqrt(bestD2);
  if (d > best.r * 1.08) return false;
  const apexY = best.y + best.ry;
  if (pos.y > apexY + 2.0 || pos.y < best.y - 4.0) return false;

  let touched = false;
  // Horizontal wall containment when below the arch springline
  const maxH = best.r * 0.88 - radius;
  if (d > maxH && pos.y < best.y + best.ry * 0.92) {
    const push = (d - maxH) / d;
    pos.x -= (pos.x - best.x) * push;
    pos.z -= (pos.z - best.z) * push;
    if (vel) { vel.x *= 0.6; vel.z *= 0.6; }
    touched = true;
  }
  // Ceiling arch containment
  const relX = clamp((d - maxH) / Math.max(1, best.r - maxH), 0, 1);
  const ceilY = best.y + best.ry * Math.sqrt(Math.max(0.05, 1 - Math.pow(Math.min(0.95, d / best.r), 2))) - 1.3;
  if (pos.y > Math.min(ceilY, apexY - 1.2)) {
    pos.y = Math.min(ceilY, apexY - 1.2);
    if (vel && vel.y > 0) vel.y = 0;
    touched = true;
  }
  void relX;
  return touched;
}

// ---------------------------------------------------------------------------
// Collision volumes (oriented boxes by yaw, and horizontal/vertical cylinders)
// ---------------------------------------------------------------------------
export const boxColliders = [];      // { x,y,z, hx,hy,hz, cos,sin }
export const cylColliders = [];      // { x,z, y0,y1, r } vertical cylinders
export const wallAABBs = [];         // { x0,x1,y0,y1,z0,z1 } axis-aligned solid boxes

export function addWallAABB(x0, x1, y0, y1, z0, z1) {
  wallAABBs.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1), z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
}

export function addBoxCollider(cx, cy, cz, hx, hy, hz, yaw = 0) {
  boxColliders.push({ x: cx, y: cy, z: cz, hx, hy, hz, cos: Math.cos(yaw), sin: Math.sin(yaw) });
}

export function addCylCollider(x, z, y0, y1, r) {
  cylColliders.push({ x, z, y0, y1, r });
}

export function resolveColliders(pos, vel, radius = 1.15) {
  for (let i = 0; i < boxColliders.length; i++) {
    const b = boxColliders[i];
    const dx = pos.x - b.x, dz = pos.z - b.z;
    const roughR = b.hx + b.hz + radius + 2;
    if (Math.abs(dx) > roughR || Math.abs(dz) > roughR) continue;
    if (pos.y + radius < b.y - b.hy || pos.y - radius > b.y + b.hy) continue;
    // To local XZ (inverse of R_y(yaw))
    const lx = dx * b.cos - dz * b.sin;
    const lz = dx * b.sin + dz * b.cos;
    const ox = b.hx + radius - Math.abs(lx);
    const oz = b.hz + radius - Math.abs(lz);
    if (ox > 0 && oz > 0) {
      let px = 0, pz = 0;
      if (ox < oz) px = (lx >= 0 ? 1 : -1) * ox;
      else pz = (lz >= 0 ? 1 : -1) * oz;
      // Back to world XZ (forward R_y(yaw))
      pos.x += px * b.cos + pz * b.sin;
      pos.z += -px * b.sin + pz * b.cos;
      if (vel) { vel.x *= 0.4; vel.z *= 0.4; }
    }
  }
  for (let i = 0; i < cylColliders.length; i++) {
    const c = cylColliders[i];
    if (pos.y < c.y0 - radius || pos.y > c.y1 + radius) continue;
    const dx = pos.x - c.x, dz = pos.z - c.z;
    const d = Math.hypot(dx, dz);
    const minD = c.r + radius;
    if (d < minD && d > 0.0001) {
      pos.x += (dx / d) * (minD - d);
      pos.z += (dz / d) * (minD - d);
    }
  }
  for (let i = 0; i < wallAABBs.length; i++) {
    const b = wallAABBs[i];
    if (pos.x < b.x0 - radius || pos.x > b.x1 + radius || pos.z < b.z0 - radius || pos.z > b.z1 + radius || pos.y < b.y0 - radius || pos.y > b.y1 + radius) continue;
    const cx = clamp(pos.x, b.x0, b.x1), cy = clamp(pos.y, b.y0, b.y1), cz = clamp(pos.z, b.z0, b.z1);
    const dx = pos.x - cx, dy = pos.y - cy, dz = pos.z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < radius * radius) {
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2), push = radius - d;
        pos.x += (dx / d) * push; pos.y += (dy / d) * push; pos.z += (dz / d) * push;
        if (dy > 0 && vel && vel.y < 0) vel.y = 0;
        if (dy < 0 && vel && vel.y > 0) vel.y = 0;
      } else {
        const pxa = pos.x - b.x0, pxb = b.x1 - pos.x, pya = pos.y - b.y0, pyb = b.y1 - pos.y, pza = pos.z - b.z0, pzb = b.z1 - pos.z;
        const m = Math.min(pxa, pxb, pya, pyb, pza, pzb);
        if (m === pxa) pos.x = b.x0 - radius; else if (m === pxb) pos.x = b.x1 + radius;
        else if (m === pya) pos.y = b.y0 - radius; else if (m === pyb) pos.y = b.y1 + radius;
        else if (m === pza) pos.z = b.z0 - radius; else pos.z = b.z1 + radius;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Biome / zone classification for HUD & atmosphere
// ---------------------------------------------------------------------------
export function getZoneInfo(x, y, z) {
  const depth = -y;
  const c = queryCave(x, z);
  const apexY = c ? c.y + c.ry : 0;
  const inCave = c && c.dist < c.r * 0.95 && y < apexY + 1 && y > c.y - 3;
  if (inCave) {
    return { id: 'caves', name: 'The Hollow Reach', subtitle: 'Submerged Karst Caverns', caveFactor: 1 };
  }
  const dGate = Math.hypot(x - (trenchCenterX(95) + 14), z - 95);
  if (dGate < 130 && depth > 110) {
    return { id: 'gate', name: 'Gate of Thalassa', subtitle: 'Unknown Origin · Pre-Human Scale', caveFactor: 0 };
  }
  const tcx = trenchCenterX(z);
  if (Math.abs(x - tcx) < 105 && Math.abs(z) < 430) {
    return { id: 'trench', name: 'The Kronos Trench', subtitle: depth > 120 ? 'Bathypelagic Rift · Abyssal Floor' : 'Abyssal Drop-off', caveFactor: 0 };
  }
  const dStation = Math.hypot(x - 176, z + 102);
  if (dStation < 92 && depth > 38) {
    return { id: 'station', name: 'Station Kronos-7', subtitle: 'Abandoned Research Complex', caveFactor: 0 };
  }
  const dRuins = Math.hypot(x + 165, z + 125);
  if (dRuins < 82) {
    return { id: 'ruins', name: 'The Drowned Quarter', subtitle: 'Submerged Coastal Ruins', caveFactor: 0 };
  }
  const dSpires = Math.hypot(x - 108, z - 128);
  if (dSpires < 100) {
    return { id: 'spires', name: 'Choir of Basalt', subtitle: 'Strange Rock Formations', caveFactor: 0 };
  }
  const dGlow = Math.hypot(x + 58, z - 170);
  if (dGlow < 95 || (depth > 30 && depth < 68 && z > 60)) {
    return { id: 'glow', name: 'Luminous Gardens', subtitle: 'Bioluminescent Twilight Zone', caveFactor: 0 };
  }
  if (depth < 32) {
    return { id: 'reef', name: 'Sunlit Coral Gardens', subtitle: 'Epipelagic Reef Shelf', caveFactor: 0 };
  }
  if (depth < 95) {
    return { id: 'twilight', name: 'Mesopelagic Shelf', subtitle: 'Twilight Waters', caveFactor: 0 };
  }
  return { id: 'abyss', name: 'Open Abyss', subtitle: 'Bathypelagic Expanse', caveFactor: 0 };
}

// ---------------------------------------------------------------------------
// Eight primary expedition waypoints (id, title, tag, view position + target, blurb)
// ---------------------------------------------------------------------------
function lookAngles(from, to) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return { yaw, pitch };
}

const GATE_X = trenchCenterX(95) + 14;
export const GATE_POS = new THREE.Vector3(GATE_X, -140, 95);

const wpDefs = [
  {
    id: 'reef', short: 'Coral Reefs', title: 'Sunlit Coral Gardens', depthLabel: '12–28 m',
    zone: 'Epipelagic Reef Shelf',
    blurb: 'Warm turquoise shallows filled with staghorn thickets, brain corals, sea fans, and schooling reef fish beneath dancing caustics.',
    pos: [4, -10.2, 58], target: [14, -15, -22],
  },
  {
    id: 'glow', short: 'Glow Gardens', title: 'Luminous Gardens', depthLabel: '28–58 m',
    zone: 'Bioluminescent Twilight',
    blurb: 'Swaying giant kelp and neon sea pens where the last red wavelengths fade and cyan, violet, and magenta bioluminescence takes over.',
    pos: [-24, -39, 134], target: [-62, -43, 174],
  },
  {
    id: 'caves', short: 'Cave Caverns', title: 'The Hollow Reach', depthLabel: '48–68 m',
    zone: 'Submerged Karst Caverns',
    blurb: 'A winding flooded cave system beneath a limestone headland. Glowing crystal veins, stalactites, and sunbeams falling through ceiling skylights.',
    pos: [-186.8, -50.2, 193.8], target: [-203.2, -48.5, 215.4],
  },
  {
    id: 'spires', short: 'Basalt Choir', title: 'Choir of Basalt', depthLabel: '22–45 m',
    zone: 'Strange Rock Formations',
    blurb: 'Hexagonal column stacks, balancing stone mushrooms, and colossal natural arches sculpted by ancient volcanic pressure and currents.',
    pos: [48, -22.5, 178], target: [106, -28, 122],
  },
  {
    id: 'ruins', short: 'Sunken Ruins', title: 'The Drowned Quarter', depthLabel: '42–62 m',
    zone: 'Submerged Coastal Ruins',
    blurb: 'Collapsed arcades, a leaning clocktower, and roofless halls half-buried in silt. Swim between marble piers and through empty windows.',
    pos: [-144.6, -37, -70], target: [-155.9, -27, -139.3],
  },
  {
    id: 'station', short: 'Research Base', title: 'Station Kronos-7', depthLabel: '56–72 m',
    zone: 'Abandoned Research Facility',
    blurb: 'A derelict deep-sea research complex. Emergency beacons still blink; its hangar bay doors stand jammed open to the dark water.',
    pos: [114, -48, -56], target: [178, -57, -100],
  },
  {
    id: 'trench', short: 'Deep Trench', title: 'The Kronos Trench', depthLabel: '80–215 m',
    zone: 'Abyssal Rift',
    blurb: 'A sheer basalt rift plunging beyond 200 meters. Hydrothermal smokers glow faintly on the floor while deep-sea jellies drift in the black.',
    pos: [trenchCenterX(-38) - 96, -64, -38], target: [trenchCenterX(-25) + 22, -108, -25],
  },
  {
    id: 'gate', short: 'The Monolith', title: 'Gate of Thalassa', depthLabel: '95–205 m',
    zone: 'Distant Mysterious Structure',
    blurb: 'An enormous ring half-buried in the trench floor, carved with luminous glyphs that pulse through the haze. No expedition record explains it.',
    pos: [GATE_X, -182, 218], target: [GATE_X, -138, 95],
  },
];

export const WAYPOINTS = wpDefs.map((w) => ({
  ...w,
  pos: new THREE.Vector3(...w.pos),
  target: new THREE.Vector3(...w.target),
  ...lookAngles(w.pos, w.target),
}));

// Adjust trench & cave viewpoints so they never sit inside solid rock
export function snapWaypoint(w) {
  const fy = getFloorHeight(w.pos.x, w.pos.z);
  if (w.id === 'caves') {
    w.pos.y = fy + 3.4;
  } else if (w.pos.y < fy + 3.0) {
    w.pos.y = fy + 3.5;
  }
  const a = lookAngles([w.pos.x, w.pos.y, w.pos.z], [w.target.x, w.target.y, w.target.z]);
  w.yaw = a.yaw;
  w.pitch = a.pitch;
}
WAYPOINTS.forEach(snapWaypoint);

// Flora / boulder exclusion zones keep every fast-travel vantage clear and unblocked
export const EXCLUSION_ZONES = [
  ...WAYPOINTS.map((w) => ({ x: w.pos.x, z: w.pos.z, r: w.id === 'caves' ? 12 : 19 })),
  { x: 175, z: -102, r: 16 }, // hangar interior
  { x: 172, z: -104, r: 18 },
];

const EXCLUSION_CORRIDORS = [
  [4, 58, 14, -22, 8],         // reef sightline
  [-24, 134, -62, 174, 10],    // glow gardens sightline
  [48, 178, 106, 122, 9],      // spires sightline
  [364.3, 218, 364.3, 95, 14], // gate rift sightline
];

export function isClearOfExclusions(x, z) {
  for (const e of EXCLUSION_ZONES) {
    if (Math.hypot(x - e.x, z - e.z) < e.r) return false;
  }
  for (const [x0, z0, x1, z1, r] of EXCLUSION_CORRIDORS) {
    const dx = x1 - x0, dz = z1 - z0;
    const l2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / l2));
    const px = x0 + t * dx, pz = z0 + t * dz;
    if (Math.hypot(x - px, z - pz) < r) return false;
  }
  return true;
}
