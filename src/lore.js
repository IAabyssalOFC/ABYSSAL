
import * as THREE from 'three';
import { WAYPOINTS } from './layout.js';

// ---------------------------------------------------------------------------
// ABYSSAL: Research documents
// ---------------------------------------------------------------------------

const documents = [
  {
    id: 'document-001',
    waypoint: 'gate',
    reference: 'TH-001',
    department: 'GEOLOGICAL RESEARCH',
    subtitle: 'Initial discovery report',
    date: '14 / 06 / 1987',
    title: 'THALASSA OBSERVATION',
    text: [
      'The structure appears to predate the surrounding geological formations by an unknown period of time.',
      'Its surface contains repeating symbols that do not match any known writing system in our database.',
      'No visible entrance mechanism has been identified. The structure produces a faint vibration at irregular intervals.',
      'Further investigation has been approved. All observations are to remain within the research department.'
    ],
    handwriting: 'Something is inside.'
  },
  {
    id: 'document-014',
    waypoint: 'station',
    reference: 'TH-014',
    department: 'SPATIAL ANALYSIS',
    subtitle: 'Interior measurement report',
    date: '03 / 09 / 1987',
    title: 'SPATIAL ANOMALY',
    text: [
      'Measurements taken beyond the Gate are inconsistent with the dimensions recorded from the exterior.',
      'Survey equipment indicates that the interior space extends considerably farther than the structure should allow.',
      'Compass readings fluctuate. Distance measurements change when the same route is travelled more than once.',
      'The team has recommended that all future expeditions use fixed recording equipment.'
    ],
    handwriting: 'The hallway was longer this time.'
  },
  {
    id: 'document-027',
    waypoint: 'ruins',
    reference: 'TH-027',
    department: 'PERSONNEL ARCHIVE',
    subtitle: 'Private researcher journal',
    date: '21 / 11 / 1987',
    title: 'PERSONAL ENTRY',
    text: [
      'I crossed the threshold again today. I was supposed to remain inside for only a few minutes.',
      'Beyond the Gate, I found a hallway with white walls and a row of identical doors.',
      'I recognised the hallway immediately, although I have never seen it before.',
      'When I returned, the others said I had been gone for several hours. My watch says otherwise.'
    ],
    handwriting: 'I know this place.'
  },
  {
    id: 'document-032',
    waypoint: 'caves',
    reference: 'TH-032',
    department: 'SIGNAL MONITORING',
    subtitle: 'Unusual transmission report',
    date: '08 / 02 / 1988',
    title: 'UNUSUAL SIGNAL',
    text: [
      'A repeating signal has been detected beyond the Gate. Its frequency resembles the transmissions used by this facility.',
      'The signal appears to originate from somewhere inside the research center itself.',
      'Attempts to trace its source have produced contradictory results. Several receivers report that the signal is coming from behind them.',
      'Monitoring has been suspended until the source can be identified.'
    ],
    handwriting: 'It knows where we are.'
  }
];

// ---------------------------------------------------------------------------
// Create an aged research-paper texture
// ---------------------------------------------------------------------------

