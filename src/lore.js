
import * as THREE from 'three';

// ==========================================
// ABYSSAL - WATER-DAMAGED RESEARCH DOCUMENTS
// ==========================================

const documents = [
  {
    id: 'document_001',
    title: 'THALASSA OBSERVATION',
    subtitle: 'RESEARCH DOCUMENT 001',
    text: `The structure appears to be much older than the surrounding geological formations.

Its surface contains symbols that we cannot identify.

The Gate remains inactive. For now, we will continue observing it.`,
  },
  {
    id: 'document_014',
    title: 'SPATIAL ANOMALY',
    subtitle: 'RESEARCH DOCUMENT 014',
    text: `Something is wrong with our measurements.

The interior dimensions of the Gate do not match its exterior.

We have checked them repeatedly.

The numbers remain impossible.`,
  },
  {
    id: 'document_027',
    title: 'PERSONAL ENTRY',
    subtitle: 'RESEARCHER JOURNAL 027',
    text: `I walked through the Gate yesterday.

There was a hallway on the other side.

I recognize it, but I have never seen it before.

I don't think the Gate leads somewhere beneath the ocean.`,
  },
  {
    id: 'document_032',
    title: 'UNUSUAL SIGNAL',
    subtitle: 'RESEARCH DOCUMENT 032',
    text: `A signal has been detected beyond the Gate.

It resembles our own equipment transmissions.

However, the signal appears to be coming from inside the research center.

Nobody is transmitting.`,
  },
];

export class LoreSystem {
  constructor(scene, camera, renderer, options = {}) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;

    this.documents = documents;
    this.papers = [];
    this.collected = new Set();

    this.interactionDistance = 5;
    this.nearestPaper = null;
    this.isReading = false;

    this.onPrompt = options.onPrompt || (() => {});
    this.onRead = options.onRead || (() => {});

