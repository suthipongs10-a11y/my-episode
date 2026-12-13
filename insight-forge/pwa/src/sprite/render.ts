import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/**
 * Renders a rigged Meshy character with any clip from the shared library, from
 * a fixed orthographic camera, in Ragnarok's 8-direction order:
 * 0 S, 1 SW, 2 W, 3 NW, 4 N, 5 NE, 6 E, 7 SE.
 *
 * Every Meshy rig has the same bone names, so a clip bought for one character
 * drives any other by name.
 */

export const DIRS = ["S", "SW", "W", "NW", "N", "NE", "E", "SE"] as const;
export const RAW_W = 512;
export const RAW_H = Math.round(512 * 1.3);

export interface SwordOptions {
  on: boolean;
  /** Degrees, in the hand's space. */
  rot: [number, number, number];
  /** Metres, in the hand's space. */
  pos: [number, number, number];
  length: number;
}

export interface ClipRange {
  from: number;
  to: number;
  /** Hold the hips over one spot (for jumps); otherwise only slow drift is removed. */
  lock: boolean;
}

function makeSword(length: number): THREE.Group {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 0.6, roughness: 0.3 });
  const edge = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, metalness: 0.6, roughness: 0.35 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc8962e, metalness: 0.5, roughness: 0.4 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.9 });
  const L = length, W = 0.075, T = 0.018;
  const shape = new THREE.Shape();
  shape.moveTo(-W / 2, 0); shape.lineTo(W / 2, 0); shape.lineTo(W / 2, L - 0.12); shape.lineTo(0, L); shape.lineTo(-W / 2, L - 0.12); shape.closePath();
  const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1 }), steel);
  blade.position.set(0, 0.06, -T / 2);
  const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.014, L * 0.7, T + 0.014), edge);
  fuller.position.set(0, 0.06 + L * 0.38, 0);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.035, 0.045), gold);
  guard.position.y = 0.04;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.2, 8), grip);
  handle.position.y = -0.07;
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), gold);
  pommel.position.y = -0.18;
  g.add(blade, fuller, guard, handle, pommel);
  return g;
}