function createPaperTexture(documentData) {
  // IMPORTANT: document is the browser's global document object.
  // Do not rename it or shadow it with the document data.
  const canvas = document.createElement('canvas');

  canvas.width = 640;
  canvas.height = 820;

  const ctx = canvas.getContext('2d');

  // Aged paper background
  ctx.fillStyle = '#d8c9a5';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Uneven paper coloration
  for (let i = 0; i < 14000; i++) {
    const x = Math.random() * canvas.width;
    const y = Math.random() * canvas.height;
    const size = Math.random() * 3 + 1;

    ctx.fillStyle = Math.random() > 0.5
      ? 'rgba(91, 65, 35, 0.045)'
      : 'rgba(255, 248, 220, 0.07)';

    ctx.fillRect(x, y, size, size);
  }

  // Darkened paper edges
  const edge = ctx.createLinearGradient(0, 0, canvas.width, 0);
  edge.addColorStop(0, 'rgba(67, 46, 24, 0.25)');
  edge.addColorStop(0.08, 'rgba(67, 46, 24, 0.04)');
  edge.addColorStop(0.92, 'rgba(67, 46, 24, 0.04)');
  edge.addColorStop(1, 'rgba(67, 46, 24, 0.25)');

  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const verticalEdge = ctx.createLinearGradient(0, 0, 0, canvas.height);
  verticalEdge.addColorStop(0, 'rgba(67, 46, 24, 0.20)');
  verticalEdge.addColorStop(0.08, 'rgba(67, 46, 24, 0)');
  verticalEdge.addColorStop(0.92, 'rgba(67, 46, 24, 0)');
  verticalEdge.addColorStop(1, 'rgba(67, 46, 24, 0.20)');

  ctx.fillStyle = verticalEdge;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Paper border
  ctx.strokeStyle = 'rgba(74, 55, 32, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(19, 19, canvas.width - 38, canvas.height - 38);

  ctx.strokeStyle = 'rgba(74, 55, 32, 0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(26, 26, canvas.width - 52, canvas.height - 52);

  // Facility header
  ctx.fillStyle = '#514a3d';
  ctx.textAlign = 'center';
  ctx.font = 'bold 19px Georgia';
  ctx.fillText('THALASSA RESEARCH FACILITY', 320, 65);

  ctx.font = '13px Georgia';
  ctx.fillText('INTERNAL DOCUMENT  /  RESTRICTED', 320, 91);

  // Header separator
  ctx.strokeStyle = 'rgba(70, 55, 35, 0.55)';
  ctx.beginPath();
  ctx.moveTo(48, 111);
  ctx.lineTo(592, 111);
  ctx.stroke();

  // Document reference
  ctx.textAlign = 'left';
  ctx.font = 'bold 15px Georgia';
  ctx.fillText(documentData.reference, 52, 145);

  ctx.textAlign = 'right';
  ctx.font = '14px Georgia';
  ctx.fillText(documentData.date, 588, 145);

  // Department
  ctx.textAlign = 'left';
  ctx.font = 'italic 14px Georgia';
  ctx.fillStyle = '#74664f';
  ctx.fillText(documentData.department, 52, 177);

  // Title
  ctx.fillStyle = '#29271f';
  ctx.font = 'bold 30px Georgia';
  ctx.fillText(documentData.title, 52, 230);

  // Subtitle
  ctx.fillStyle = '#645b49';
  ctx.font = 'italic 17px Georgia';
  ctx.fillText(documentData.subtitle, 52, 263);

  // Body text with automatic wrapping
  ctx.fillStyle = '#39352d';
  ctx.font = '19px Georgia';
  ctx.textAlign = 'left';

  const maxWidth = 530;
  const lineHeight = 32;
  let y = 325;

  for (const paragraph of documentData.text) {
    const words = paragraph.split(' ');
    let line = '';

    for (const word of words) {
      const testLine = line ? `${line} ${word}` : word;

      if (ctx.measureText(testLine).width > maxWidth && line) {
        ctx.fillText(line, 55, y);
        y += lineHeight;
        line = word;
      } else {
        line = testLine;
      }
    }

    if (line) {
      ctx.fillText(line, 55, y);
      y += lineHeight;
    }

    y += 19;
  }

  // Handwritten note
  ctx.save();
  ctx.translate(55, Math.min(y + 25, 735));
  ctx.rotate(-0.035);

  ctx.fillStyle = '#55483d';
  ctx.font = 'italic 22px Georgia';
  ctx.fillText(documentData.handwriting, 0, 0);

  ctx.restore();

  // Archive stamp
  ctx.save();
  ctx.translate(500, 740);
  ctx.rotate(-0.13);

  ctx.strokeStyle = 'rgba(125, 48, 37, 0.65)';
  ctx.lineWidth = 4;
  ctx.strokeRect(-75, -24, 150, 48);

  ctx.fillStyle = 'rgba(125, 48, 37, 0.75)';
  ctx.textAlign = 'center';
  ctx.font = 'bold 17px Georgia';
  ctx.fillText('ARCHIVED', 0, 6);

  ctx.restore();

  // Footer
  ctx.fillStyle = '#756950';
  ctx.textAlign = 'center';
  ctx.font = '12px Georgia';
  ctx.fillText('DO NOT REMOVE FROM FACILITY', 320, 790);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  return texture;
}

// ---------------------------------------------------------------------------
// Lore system
// ---------------------------------------------------------------------------

export class LoreSystem {
  constructor(scene, camera, renderer, options = {}) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;

    this.onPrompt = options.onPrompt || (() => {});
    this.onRead = options.onRead || (() => {});