    this.createPapers();
  }

  createPaper(document, position, settings = {}) {
    const group = new THREE.Group();

    const width = 0.85;
    const height = 1.1;

    // Aged, water-damaged paper
    const paperMaterial = new THREE.MeshStandardMaterial({
      color: 0xbab49e,
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
    });

    // Slightly irregular paper silhouette
    const shape = new THREE.Shape();
    shape.moveTo(-width / 2, -height / 2);
    shape.lineTo(width / 2 - 0.04, -height / 2);
    shape.lineTo(width / 2, -height / 2 + 0.07);
    shape.lineTo(width / 2, height / 2 - 0.05);
    shape.lineTo(width / 2 - 0.07, height / 2);
    shape.lineTo(-width / 2 + 0.03, height / 2);
    shape.lineTo(-width / 2, height / 2 - 0.08);
    shape.closePath();

    const paper = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      paperMaterial
    );

    group.add(paper);

    // Darkened water stains
    const stainMaterial = new THREE.MeshBasicMaterial({
      color: 0x777764,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    for (let i = 0; i < 7; i++) {
      const stain = new THREE.Mesh(
        new THREE.CircleGeometry(
          0.035 + Math.random() * 0.095,
          12
        ),
        stainMaterial
      );

      stain.position.set(
        (Math.random() - 0.5) * 0.65,
        (Math.random() - 0.5) * 0.85,
        0.006
      );

      stain.scale.y = 0.5 + Math.random();
      group.add(stain);
    }

    // Printed document lines
    const inkMaterial = new THREE.MeshBasicMaterial({
      color: 0x45483f,
      side: THREE.DoubleSide,
    });

    for (let i = 0; i < 7; i++) {
      const line = new THREE.Mesh(
        new THREE.PlaneGeometry(
          i === 0 ? 0.42 : 0.57,
          0.009
        ),
        inkMaterial
      );

      line.position.set(
        -0.015,
        0.31 - i * 0.095,
        0.012
      );

      group.add(line);
    }

    // Fold and crease markings
    const creaseMaterial = new THREE.MeshBasicMaterial({
      color: 0x77715f,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });

    const creasePositions = [
      [-0.23, 0.12, 0.012, 0.28, 0.008],
      [0.20, -0.12, 0.012, 0.22, 0.008],
      [0.0, -0.38, 0.012, 0.35, 0.006],
    ];

    for (const [x, y, z, length, thickness] of creasePositions) {
      const crease = new THREE.Mesh(
        new THREE.PlaneGeometry(length, thickness),
        creaseMaterial
      );

      crease.position.set(x, y, z);
      crease.rotation.z = -0.55;
      group.add(crease);
    }

    // Curled corner details
    const cornerMaterial = new THREE.MeshStandardMaterial({
      color: 0x99917a,
      roughness: 1,
      side: THREE.DoubleSide,
    });

    const corner = new THREE.Mesh(
      new THREE.PlaneGeometry(0.19, 0.19),
      cornerMaterial
    );

    corner.position.set(0.31, 0.43, 0.018);
    corner.rotation.z = Math.PI / 4;
    group.add(corner);

    // Small faded research symbol
    const symbol = new THREE.Mesh(
      new THREE.RingGeometry(0.055, 0.075, 24),
      new THREE.MeshBasicMaterial({
        color: 0x555b55,
        side: THREE.DoubleSide,
      })
    );

    symbol.position.set(0, -0.42, 0.015);
    group.add(symbol);

    group.position.copy(position);

    // Natural initial orientation
    group.rotation.set(
      settings.tilt || 0,
      settings.rotation || 0,
      settings.roll || 0
    );

    this.scene.add(group);

    this.papers.push({
      group,
      document,
      originalPosition: position.clone(),
      phase: Math.random() * Math.PI * 2,
      driftSpeed: 0.25 + Math.random() * 0.2,
      rotationSpeed: 0.08 + Math.random() * 0.12,
      driftAmount: 0.25 + Math.random() * 0.18,
      settings,
    });
  }

  createPapers() {
    // Station Kronos-7
    // Platform center: x 176, z -102, y approximately -64

    this.createPaper(
      this.documents[0],
      new THREE.Vector3(166, -57, -92),
      { tilt: 0.35, rotation: 0.5, roll: 0.15 }
    );

    this.createPaper(
      this.documents[1],
      new THREE.Vector3(187, -61, -112),
      { tilt: -0.25, rotation: 1.2, roll: -0.2 }
    );

    // Kronos Trench rim
    // Trench center near x 322-356.
    // These papers are kept near the upper, reachable rim.

    this.createPaper(
      this.documents[2],
      new THREE.Vector3(270, -72, -42),
      { tilt: 0.4, rotation: 2.1, roll: 0.1 }
    );

    this.createPaper(
      this.documents[3],
      new THREE.Vector3(290, -88, 18),
      { tilt: -0.3, rotation: 0.8, roll: -0.15 }
    );
  }

  update(deltaTime, playerPosition, elapsedTime = 0) {
    this.nearestPaper = null;

    let closestDistance = this.interactionDistance;

    for (const paper of this.papers) {
      if (this.collected.has(paper.document.id)) continue;

      const t = elapsedTime * paper.driftSpeed + paper.phase;

      // Gentle current-driven drift
      paper.group.position.x =
        paper.originalPosition.x +
        Math.sin(t * 0.7) * paper.driftAmount;

      paper.group.position.y =
        paper.originalPosition.y +
        Math.sin(t) * 0.16;

      paper.group.position.z =
        paper.originalPosition.z +
        Math.cos(t * 0.6) * paper.driftAmount;

      // Slow underwater tumbling
      paper.group.rotation.x +=
        Math.sin(t * 0.5) * deltaTime * 0.035;

      paper.group.rotation.y +=
        paper.rotationSpeed * deltaTime;

      paper.group.rotation.z +=
        Math.cos(t * 0.4) * deltaTime * 0.025;

      const distance = playerPosition.distanceTo(
        paper.group.position
      );

      if (distance < closestDistance) {
        closestDistance = distance;
        this.nearestPaper = paper;
      }
    }

    this.onPrompt(
      this.nearestPaper
        ? `PRESS R TO READ: ${this.nearestPaper.document.title}`
        : ''
    );
  }

  interact() {
    if (!this.nearestPaper || this.isReading) return;

    const document = this.nearestPaper.document;

    this.collected.add(document.id);
    this.nearestPaper.group.visible = false;

    this.isReading = true;
    this.onRead(document);
  }

  closeDocument() {
    this.isReading = false;
    this.onRead(null);
  }

  getCollectedCount() {
    return this.collected.size;
  }

  dispose() {
    for (const paper of this.papers) {
      this.scene.remove(paper.group);

      paper.group.traverse((object) => {
        if (object.geometry) object.geometry.dispose();

        if (object.material) {
          if (Array.isArray(object.material)) {
            object.material.forEach((material) => material.dispose());
          } else {
            object.material.dispose();
          }
        }
      });
    }

    this.papers = [];
  }
}
