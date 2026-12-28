
import * as THREE from 'three';
import { WAYPOINTS } from './layout.js';

// ==========================================
// ABYSSAL - RESEARCH DOCUMENT SYSTEM
// ==========================================

const documents = [
  {
    id: 'document_001',
    title: 'THALASSA OBSERVATION',
    subtitle: 'RESEARCH DIVISION // DOCUMENT 001',
    date: '14.08.1987',
    text: `The structure appears to be considerably older than the surrounding geological formations.

Its surface contains symbols that do not correspond to any known writing system.

No visible entrance has been identified.

The Gate remains inactive. Observation will continue.`,
    waypoint: 'gate',
  },
  {
    id: 'document_014',
    title: 'SPATIAL ANOMALY',
    subtitle: 'GEOMETRY DEPARTMENT // DOCUMENT 014',
    date: '22.09.1987',
    text: `Today's measurements have produced another discrepancy.

The interior dimensions of the structure do not match its exterior dimensions.

The equipment has been recalibrated twice.

The results remain unchanged.

I have requested that the measurements not be entered into the public report.`,
    waypoint: 'station',
  },
  {
    id: 'document_027',
    title: 'PERSONAL FIELD ENTRY',
    subtitle: 'PRIVATE JOURNAL // ENTRY 027',
    date: '03.11.1987',
    text: `I crossed the threshold yesterday.

There was a hallway on the other side.

I knew the arrangement of the doors. I knew the lights. I even recognized the stains on the walls.

But I have never been in that place.

I did not tell the others.

I am beginning to think the structure is showing us something.`,
    waypoint: 'ruins',
  },
  {
    id: 'document_032',
    title: 'UNUSUAL SIGNAL',
    subtitle: 'SIGNAL ANALYSIS // DOCUMENT 032',
    date: '19.11.1987',
    text: `A transmission was detected beyond the Gate.

The signal matches the frequency used by our own research equipment.

This should not be possible.

The source appears to be inside the research facility.

All communication equipment has been disconnected.

The signal is still present.`,
    waypoint: 'caves',
  },
];

// ==========================================
// DOCUMENT TEXTURE
// ==========================================

function createPaperTexture(document) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 660;

  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#c9bd99';
  ctx.fillRect(0, 0, 512, 660);

  // Paper grain and discoloration
  for (let i = 0; i < 12000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 660;
    const alpha = Math.random() * 0.09;

    ctx.fillStyle = Math.random() > 0.5
      ? `rgba(65,48,27,${alpha})`
      : `rgba(255,245,210,${alpha})`;

    ctx.fillRect(x, y, 1 + Math.random() * 3, 1);
  }

  // Aged edges
  const edge = ctx.createRadialGradient(
    256, 330, 180,
    256, 330, 420
  );

  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(65,43,20,0.38)');

  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 512, 660);

  // Header
  ctx.fillStyle = '#454337';
  ctx.font = 'bold 17px monospace';
  ctx.fillText('KRONOS-7 RESEARCH FACILITY', 35, 42);

  ctx.font = '12px monospace';
  ctx.fillText(document.subtitle, 35, 65);
  ctx.fillText(document.date, 35, 85);

  ctx.strokeStyle = 'rgba(55,48,35,0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(35, 105);
  ctx.lineTo(477, 105);
  ctx.stroke();

  // Document title
  ctx.font = 'bold 25px Georgia, serif';
  ctx.fillText(document.title, 35, 150, 440);

  // Body text
  ctx.font = '20px Georgia, serif';
  ctx.fillStyle = '#39382f';

  const paragraphs = document.text.split('\n\n');
  let y = 205;

  for (const paragraph of paragraphs) {
    const words = paragraph.split(' ');
    let line = '';

    for (const word of words) {
      const test = line ? `${line} ${word}` : word;

      if (ctx.measureText(test).width > 425) {
        ctx.fillText(line, 38, y);
        y += 29;
        line = word;
      } else {
        line = test;
      }
    }

    if (line) {
      ctx.fillText(line, 38, y);
      y += 29;
    }

    y += 17;
  }

  // Small archive marking
  ctx.save();
  ctx.translate(390, 565);
  ctx.rotate(-0.12);
  ctx.strokeStyle = 'rgba(100,35,28,0.65)';
  ctx.lineWidth = 4;
  ctx.strokeRect(-65, -25, 130, 50);
  ctx.font = 'bold 19px monospace';
  ctx.fillStyle = 'rgba(100,35,28,0.7)';
  ctx.fillText('ARCHIVE', -48, 7);
  ctx.restore();

  // Handwritten annotation
  ctx.save();
  ctx.translate(45, 585);
  ctx.rotate(-0.045);
  ctx.font = 'italic 19px cursive';
  ctx.fillStyle = 'rgba(45,48,65,0.8)';
  ctx.fillText('Do not distribute.', 0, 0);
  ctx.restore();

  return new THREE.CanvasTexture(canvas);
}

