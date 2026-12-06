/* Physically-shaded 3D Rounded Dice powered by Three.js + RoundedBoxGeometry */
import * as THREE from '../vendor/three.module.min.js';
import { RoundedBoxGeometry } from '../vendor/RoundedBoxGeometry.js';

// BoxGeometry / RoundedBoxGeometry material face index order:
// 0: +X (right), 1: -X (left), 2: +Y (top), 3: -Y (bottom), 4: +Z (front), 5: -Z (back)
// Standard die opposite faces sum to 7:
// +Z = 1, -Z = 6, +Y = 2, -Y = 5, +X = 3, -X = 4
const FACE_VALUES = [3, 4, 2, 5, 1, 6];

// Target Euler rotations (x, y, z) bringing each face to face +Z (camera),
// combined with a subtle natural isometric tilt so 3 shaded faces are always visible.
const BASE_TILT = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.24, -0.28, 0.04, 'XYZ'));

function targetQuaternionFor(face) {
  const e = new THREE.Euler(0, 0, 0, 'XYZ');
  if (face === 1) e.set(0, 0, 0);
  else if (face === 6) e.set(0, Math.PI, 0);
  else if (face === 2) e.set(Math.PI / 2, 0, 0);
  else if (face === 5) e.set(-Math.PI / 2, 0, 0);
  else if (face === 3) e.set(0, -Math.PI / 2, 0);
  else if (face === 4) e.set(0, Math.PI / 2, 0);
  const faceQ = new THREE.Quaternion().setFromEuler(e);
  return BASE_TILT.clone().multiply(faceQ);
}

