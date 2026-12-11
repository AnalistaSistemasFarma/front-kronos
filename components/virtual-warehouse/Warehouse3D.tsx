'use client';

/**
 * 3D view of a virtual warehouse (three.js). Loaded ONLY with a dynamic import (see WarehouseModule):
 * three.js stays in its own chunk and never reaches the server bundle or the other pages.
 *
 * Plan coordinates (x right, z down) map to world x/z with y up. Zones are extruded polygons,
 * racks are boxes with their levels, walls follow the building outline and routes are tubes with
 * moving markers. In walkthrough mode the camera follows the selected route (first person or guided)
 * and pauses at each zone the route reaches; each frame advances the pure `walkStep` cursor.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Alert } from '@mantine/core';
import { WALK_EYE_HEIGHT, WALK_SPEED_MPS, WALK_STOP_SECONDS, type RouteType } from '../../lib/virtual-warehouse/constants';
import { WALK_START, boundsOf, cumulativeLengths, pointAlong, polygonCentroid, routeStops, walkStep, type Point, type WalkCursor } from '../../lib/virtual-warehouse/geometry';
import type { WarehouseDetail } from '../../lib/virtual-warehouse/rules';

export type CameraMode = 'first_person' | 'guided';

export interface WalkProgress {
  fraction: number;
  zoneId: number | null;
  done: boolean;
}

export interface Warehouse3DProps {
  warehouse: WarehouseDetail;
  visibleRouteTypes: ReadonlySet<RouteType>;
  showWalls: boolean;
  selectedZoneId: number | null;
  onZoneClick: (zoneId: number | null) => void;
  mode: 'orbit' | 'walk';
  walkRouteId: number | null;
  playing: boolean;
  speed: number;
  cameraMode: CameraMode;
  /** Changes to this number restart the walkthrough from the start. */
  restartKey: number;
  onWalkProgress?: (p: WalkProgress) => void;
}

const FLAT_ZONE = 0.2;
const MARKER_SPACING = 7;
const MARKER_SPEED = 2.5;

interface SceneRefs {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  zoneMeshes: Map<number, THREE.Mesh>;
  routeGroups: Map<number, { type: RouteType; group: THREE.Group; markers: THREE.Mesh[]; points: Point[]; cumulative: number[]; stops: { zoneId: number; distance: number }[] }>;
  walls: THREE.Group;
  walker: THREE.Mesh;
  home: { position: THREE.Vector3; target: THREE.Vector3 };
}

function shapeFrom(poly: readonly Point[]): THREE.Shape {
  const s = new THREE.Shape();
  poly.forEach(([x, z], i) => (i === 0 ? s.moveTo(x, z) : s.lineTo(x, z)));
  s.closePath();
  return s;
}

/** Floor polygon extruded up to the given height (the shape plane maps to the world floor). */
function extrude(poly: readonly Point[], height: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shapeFrom(poly), { depth: height, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, height, 0);
  return g;
}

function labelSprite(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(64, 64, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fillStyle = '#1f2937';
    ctx.font = 'bold 60px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 68);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(2.6, 2.6, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function disposeScene(scene: THREE.Scene) {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      (x as THREE.MeshBasicMaterial).map?.dispose();
      x.dispose();
    }
  });
}

