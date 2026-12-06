import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Sunrise, Earth, Satellite, Compass, Mountain } from 'lucide-react';
import type { AppMode, EvaluatedSample, LandingSite } from '../types/mission';
import { surfaceModel } from '../engine/surfacePanorama';
import { wrap360 } from '../engine/constants';

/**
 * 3D sky dome: the same azimuth/elevation state the horizon chart plots, placed on a
 * celestial hemisphere the observer stands inside. Positions come from the engine
 * sample; the ground ring is `surfacePanorama`'s silhouette at true scale, so a body
 * that sits behind the ridge appears behind the ridge here too.
 */
interface Props {
  site: LandingSite;
  current: EvaluatedSample;
  mode: AppMode;
  visibilityBlocked?: boolean;
}

declare global {
  interface Window {
    __CHANDRA_SKYDOME__?: {
      bodies: { kind: string; az: number; el: number; visible: boolean }[];
      ridgeDeg: number;
      ridgeAz: number;
      yawDeg: number;
      pitchDeg: number;
    };
  }
}

const R = 48;
const toVec = (az: number, el: number, r = R) => {
  const a = (az * Math.PI) / 180;
  const e = (el * Math.PI) / 180;
  return new THREE.Vector3(
    r * Math.cos(e) * Math.sin(a),
    r * Math.sin(e),
    -r * Math.cos(e) * Math.cos(a),
  );
};

const BODY_COLOR = { sun: 0xf3c46b, earth: 0x4fc3e8, relay: 0xb08bd8 } as const;

