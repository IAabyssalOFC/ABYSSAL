
import * as THREE from 'three';
import { WAYPOINTS } from './layout.js';

// ==========================================
// ABYSSAL - LORE & RESEARCH DOCUMENT SYSTEM
// ==========================================

const documents = [
  {
    id: 'document_001',
    title: 'THALASSA OBSERVATION',
    subtitle: 'Research Document 001',
    waypoint: 'gate',
    text: `The structure appears to be much older than the surrounding geological formations.

Its surface contains symbols that we cannot identify.

The Gate remains inactive. For now, we will continue observing it.`,
  },
  {
    id: 'document_014',
    title: 'SPATIAL ANOMALY',
    subtitle: 'Research Document 014',
    waypoint: 'station',
    text: `Something is wrong with our measurements.

The interior dimensions of the Gate do not match its exterior.

We have checked them repeatedly.

The numbers remain impossible.`,
  },
  {
    id: 'document_027',
    title: 'PERSONAL ENTRY',
    subtitle: 'Researcher Journal 027',
    waypoint: 'ruins',
    text: `I walked through the Gate yesterday.

There was a hallway on the other side.

I recognize it, but I have never seen it before.

I don't think the Gate leads somewhere beneath the ocean.`,
  },
  {
    id: 'document_032',
    title: 'UNUSUAL SIGNAL',
    subtitle: 'Research Document 032',
    waypoint: 'caves',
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

    this.interactionDistance = 7;
    this.nearestPaper = null;
    this.isReading = false;

    this.onPrompt = options.onPrompt || (() => {});
    this.onRead = options.onRead || (() => {});

    this.createPapers();
  }

  createPaper(document, position) {
    const group = new THREE.Group();

    // Bright paper so it remains visible underwater.
    const paperMaterial = new THREE.MeshBasicMaterial({
      color: 0xd8d3bd,
      side: THREE.DoubleSide,
    });

    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 1.2),
      paperMaterial
    );

    group.add(paper);

    // Printed lines.
    const lineMaterial = new THREE.MeshBasicMaterial({
      color: 0x353a37,
      side: THREE.DoubleSide,
    });

    for (let i = 0; i < 5; i++) {
      const line = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.018),
        lineMaterial
      );

      line.position.set(0, 0.32 - i * 0.12, 0.012);
      group.add(line);
    }

    // Small research symbol.
    const symbol = new THREE.Mesh(
      new THREE.RingGeometry(0.075, 0.11, 24),
      new THREE.MeshBasicMaterial({
        color: 0x303a3b,
        side: THREE.DoubleSide,
      })
    );

    symbol.position.set(0, -0.4, 0.014);
    group.add(symbol);

    group.position.copy(position);
    this.scene.add(group);

    this.papers.push({
      group,
      document,
      originalY: position.y,
      phase: Math.random() * Math.PI * 2,
      rotationSpeed: 0.12,
    });
  }

  createPapers() {
    for (const document of this.documents) {
      const waypoint = WAYPOINTS.find(
        (w) => w.id === document.waypoint
      );

      if (!waypoint) {
        console.warn(
          `ABYSSAL: Missing waypoint ${document.waypoint}`
        );
        continue;
      }

      // Find the direction the player faces at this waypoint.
      const direction = new THREE.Vector3()
        .subVectors(waypoint.target, waypoint.pos)
        .normalize();

      // Place the paper directly in front of the travel viewpoint.
      const position = waypoint.pos.clone().add(
        direction.multiplyScalar(5)
      );

      this.createPaper(document, position);
    }
  }

  update(deltaTime, playerPosition, elapsedTime = 0) {
    this.nearestPaper = null;

    let closestDistance = this.interactionDistance;

    for (const paper of this.papers) {
      if (this.collected.has(paper.document.id)) continue;

      paper.group.position.y =
        paper.originalY +
        Math.sin(elapsedTime * 1.2 + paper.phase) * 0.12;

      // Keep the paper facing the player.
      paper.group.lookAt(playerPosition);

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
        ? `Press R to read: ${this.nearestPaper.document.title}`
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
        if (object.geometry) {
          object.geometry.dispose();
        }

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