export default function Warehouse3D(props: Warehouse3DProps) {
  const { warehouse, visibleRouteTypes, showWalls, selectedZoneId, mode, walkRouteId, playing, speed, cameraMode, restartKey } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneRefs | null>(null);
  const [failed, setFailed] = useState(false);
  // Latest props for the animation loop (no scene rebuild on each change).
  const live = useRef(props);
  live.current = props;
  const walk = useRef<{ cursor: WalkCursor; lastStop: number; heading: number; lastReport: number }>({ cursor: WALK_START, lastStop: -2, heading: 0, lastReport: 0 });

  // Build the scene once per warehouse.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef2f6');
    const b = boundsOf(warehouse.outline.length ? warehouse.outline : warehouse.zones.flatMap((z) => z.polygon));
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ, 10);

    const camera = new THREE.PerspectiveCamera(50, host.clientWidth / Math.max(1, host.clientHeight), 0.1, span * 10);
    const home = { position: new THREE.Vector3(cx + span * 0.15, span * 0.75, cz + span * 0.85), target: new THREE.Vector3(cx, 0, cz) };
    camera.position.copy(home.position);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(home.target);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.minDistance = 3;
    controls.maxDistance = span * 3;
    controls.update();

    scene.add(new THREE.HemisphereLight('#ffffff', '#9aa4b2', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4);
    sun.position.set(cx - span, span, cz - span * 0.5);
    scene.add(sun);

    // Floor of the building and a wider ground.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 4, span * 4), new THREE.MeshStandardMaterial({ color: '#dfe5ec' }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.02, cz);
    scene.add(ground);
    if (warehouse.outline.length >= 3) {
      const floor = new THREE.Mesh(extrude(warehouse.outline, 0.01), new THREE.MeshStandardMaterial({ color: '#fafafa' }));
      scene.add(floor);
    }

    // Walls along the outline (translucent so the inside stays visible).
    const walls = new THREE.Group();
    const wallMat = new THREE.MeshStandardMaterial({ color: '#9aa3ad', transparent: true, opacity: 0.28, depthWrite: false });
    const o = warehouse.outline;
    for (let i = 0; i < o.length; i++) {
      const [x1, z1] = o[i];
      const [x2, z2] = o[(i + 1) % o.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.01) continue;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(len, warehouse.wallHeight, 0.25), wallMat);
      wall.position.set((x1 + x2) / 2, warehouse.wallHeight / 2, (z1 + z2) / 2);
      wall.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
      walls.add(wall);
    }
    scene.add(walls);

    // Zones.
    const zoneMeshes = new Map<number, THREE.Mesh>();
    for (const z of warehouse.zones) {
      const flat = z.height < FLAT_ZONE;
      const h = flat ? 0.06 : z.height;
      const mat = new THREE.MeshStandardMaterial({ color: z.color, transparent: true, opacity: flat ? 0.7 : 0.55, depthWrite: flat });
      const mesh = new THREE.Mesh(extrude(z.polygon, h), mat);
      mesh.userData.zoneId = z.id;
      mesh.renderOrder = flat ? 1 : 2;
      zoneMeshes.set(z.id, mesh);
      scene.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: new THREE.Color(z.color).multiplyScalar(0.6) }));
      scene.add(edges);
      const [lx, lz] = polygonCentroid(z.polygon);
      const label = labelSprite(String(z.number), z.color);
      label.position.set(lx, h + 1.6, lz);
      scene.add(label);
    }

    // Racks with their levels.
    for (const r of warehouse.racks) {
      const group = new THREE.Group();
      group.position.set(r.x, 0, r.z);
      group.rotation.y = -THREE.MathUtils.degToRad(r.rotation);
      const body = new THREE.Mesh(new THREE.BoxGeometry(r.width, r.height, r.depth), new THREE.MeshStandardMaterial({ color: r.color, transparent: true, opacity: 0.85 }));
      body.position.set(r.width / 2, r.height / 2, r.depth / 2);
      group.add(body);
      const lineMat = new THREE.LineBasicMaterial({ color: '#ffffff' });
      for (let l = 1; l < r.levels; l++) {
        const y = (r.height * l) / r.levels;
        const g = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, y, -0.01),
          new THREE.Vector3(r.width, y, -0.01),
          new THREE.Vector3(r.width, y, r.depth + 0.01),
          new THREE.Vector3(0, y, r.depth + 0.01),
          new THREE.Vector3(0, y, -0.01),
        ]);
        group.add(new THREE.Line(g, lineMat));
      }
      scene.add(group);
    }

    // Routes: tube + moving markers.
    const routeGroups: SceneRefs['routeGroups'] = new Map();
    for (const route of warehouse.routes) {
      const group = new THREE.Group();
      const path = new THREE.CurvePath<THREE.Vector3>();
      for (let i = 1; i < route.points.length; i++) {
        const a = route.points[i - 1];
        const c = route.points[i];
        path.add(new THREE.LineCurve3(new THREE.Vector3(a[0], 0.12, a[1]), new THREE.Vector3(c[0], 0.12, c[1])));
      }
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(path, Math.max(8, route.points.length * 6), 0.14, 6, false),
        new THREE.MeshStandardMaterial({ color: route.color, emissive: route.color, emissiveIntensity: 0.35 })
      );
      group.add(tube);
      const markers: THREE.Mesh[] = [];
      const count = Math.max(1, Math.floor(route.length / MARKER_SPACING));
      const markerGeo = new THREE.SphereGeometry(0.32, 12, 8);
      const markerMat = new THREE.MeshStandardMaterial({ color: route.color, emissive: route.color, emissiveIntensity: 0.6 });
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(markerGeo, markerMat);
        group.add(m);
        markers.push(m);
      }
      scene.add(group);
      routeGroups.set(route.id, {
        type: route.type,
        group,
        markers,
        points: route.points,
        cumulative: cumulativeLengths(route.points),
        stops: routeStops(route.points, warehouse.zones.map((z) => ({ id: z.id, polygon: z.polygon }))),
      });
    }

    // Walker shown in guided mode.
    const walker = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.1, 4, 10), new THREE.MeshStandardMaterial({ color: '#111827' }));
    walker.visible = false;
    scene.add(walker);

    sceneRef.current = { renderer, scene, camera, controls, zoneMeshes, routeGroups, walls, walker, home };

    // Click (without drag) selects a zone.
    const raycaster = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects([...zoneMeshes.values()], false)[0];
      live.current.onZoneClick(hit ? (hit.object.userData.zoneId as number) : null);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    const resize = new ResizeObserver(() => {
      const w = host.clientWidth;
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    resize.observe(host);

    // Animation loop.
    const clock = new THREE.Clock();
    let markerTime = 0;
    let frame = 0;
    const tmp = new THREE.Vector3();
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.1, clock.getDelta());
      const p = live.current;
      markerTime += dt;
      for (const rg of routeGroups.values()) {
        if (!rg.group.visible) continue;
        const total = rg.cumulative[rg.cumulative.length - 1];
        rg.markers.forEach((m, i) => {
          const d = (markerTime * MARKER_SPEED + i * MARKER_SPACING) % total;
          const { point } = pointAlong(rg.points, d, rg.cumulative);
          m.position.set(point[0], 0.35, point[1]);
        });
      }

      const route = p.mode === 'walk' && p.walkRouteId !== null ? warehouse.routes.find((r) => r.id === p.walkRouteId) : undefined;
      if (route) {
        controls.enabled = false;
        const rg = routeGroups.get(route.id);
        const cumulative = rg?.cumulative ?? cumulativeLengths(route.points);
        const stops = rg?.stops ?? [];
        const w = walk.current;
        if (p.playing) w.cursor = walkStep(w.cursor, dt, route.length, stops.map((s) => s.distance), WALK_SPEED_MPS * p.speed, WALK_STOP_SECONDS);
        const state = w.cursor;
        const at = pointAlong(route.points, state.distance, cumulative);
        // Smooth turns.
        let diff = at.heading - w.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        w.heading += diff * Math.min(1, dt * 4);
        const dir = tmp.set(Math.cos(w.heading), 0, Math.sin(w.heading));
        if (p.cameraMode === 'first_person') {
          walker.visible = false;
          camera.position.set(at.point[0], WALK_EYE_HEIGHT, at.point[1]);
          camera.lookAt(at.point[0] + dir.x * 6, WALK_EYE_HEIGHT - 0.3, at.point[1] + dir.z * 6);
        } else {
          walker.visible = true;
          walker.position.set(at.point[0], 0.85, at.point[1]);
          // High enough to see over 6 m racks.
          camera.position.set(at.point[0] - dir.x * 10, 15, at.point[1] - dir.z * 10);
          camera.lookAt(at.point[0], 0.8, at.point[1]);
        }
        const now = performance.now();
        const stopIndex = state.stopIndex ?? -1;
        if (p.onWalkProgress && (stopIndex !== w.lastStop || now - w.lastReport > 250)) {
          w.lastStop = stopIndex;
          w.lastReport = now;
          p.onWalkProgress({
            fraction: route.length > 0 ? Math.min(1, state.distance / route.length) : 1,
            zoneId: state.stopIndex !== null ? stops[state.stopIndex].zoneId : null,
            done: state.done,
          });
        }
      } else {
        walker.visible = false;
        controls.enabled = true;
        controls.update();
      }
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      disposeScene(scene);
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, [warehouse]);

  // Route visibility (in walk mode the selected route is always shown).
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    for (const [id, rg] of s.routeGroups) rg.group.visible = visibleRouteTypes.has(rg.type) || (mode === 'walk' && id === walkRouteId);
  }, [visibleRouteTypes, mode, walkRouteId, warehouse]);

  useEffect(() => {
    const s = sceneRef.current;
    if (s) s.walls.visible = showWalls;
  }, [showWalls, warehouse]);

  // Selected zone: stronger and lit.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    for (const [id, mesh] of s.zoneMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const on = id === selectedZoneId;
      mat.emissive.set(on ? '#ffffff' : '#000000');
      mat.emissiveIntensity = on ? 0.25 : 0;
      mat.opacity = on ? 0.9 : mesh.renderOrder === 1 ? 0.7 : 0.55;
    }
  }, [selectedZoneId, warehouse]);

  // Restart the walkthrough when the route, the restart key or the mode changes; back to the orbit view on exit.
  useEffect(() => {
    walk.current = { cursor: WALK_START, lastStop: -2, heading: 0, lastReport: 0 };
    const route = warehouse.routes.find((r) => r.id === walkRouteId);
    if (route && route.points.length > 1) walk.current.heading = pointAlong(route.points, 0).heading;
    const s = sceneRef.current;
    if (s && mode === 'orbit') {
      s.camera.position.copy(s.home.position);
      s.controls.target.copy(s.home.target);
      s.controls.update();
    }
  }, [walkRouteId, restartKey, mode, warehouse]);

  if (failed) {
    return (
      <Alert color='yellow' title='Vista 3D no disponible'>
        Su navegador no permite gráficos 3D (WebGL). Use el plano 2D.
      </Alert>
    );
  }
  return <div ref={hostRef} data-testid='warehouse-3d' style={{ width: '100%', height: '100%', minHeight: 320, borderRadius: 8, overflow: 'hidden' }} />;
}