export class SpriteRig {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 50);
  private readonly key = new THREE.DirectionalLight(0xffffff, 1.6);
  private readonly pivot = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer;
  private readonly holder = new THREE.Group();
  private sword: THREE.Group | null = null;
  private swordLength = 0;
  private readonly hand: THREE.Object3D | null;
  private readonly hips: THREE.Object3D | null;
  /** Original Hips.position values per clip, so lock can be switched back. */
  private readonly hipValues = new Map<string, Float32Array>();
  private prepared = new Map<string, string>();
  private readonly offsets = new Map<string, THREE.Vector3>();

  private constructor(private readonly model: THREE.Object3D, readonly clips: Map<string, THREE.AnimationClip>, private readonly k: number) {
    this.canvas = document.createElement("canvas");
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(RAW_W, RAW_H, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8078, 1.6), this.key);
    this.pivot.add(model);
    this.scene.add(this.pivot);
    let hand: THREE.Object3D | null = null;
    let hips: THREE.Object3D | null = null;
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false;
        const m = mesh.material as THREE.MeshStandardMaterial;
        if (m && "metalness" in m) {
          m.metalness = Math.min(m.metalness ?? 0, 0.3);
          m.roughness = Math.max(m.roughness ?? 1, 0.55);
        }
      }
      if (o.name === "RightHand") hand = o;
      if (o.name === "Hips") hips = o;
    });
    this.hand = hand;
    this.hips = hips;
    (this.hand as THREE.Object3D | null)?.add(this.holder);
    this.mixer = new THREE.AnimationMixer(model);
    for (const [id, c] of clips) {
      const t = c.tracks.find((tr) => tr.name === "Hips.position");
      if (t) this.hipValues.set(id, Float32Array.from(t.values));
    }
    this.setView(35);
  }

  static async load(characterUrl: string, clipUrls: { id: string; url: string }[], heightM: number): Promise<SpriteRig> {
    const loader = new GLTFLoader();
    loader.setWithCredentials(true);
    const base = await loader.loadAsync(characterUrl);
    const clips = new Map<string, THREE.AnimationClip>();
    for (const c of clipUrls) {
      const g = await loader.loadAsync(c.url);
      const clip = g.animations[0];
      if (clip) clips.set(c.id, clip);
    }
    return new SpriteRig(base.scene, clips, heightM / 1.8);
  }

  get hasHand(): boolean {
    return this.hand !== null;
  }

  setView(elevationDeg: number) {
    const e = THREE.MathUtils.degToRad(elevationDeg);
    const k = this.k;
    const d = 10;
    this.cam.position.set(0, k + d * Math.sin(e), d * Math.cos(e));
    this.cam.lookAt(0, k, 0);
    // 2.9 x 3.75 (k-scaled), the canvas' 1:1.3 shape, tall enough for a jump.
    this.cam.left = -1.45 * k; this.cam.right = 1.45 * k; this.cam.top = 2.6 * k; this.cam.bottom = -1.15 * k;
    this.cam.updateProjectionMatrix();
    this.key.position.copy(this.cam.position).add(new THREE.Vector3(-6, 6, 0));
  }

  setSword(o: SwordOptions) {
    if (!this.hand) return;
    if (!this.sword || this.swordLength !== o.length) {
      if (this.sword) this.holder.remove(this.sword);
      this.sword = makeSword(o.length);
      this.swordLength = o.length;
      this.holder.add(this.sword);
    }
    this.holder.visible = o.on;
    this.model.updateMatrixWorld(true);
    const s = 1 / this.hand.getWorldScale(new THREE.Vector3()).x;
    this.holder.scale.setScalar(s);
    this.holder.rotation.set(...(o.rot.map(THREE.MathUtils.degToRad) as [number, number, number]));
    this.holder.position.set(o.pos[0] * s, o.pos[1] * s, o.pos[2] * s);
  }

  /** Removes horizontal hip travel: all of it when locked, otherwise the drift from start to end. */
  private prepare(id: string, lock: boolean) {
    const want = lock ? "lock" : "drift";
    if (this.prepared.get(id) === want) return;
    const clip = this.clips.get(id)!;
    const t = clip.tracks.find((tr) => tr.name === "Hips.position");
    const orig = this.hipValues.get(id);
    if (t && orig) {
      const v = t.values;
      v.set(orig);
      const n = v.length / 3, x0 = v[0]!, z0 = v[2]!, dx = v[v.length - 3]! - x0, dz = v[v.length - 1]! - z0;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        if (lock) { v[i * 3] = x0; v[i * 3 + 2] = z0; } else { v[i * 3]! -= dx * u; v[i * 3 + 2]! -= dz * u; }
      }
    }
    this.prepared.set(id, want);
    this.offsets.clear();
  }

  /** Poses clip `id` at fraction `u` of its from..to range, facing `dir`, and draws it. */
  frame(id: string, dir: number, u: number, range: ClipRange): HTMLCanvasElement {
    const clip = this.clips.get(id);
    if (!clip) throw new Error(`no clip ${id}`);
    this.prepare(id, range.lock);
    this.mixer.stopAllAction();
    const action = this.mixer.clipAction(clip);
    action.reset().play();
    // Centre the body: the hips of the clip's first frame stand over the origin.
    const key = `${id}:${range.from}`;
    let off = this.offsets.get(key);
    if (!off) {
      this.pivot.rotation.y = 0;
      this.model.position.set(0, 0, 0);
      action.time = clip.duration * range.from;
      this.mixer.update(0);
      this.model.updateMatrixWorld(true);
      const hp = this.hips ? this.hips.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
      off = new THREE.Vector3(-hp.x, 0, -hp.z);
      this.offsets.set(key, off);
    }
    this.model.position.copy(off);
    this.pivot.rotation.y = -(dir * Math.PI * 2) / 8;
    action.time = clip.duration * (range.from + (range.to - range.from) * u);
    this.mixer.update(0);
    this.renderer.render(this.scene, this.cam);
    return this.canvas;
  }

  dispose() {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