export function SkyDome({ site, current, mode, visibilityBlocked }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const yawRef = useRef(current.sun.azimuthDeg);
  const pitchRef = useRef(8);
  const [error, setError] = useState<string | null>(null);
  const hint = 'drag to look around · scroll to zoom';

  const model = useMemo(() => surfaceModel(site.terrain, current, { stepDeg: 2, visibilityBlocked }), [site, current, visibilityBlocked]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'WebGL unavailable');
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(mount.clientWidth, mount.clientHeight || 420, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    const camera = new THREE.PerspectiveCamera(70, Math.max(1, mount.clientWidth) / Math.max(1, mount.clientHeight), 0.1, 400);
    camera.position.set(0, 0, 0);

    scene.add(new THREE.AmbientLight(0xffffff, 0.9));

    // Stars: deterministic, so the sky does not shimmer between renders.
    const starGeo = new THREE.BufferGeometry();
    const starPos: number[] = [];
    for (let i = 0; i < 900; i++) {
      // Stars stay above the local horizontal: nothing is drawn "under the ground".
      const az = (i * 137.508) % 360;
      const el = 1 + ((i * 41.13) % 88);
      const v = toVec(az, Math.min(el, 89), R * 0.98);
      starPos.push(v.x, v.y, v.z);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdfe7f5, size: 0.35, sizeAttenuation: true })));

    // Azimuth/elevation graticule.
    const gridMat = new THREE.LineBasicMaterial({ color: 0x2b3b52, transparent: true, opacity: 0.85 });
    for (const el of [0, 15, 30, 45, 60, 75]) {
      const pts: THREE.Vector3[] = [];
      for (let az = 0; az <= 360; az += 5) pts.push(toVec(az, el, R * 0.97));
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
    }
    for (let az = 0; az < 360; az += 45) {
      const pts = [toVec(az, 0, R * 0.97), toVec(az, 90, R * 0.97)];
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
    }

    // Ground ring: real silhouette from the visibility profile, extruded downward.
    const ringGeo = new THREE.BufferGeometry();
    const verts: number[] = [];
    const skyline = model.skyline;
    for (let i = 0; i < skyline.length - 1; i++) {
      const a = skyline[i];
      const b = skyline[i + 1];
      const va = toVec(a.azimuthDeg, a.elevationDeg, R * 0.95);
      const vb = toVec(b.azimuthDeg, b.elevationDeg, R * 0.95);
      const da = toVec(a.azimuthDeg, -40, R * 0.95);
      const db = toVec(b.azimuthDeg, -40, R * 0.95);
      verts.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, da.x, da.y, da.z);
      verts.push(vb.x, vb.y, vb.z, db.x, db.y, db.z, da.x, da.y, da.z);
    }
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    ringGeo.computeVertexNormals();
    scene.add(new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x6e6357, side: THREE.DoubleSide })));

    const ringLinePts = skyline.map((p) => toVec(p.azimuthDeg, p.elevationDeg, R * 0.95));
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringLinePts), new THREE.LineBasicMaterial({ color: 0xd8c8ab })));

    // Bodies.
    const markers: THREE.Object3D[] = [];
    for (const b of model.bodies) {
      const v = toVec(b.azimuthDeg, b.elevationDeg, R * 0.9);
      const clear = !visibilityBlocked && b.clearsRidge && b.engineVisible;
      const color = clear ? BODY_COLOR[b.kind] : 0x8c3030;
      const size = b.kind === 'sun' ? 2.1 : b.kind === 'earth' ? 1.5 : 1.0;
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(size, 20, 16),
        new THREE.MeshBasicMaterial({ color, transparent: !clear, opacity: clear ? 1 : 0.55 }),
      );
      sphere.position.copy(v);
      scene.add(sphere);
      markers.push(sphere);
      if (clear) {
        const halo = new THREE.Mesh(
          new THREE.SphereGeometry(size * 2.2, 16, 12),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18 }),
        );
        halo.position.copy(v);
        scene.add(halo);
        markers.push(halo);
      }
    }

    // Look-around: yaw/pitch on the camera at the sphere's centre.
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const apply = () => {
      const yaw = (yawRef.current * Math.PI) / 180;
      const pitch = (pitchRef.current * Math.PI) / 180;
      const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      camera.lookAt(dir);
    };
    apply();
    const onDown = (e: PointerEvent) => { dragging = true; lastX = e.clientX; lastY = e.clientY; };
    const onUp = () => { dragging = false; };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      yawRef.current = wrap360(yawRef.current - (e.clientX - lastX) * 0.25);
      pitchRef.current = Math.max(-30, Math.min(85, pitchRef.current + (e.clientY - lastY) * 0.2));
      lastX = e.clientX; lastY = e.clientY;
      apply();
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointermove', onMove);
    const onWheel = (e: WheelEvent) => { e.preventDefault(); camera.fov = Math.max(30, Math.min(100, camera.fov + Math.sign(e.deltaY) * 4)); camera.updateProjectionMatrix(); };
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    window.__CHANDRA_SKYDOME__ = {
      bodies: model.bodies.map((b) => ({ kind: b.kind, az: b.azimuthDeg, el: b.elevationDeg, visible: b.clearsRidge && b.engineVisible && !visibilityBlocked })),
      ridgeDeg: model.highestRidgeDeg,
      ridgeAz: model.highestRidgeAzimuthDeg,
      get yawDeg() { return yawRef.current; },
      get pitchDeg() { return pitchRef.current; },
    };

    let raf = 0;
    const loop = () => { renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    loop();

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight || 420;
      renderer.setSize(w, h, false);
      camera.aspect = Math.max(1, w) / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('wheel', onWheel);
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose()); else mat?.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
      delete window.__CHANDRA_SKYDOME__;
    };
  }, [model, visibilityBlocked]);

  const summary = model.bodies
    .map((b) => `${b.kind === 'sun' ? 'Sun' : b.kind === 'earth' ? 'Earth' : 'Relay'} azimuth ${b.azimuthDeg.toFixed(1)}°, elevation ${b.elevationDeg.toFixed(2)}°, ${b.clearsRidge && b.engineVisible ? 'above the ridge' : `obscured (${b.reason})`}`)
    .join('; ');

  return (
    <section className="panel" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="panel-header">
        <span className="panel-title"><Compass size={13} /> Sky dome · observer-centred</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="chip" title="Highest silhouette elevation"><Mountain size={11} /> horizon {model.highestRidgeDeg.toFixed(2)}° @ {model.highestRidgeAzimuthDeg.toFixed(0)}°</span>
          {model.bodies.map((b) => (
            <span key={b.kind} className={`chip ${visibilityBlocked || !(b.clearsRidge && b.engineVisible) ? 'blocked' : b.kind === 'sun' ? 'solar' : 'earth'}`}>
              {b.kind === 'sun' ? <Sunrise size={11} /> : b.kind === 'earth' ? <Earth size={11} /> : <Satellite size={11} />}
              {' '}{b.azimuthDeg.toFixed(0)}° / {b.elevationDeg.toFixed(1)}°
            </span>
          ))}
        </div>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 340, background: '#070b14' }}>
        <div ref={mountRef} style={{ position: 'absolute', inset: 0 }} role="img" aria-label={`Sky dome. ${summary}.${visibilityBlocked ? ' Visibility claims are gated for this analysis.' : ''}`} />
        {error && (
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--muted)', fontSize: 12, textAlign: 'center', padding: 20 }}>
            WebGL is unavailable in this browser, so the dome cannot render. The numbers are unaffected: {summary}.
          </div>
        )}
        {!error && (
          <div className="tooltip" style={{ left: 12, top: 12 }}>{hint}</div>
        )}
      </div>
      <div style={{ display: 'flex', gap: 16, padding: '6px 12px', borderTop: '1px solid var(--border)', fontSize: 10, color: 'var(--dim)', flexWrap: 'wrap' }}>
        <span><span style={{ color: '#f3c46b' }}>●</span> Sun</span>
        <span><span style={{ color: '#4fc3e8' }}>●</span> Earth</span>
        <span><span style={{ color: '#b08bd8' }}>✕</span> Relay (geometry only)</span>
        <span><span style={{ color: '#8c3030' }}>●</span> Behind the ridge or gated</span>
        <span style={{ marginLeft: 'auto' }} className="mono">{model.provenance}</span>
      </div>
      {mode === 'educator' && (
        <div style={{ padding: '8px 12px', borderTop: '1px solid var(--border)', fontSize: 11, color: 'var(--muted)', lineHeight: 1.5 }}>
          <strong style={{ color: 'var(--text)' }}>The dome is the sky, seen from the ground.</strong>{' '}
          The grey ring is the real horizon profile: where it is high, a body has to climb further before it becomes visible. Drag to look towards a bearing and watch the markers drop behind the ring.
        </div>
      )}
    </section>
  );
}