function makePipTexture(num) {
  const sz = 256;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d');

  // Warm ivory porcelain face gradient
  const bg = ctx.createRadialGradient(sz * 0.36, sz * 0.32, sz * 0.08, sz * 0.5, sz * 0.5, sz * 0.72);
  bg.addColorStop(0, '#ffffff');
  bg.addColorStop(0.7, '#f4f6fb');
  bg.addColorStop(1, '#dce3f0');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, sz, sz);

  // Subtle inset dish shading
  ctx.strokeStyle = 'rgba(130, 150, 185, 0.18)';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, sz - 28, sz - 28);

  const lo = sz * 0.27;
  const mid = sz * 0.5;
  const hi = sz * 0.73;
  const layouts = {
    1: [[mid, mid]],
    2: [[lo, lo], [hi, hi]],
    3: [[lo, lo], [mid, mid], [hi, hi]],
    4: [[lo, lo], [hi, lo], [lo, hi], [hi, hi]],
    5: [[lo, lo], [hi, lo], [mid, mid], [lo, hi], [hi, hi]],
    6: [[lo, lo], [hi, lo], [lo, mid], [hi, mid], [lo, hi], [hi, hi]],
  };

  const isRed = num === 1 || num === 4;
  const pipR = num === 1 ? sz * 0.135 : sz * 0.095;
  (layouts[num] || layouts[1]).forEach(([px, py]) => {
    // Recessed pip shadow rim
    ctx.beginPath();
    ctx.arc(px, py, pipR + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 32, 60, 0.16)';
    ctx.fill();

    // Concave shaded pip body
    const g = ctx.createRadialGradient(px + pipR * 0.22, py + pipR * 0.25, pipR * 0.1, px, py, pipR);
    if (isRed) {
      g.addColorStop(0, '#ff4d6d');
      g.addColorStop(0.55, '#dc2626');
      g.addColorStop(1, '#881337');
    } else {
      g.addColorStop(0, '#334155');
      g.addColorStop(0.55, '#1e293b');
      g.addColorStop(1, '#090d16');
    }
    ctx.beginPath();
    ctx.arc(px, py, pipR, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    // Tiny bottom-right specular rim on concave bowl
    ctx.beginPath();
    ctx.arc(px + pipR * 0.28, py + pipR * 0.28, pipR * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fill();
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeShadowTexture() {
  const sz = 128;
  const c = document.createElement('canvas');
  c.width = sz;
  c.height = sz;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(sz / 2, sz / 2, sz * 0.08, sz / 2, sz / 2, sz * 0.48);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
  g.addColorStop(0.55, 'rgba(0, 0, 0, 0.18)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, sz, sz);
  return new THREE.CanvasTexture(c);
}

class Dice3D {
  constructor(container) {
    this.container = container;
    this.size = 92;
    this.face = 1;
    this.anim = null;
    this.raf = 0;
    this.idleAngle = 0;

    const canvas = document.createElement('canvas');
    canvas.className = 'dice-webgl';
    container.innerHTML = '';
    container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 30);
    this.camera.position.set(0, 0.45, 5.4);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.size, this.size, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    // Studio 3-point lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x3b4d75, 1.15);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(3.5, 5.5, 6.0);
    this.scene.add(keyLight);

    this.rimLight = new THREE.PointLight(0x60a5fa, 1.4, 14);
    this.rimLight.position.set(-3.2, -1.8, 3.2);
    this.scene.add(this.rimLight);

    // Rounded 3D Die Mesh
    const geom = new RoundedBoxGeometry(1.78, 1.78, 1.78, 6, 0.28);
    const mats = FACE_VALUES.map((val) => new THREE.MeshStandardMaterial({
      map: makePipTexture(val),
      roughness: 0.22,
      metalness: 0.04,
    }));
    this.mesh = new THREE.Mesh(geom, mats);
    this.mesh.quaternion.copy(targetQuaternionFor(1));
    this.scene.add(this.mesh);

    // Soft dynamic contact shadow underneath
    const shadowGeom = new THREE.PlaneGeometry(2.5, 2.5);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: makeShadowTexture(),
      transparent: true,
      depthWrite: false,
    });
    this.shadow = new THREE.Mesh(shadowGeom, shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(0, -1.26, -0.1);
    this.scene.add(this.shadow);

    this.renderOnce();
  }

  setAccent(hex) {
    if (!hex || !this.rimLight) return;
    try {
      this.rimLight.color.set(hex);
      if (!this.anim) this.renderOnce();
    } catch (_) { /* ignore */ }
  }

  setFace(face) {
    const f = Math.max(1, Math.min(6, parseInt(face, 10) || 1));
    this.face = f;
    if (!this.anim) {
      this.mesh.position.set(0, 0, 0);
      this.mesh.quaternion.copy(targetQuaternionFor(f));
      this.shadow.scale.set(1, 1, 1);
      this.shadow.material.opacity = 0.85;
      this.renderOnce();
    }
  }

  rollTo(face) {
    const f = Math.max(1, Math.min(6, parseInt(face, 10) || 1));
    this.face = f;
    const startQ = this.mesh.quaternion.clone();
    const targetQ = targetQuaternionFor(f);
    // Randomize spin direction for organic feel
    const spinAxis = new THREE.Vector3(
      (Math.random() > 0.5 ? 1 : -1) * (1.2 + Math.random() * 0.6),
      (Math.random() > 0.5 ? 1 : -1) * (1.4 + Math.random() * 0.7),
      (Math.random() - 0.5) * 0.9
    ).normalize();
    this.anim = {
      start: performance.now(),
      dur: 680,
      startQ,
      targetQ,
      spinAxis,
      totalSpin: Math.PI * (4.0 + Math.random() * 1.4),
      dirX: (Math.random() - 0.5) * 0.28,
    };
    if (!this.raf) {
      this._tick = this._tick.bind(this);
      this.raf = requestAnimationFrame(this._tick);
    }
  }

  _tick(ts) {
    const a = this.anim;
    if (!a) {
      this.raf = 0;
      return;
    }
    const raw = Math.min(1, (ts - a.start) / a.dur);
    // Smooth ease-out for spin decay
    const spinEase = 1 - Math.pow(1 - raw, 3);
    const settleT = Math.min(1, Math.max(0, (raw - 0.52) / 0.48));
    const settleEase = 1 - Math.pow(1 - settleT, 3);

    // Two damped physics bounces in Y
    let bounceY = 0;
    if (raw < 0.58) {
      const bt = raw / 0.58;
      bounceY = Math.sin(bt * Math.PI) * 0.78;
    } else if (raw < 0.84) {
      const bt = (raw - 0.58) / 0.26;
      bounceY = Math.sin(bt * Math.PI) * 0.24;
    } else {
      const bt = (raw - 0.84) / 0.16;
      bounceY = Math.sin(bt * Math.PI) * 0.05;
    }

    // Spin quaternion blended smoothly into target face quaternion
    const spinQ = new THREE.Quaternion().setFromAxisAngle(a.spinAxis, a.totalSpin * spinEase);
    const freeQ = spinQ.multiply(a.startQ.clone());
    this.mesh.quaternion.copy(freeQ).slerp(a.targetQ, settleEase);
    this.mesh.position.set(Math.sin(raw * Math.PI) * a.dirX, bounceY, bounceY * 0.22);

    // Dynamic shadow shrinks and softens as die rises
    const s = 1 - bounceY * 0.32;
    this.shadow.scale.set(s, s, 1);
    this.shadow.material.opacity = Math.max(0.22, 0.85 - bounceY * 0.55);

    this.renderOnce();

    if (raw >= 1) {
      this.mesh.position.set(0, 0, 0);
      this.mesh.quaternion.copy(a.targetQ);
      this.shadow.scale.set(1, 1, 1);
      this.shadow.material.opacity = 0.85;
      this.anim = null;
      this.raf = 0;
      this.renderOnce();
      return;
    }
    this.raf = requestAnimationFrame(this._tick);
  }

  renderOnce() {
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.renderer.dispose();
  }
}

window.Dice3D = Dice3D;
