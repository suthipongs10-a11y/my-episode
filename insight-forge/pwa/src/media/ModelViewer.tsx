import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/**
 * A GLB model on a turntable: drag to turn, pinch or scroll to zoom. Loaded
 * lazily (three.js is large) and torn down when it leaves the page.
 */
export function ModelViewer({ url, label }: { url: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const width = el.clientWidth || 320;
    const height = Math.round(width * 0.8);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(3, 5, 4);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(35, width / height, 0.01, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.5;

    let frame = 0;
    let alive = true;
    const loop = () => {
      if (!alive) return;
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(loop);
    };

    new GLTFLoader().load(
      url,
      (gltf) => {
        if (!alive) return;
        const model = gltf.scene;
        // Frame the model whatever its size or origin.
        const bounds = new THREE.Box3().setFromObject(model);
        const size = bounds.getSize(new THREE.Vector3());
        const center = bounds.getCenter(new THREE.Vector3());
        model.position.sub(center);
        scene.add(model);
        const radius = Math.max(size.x, size.y, size.z) || 1;
        camera.position.set(radius * 1.2, radius * 0.8, radius * 1.6);
        camera.near = radius / 100;
        camera.far = radius * 100;
        camera.updateProjectionMatrix();
        controls.target.set(0, 0, 0);
        setState("ready");
        loop();
      },
      undefined,
      () => alive && setState("error"),
    );

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      controls.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) {
          for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
          m.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [url]);

  return (
    <div className="model-viewer" ref={box} role="img" aria-label={`โมเดล 3 มิติ ${label}`}>
      {state === "loading" && <p className="hint">กำลังโหลดโมเดล…</p>}
      {state === "error" && <p className="field-error">โหลดโมเดลไม่สำเร็จ</p>}
    </div>
  );
}
