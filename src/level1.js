
import * as THREE from 'three';

// ============================================================
// ABYSSAL - LEVEL 1: THE FLOODED COMPLEX
// Standalone level geometry. Designed for later integration
// with the main scene and player collision system.
// ============================================================

export function createLevel1() {
  const level = new THREE.Group();
  level.name = 'LEVEL_1_FLOODED_COMPLEX';

  // ----------------------------------------------------------
  // Materials
  // ----------------------------------------------------------

  const concrete = new THREE.MeshStandardMaterial({
    color: 0x59666a,
    roughness: 0.95
  });

  const darkConcrete = new THREE.MeshStandardMaterial({
    color: 0x303b40,
    roughness: 1
  });

  const tile = new THREE.MeshStandardMaterial({
    color: 0x9aabad,
    roughness: 0.65
  });

  const darkTile = new THREE.MeshStandardMaterial({
    color: 0x354c52,
    roughness: 0.8
  });

  const glass = new THREE.MeshStandardMaterial({
    color: 0x76c4d2,
    transparent: true,
    opacity: 0.22,
    roughness: 0.15,
    metalness: 0.2
  });

  const lightMaterial = new THREE.MeshStandardMaterial({
    color: 0xc4f5ff,
    emissive: 0x8bd9ef,
    emissiveIntensity: 1.8
  });

  const black = new THREE.MeshStandardMaterial({
    color: 0x10191d,
    roughness: 1
  });

  // ----------------------------------------------------------
  // Geometry helpers
  // ----------------------------------------------------------

  function box(name, x, y, z, sx, sy, sz, material) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      material
    );

    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    level.add(mesh);
    return mesh;
  }

  function pointLight(x, y, z, color, intensity, distance) {
    const light = new THREE.PointLight(
      color,
      intensity,
      distance
    );

    light.position.set(x, y, z);
    level.add(light);
    return light;
  }

  // ----------------------------------------------------------
  // Main corridor
  // ----------------------------------------------------------

  const corridorLength = 100;
  const corridorWidth = 12;
  const wallHeight = 7;

  box(
    'Main Corridor Floor',
    0, -0.35, 0,
    corridorWidth, 0.7, corridorLength,
    darkTile
  );

  box(
    'Main Corridor Ceiling',
    0, wallHeight, 0,
    corridorWidth, 0.6, corridorLength,
    concrete
  );

  box(
    'Left Corridor Wall',
    -corridorWidth / 2, wallHeight / 2, 0,
    0.7, wallHeight, corridorLength,
    concrete
  );

  box(
    'Right Corridor Wall',
    corridorWidth / 2, wallHeight / 2, 0,
    0.7, wallHeight, corridorLength,
    concrete
  );

  // ----------------------------------------------------------
  // Repeating ceiling lights
  // ----------------------------------------------------------

  for (let z = -42; z <= 42; z += 14) {
    box(
      'Ceiling Light',
      0, wallHeight - 0.28, z,
      2.8, 0.12, 0.65,
      lightMaterial
    );

    pointLight(
      0, wallHeight - 0.7, z,
      0x83d7e8,
      2.0,
      19
    );
  }

  // ----------------------------------------------------------
  // Side rooms
  // ----------------------------------------------------------

  function createRoom(x, z, width, depth, name) {
    const room = new THREE.Group();
    room.name = name;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.7, depth),
      tile
    );

    floor.position.set(x, -0.35, z);
    floor.receiveShadow = true;
    room.add(floor);

    // Outer side walls
    const sideX = x + width / 2;

    const wall1 = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, wallHeight, depth),
      concrete
    );

    wall1.position.set(sideX, wallHeight / 2, z);
    room.add(wall1);

    // Back wall
    const back = new THREE.Mesh(
      new THREE.BoxGeometry(width, wallHeight, 0.5),
      concrete
    );

    back.position.set(x, wallHeight / 2, z - depth / 2);
    room.add(back);

    // Ceiling
    const ceiling = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.5, depth),
      darkConcrete
    );

    ceiling.position.set(x, wallHeight, z);
    room.add(ceiling);

    level.add(room);

    pointLight(
      x, 5.7, z,
      0x7fc7d5,
      0.9,
      15
    );

    return room;
  }

  // Rooms alternate sides of the corridor.
  createRoom(-15, -29, 18, 17, 'Room 01 - Storage');
  createRoom(15, -8, 18, 19, 'Room 02 - Empty Office');
  createRoom(-15, 17, 18, 20, 'Room 03 - Maintenance');
  createRoom(15, 37, 18, 18, 'Room 04 - Unknown');

  // ----------------------------------------------------------
  // Large indoor swimming pool
  // ----------------------------------------------------------

  const poolX = 0;
  const poolZ = -78;
  const poolWidth = 38;
  const poolDepth = 38;

  box(
    'Pool Surrounding Floor',
    poolX, -0.4, poolZ,
    46, 0.8, 46,
    tile
  );

  // Pool basin
  box(
    'Pool Bottom',
    poolX, -5.5, poolZ,
    poolWidth, 0.5, poolDepth,
    darkTile
  );

  box(
    'Pool Left Wall',
    -poolWidth / 2, -2.7, poolZ,
    0.5, 5.5, poolDepth,
    concrete
  );

  box(
    'Pool Right Wall',
    poolWidth / 2, -2.7, poolZ,
    0.5, 5.5, poolDepth,
    concrete
  );

  box(
    'Pool Front Wall',
    poolX, -2.7, poolZ + poolDepth / 2,
    poolWidth, 5.5, 0.5,
    concrete
  );

  box(
    'Pool Back Wall',
    poolX, -2.7, poolZ - poolDepth / 2,
    poolWidth, 5.5, 0.5,
    concrete
  );

  // Water surface
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(poolWidth - 1, poolDepth - 1),
    new THREE.MeshStandardMaterial({
      color: 0x247e91,
      transparent: true,
      opacity: 0.68,
      roughness: 0.15,
      metalness: 0.25
    })
  );

  water.rotation.x = -Math.PI / 2;
  water.position.set(poolX, -1.0, poolZ);
  water.name = 'Pool Water';
  level.add(water);

  // Pool lights
  for (let x = -12; x <= 12; x += 12) {
    pointLight(
      x, 2, poolZ,
      0x4eb6d1,
      1.5,
      22
    );
  }

  // ----------------------------------------------------------
  // Distant doorway
  // ----------------------------------------------------------

  function createDoorway(x, y, z, width, height, rotation = 0) {
    const door = new THREE.Group();
    door.position.set(x, y, z);
    door.rotation.y = rotation;

    const frameMaterial = concrete;

    const left = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, height, 0.5),
      frameMaterial
    );

    left.position.x = -width / 2;

    const right = left.clone();
    right.position.x = width / 2;

    const top = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.5, 0.5, 0.5),
      frameMaterial
    );

    top.position.y = height / 2;

    const bottom = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.5, 0.35, 0.5),
      frameMaterial
    );

    bottom.position.y = -height / 2;

    door.add(left, right, top, bottom);

    level.add(door);
    return door;
  }

  createDoorway(0, 3.2, 48, 3.5, 6.4);

  // A second doorway, strangely positioned.
  createDoorway(0, 3.2, -48, 3.5, 6.4);

  // ----------------------------------------------------------
  // Observation windows
  // ----------------------------------------------------------

  box(
    'Observation Window',
    -5.9, 3.5, 8,
    0.12, 3.4, 7,
    glass
  );

  box(
    'Observation Window Frame',
    -6.1, 3.5, 8,
    0.25, 4, 7.5,
    darkConcrete
  );

  // ----------------------------------------------------------
  // Atmospheric details
  // ----------------------------------------------------------

  // Dark maintenance alcove
  box(
    'Maintenance Alcove',
    0, 2.5, 44,
    4, 5, 0.3,
    black
  );

  // Repeated floor markings
  for (let z = -40; z <= 40; z += 10) {
    box(
      'Floor Marking',
      0, 0.012, z,
      0.16, 0.025, 2.2,
      concrete
    );
  }

  // A lonely emergency light
  const emergency = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.3, 0.2),
    new THREE.MeshStandardMaterial({
      color: 0x641f20,
      emissive: 0x6c1010,
      emissiveIntensity: 0.8
    })
  );

  emergency.position.set(5.7, 5.5, 43);
  level.add(emergency);

  pointLight(
    5, 5.3, 43,
    0x8c2424,
    0.45,
    8
  );

  // ----------------------------------------------------------
  // Level metadata
  // ----------------------------------------------------------

  level.userData.levelId = 1;
  level.userData.title = 'THE FLOODED COMPLEX';
  level.userData.spawn = new THREE.Vector3(0, 1.7, 42);
  level.userData.exit = new THREE.Vector3(0, 1.7, -48);

  return level;
}