// ==========================================
// LORE SYSTEM
// ==========================================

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

    this.raycaster = new THREE.Raycaster();
    this.centerScreen = new THREE.Vector2(0, 0);

    this.onPrompt = options.onPrompt || (() => {});
    this.onRead = options.onRead || (() => {});

    this.createPapers();
  }

  createPaper(documentData, position) {
    const group = new THREE.Group();

    const texture = createPaperTexture(documentData);

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.85, 1.1),
      material
    );

    group.add(mesh);
    group.position.copy(position);

    this.scene.add(group);

    this.papers.push({
      group,
      mesh,
      texture,
      document: documentData,
      originalY: position.y,
      phase: Math.random() * Math.PI * 2,
    });
  }

  createPapers() {
    for (const documentData of this.documents) {
      const waypoint = WAYPOINTS.find(
        (w) => w.id === documentData.waypoint
      );

      if (!waypoint) {
        console.warn(
          `ABYSSAL: Missing waypoint ${documentData.waypoint}`
        );
        continue;
      }

      const position = waypoint.pos.clone();
      position.x += 2;
      position.z += 2;

      this.createPaper(documentData, position);
    }
  }

  update(deltaTime, playerPosition, elapsedTime = 0) {
    this.nearestPaper = null;

    if (this.isReading) {
      this.onPrompt('');
      return;
    }

    // Update paper positions and face the camera
    for (const paper of this.papers) {
      if (this.collected.has(paper.document.id)) continue;

      paper.group.position.y =
        paper.originalY +
        Math.sin(elapsedTime * 1.2 + paper.phase) * 0.12;

      paper.group.quaternion.copy(this.camera.quaternion);
    }

    // Cast a ray through the exact center of the screen
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);

    this.raycaster.setFromCamera(
      this.centerScreen,
      this.camera
    );

    this.raycaster.far = this.interactionDistance;

    const availableMeshes = this.papers
      .filter((paper) => !this.collected.has(paper.document.id))
      .map((paper) => paper.mesh);

    const hits = this.raycaster.intersectObjects(
      availableMeshes,
      false
    );

    if (hits.length > 0) {
      const hit = hits[0];

      const paper = this.papers.find(
        (item) => item.mesh === hit.object
      );

      if (paper) {
        const distance = playerPosition.distanceTo(
          paper.group.position
        );

        if (distance <= this.interactionDistance) {
          this.nearestPaper = paper;
        }
      }
    }

    this.onPrompt(
      this.nearestPaper
        ? `Press R to read: ${this.nearestPaper.document.title}`
        : ''
    );
  }

  interact() {
    // Reading is only possible when the center ray is on a paper.
    if (!this.nearestPaper || this.isReading) return;

    const documentData = this.nearestPaper.document;

    this.collected.add(documentData.id);
    this.nearestPaper.group.visible = false;

    this.isReading = true;
    this.onPrompt('');

    this.onRead(documentData);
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

      paper.texture.dispose();
    }

    this.papers = [];
  }
}