    this.documents = documents;

    this.papers = [];
    this.nearestPaper = null;

    this.isReading = false;
    this.interactionDistance = 5;

    this.raycaster = new THREE.Raycaster();
    this.centerScreen = new THREE.Vector2(0, 0);

    this.createPapers();
  }

  // -------------------------------------------------------------------------
  // Create paper objects in the world
  // -------------------------------------------------------------------------

  createPapers() {
    for (const documentData of this.documents) {
      const waypoint = WAYPOINTS.find(
        (w) => w.id === documentData.waypoint
      );

      if (!waypoint) {
        console.warn(
          `ABYSSAL: Could not find waypoint for ${documentData.id}`
        );
        continue;
      }

      const position = waypoint.pos.clone();

      // Keep the papers close to their associated locations.
      position.x += 2;
      position.z += 2;

      this.createPaper(documentData, position);
    }
  }

  createPaper(documentData, position) {
    const texture = createPaperTexture(documentData);

    const material = new THREE.MeshStandardMaterial({
      map: texture,
      side: THREE.DoubleSide,
      roughness: 0.95,
      metalness: 0
    });

    const geometry = new THREE.PlaneGeometry(1.25, 1.6);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0, 0, 0);

    const group = new THREE.Group();
    group.position.copy(position);
    group.add(mesh);

    // Slightly brighter than the surrounding water.
    mesh.material.emissive = new THREE.Color(0x332b18);
    mesh.material.emissiveIntensity = 0.12;

    this.scene.add(group);

    const paper = {
      data: documentData,
      group,
      mesh,
      texture,
      originalY: position.y,
      phase: Math.random() * Math.PI * 2
    };

    this.papers.push(paper);
  }

  // -------------------------------------------------------------------------
  // Update floating papers and centre-screen targeting
  // -------------------------------------------------------------------------

  update(deltaTime, playerPosition, elapsedTime = 0) {
    if (this.isReading) {
      this.onPrompt('');
      this.nearestPaper = null;
      return;
    }

    // Gentle floating animation
    for (const paper of this.papers) {
      paper.group.position.y =
        paper.originalY +
        Math.sin(elapsedTime * 1.1 + paper.phase) * 0.12;

      // Keep the paper facing the camera.
      paper.group.quaternion.copy(this.camera.quaternion);
    }

    this.nearestPaper = null;

    // Update world matrices before raycasting.
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);

    // Cast a ray from the exact centre of the screen.
    this.raycaster.setFromCamera(
      this.centerScreen,
      this.camera
    );

    this.raycaster.far = this.interactionDistance;

    const availableMeshes = this.papers.map(
      (paper) => paper.mesh
    );

    const hits = this.raycaster.intersectObjects(
      availableMeshes,
      false
    );

    if (hits.length > 0) {
      const hitMesh = hits[0].object;

      const paper = this.papers.find(
        (item) => item.mesh === hitMesh
      );

      if (paper) {
        const distance = this.camera.position.distanceTo(
          paper.group.position
        );

        if (distance <= this.interactionDistance) {
          this.nearestPaper = paper;
        }
      }
    }

    // Show the interaction prompt only when the centre dot
    // is pointing directly at a nearby paper.
    if (this.nearestPaper) {
      this.onPrompt('PRESS R TO READ DOCUMENT');
    } else {
      this.onPrompt('');
    }
  }

  // -------------------------------------------------------------------------
  // Read a document
  // -------------------------------------------------------------------------

  interact() {
    if (!this.nearestPaper || this.isReading) {
      return;
    }

    this.isReading = true;

    this.onPrompt('');

    this.onRead(this.nearestPaper.data);
  }

  // -------------------------------------------------------------------------
  // Close the document reader
  // -------------------------------------------------------------------------

  closeDocument() {
    if (!this.isReading) {
      return;
    }

    this.isReading = false;
    this.nearestPaper = null;

    this.onRead(null);
    this.onPrompt('');
  }

  // -------------------------------------------------------------------------
  // Cleanup
  // -------------------------------------------------------------------------

  dispose() {
    for (const paper of this.papers) {
      this.scene.remove(paper.group);

      paper.mesh.geometry.dispose();
      paper.mesh.material.dispose();
      paper.texture.dispose();
    }

    this.papers = [];
    this.nearestPaper = null;
  }
}
