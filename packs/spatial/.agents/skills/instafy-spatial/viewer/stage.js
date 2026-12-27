import {
  Box3, CanvasTexture, Color, DirectionalLight, FogExp2, GridHelper, Group, HemisphereLight,
  LoadingManager, Mesh, MeshBasicMaterial, PerspectiveCamera, Plane, Raycaster,
  PlaneGeometry, RingGeometry, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const UP = { y: 0, z: -Math.PI / 2, '-y': Math.PI, '-z': Math.PI / 2 };
const box = bounds => new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max));

async function bytes(url, mib, signal) {
  const local = new URL(url, location.href);
  if (local.origin !== location.origin || !/^https?:$/.test(local.protocol)) throw new Error();
  const response = await fetch(local, { signal, redirect: 'error' });
  const limit = mib * 1024 * 1024;
  if (!response.ok || Number(response.headers.get('Content-Length')) > limit) throw new Error();
  const data = await response.arrayBuffer();
  if (!data.byteLength || data.byteLength > limit) throw new Error();
  return data;
}

function release(group) {
  group.removeFromParent();
  group.traverse(object => {
    object.geometry?.dispose();
    if (!object.material) return;
    for (const material of [object.material].flat()) {
      for (const item of Object.values(material)) {
        if (item?.isTexture) {
          item.image?.close?.();
          item.dispose();
        }
      }
      material.dispose();
    }
  });
}

function position(group, model) {
  group.position.set(model.x, 0, model.z);
  group.rotation.y = model.yaw * Math.PI / 180;
  group.scale.setScalar(model.scale);
}

function align(mesh, room) {
  mesh.rotation.x = UP[room.up];
  mesh.scale.setScalar(room.scale);
  mesh.position.y = -room.floor * room.scale;
}

// Project low edges and faces into a small mask once, before applying the
// instance transform. Separate feet stay separate even under a wide top.
function floorShadow(offset, bounds) {
  const { x, y, z } = box(bounds).getSize(new Vector3());
  const span = Math.max(x, z);
  if (!(x > 0 && y > 0 && z > 0 && Number.isFinite(span))) return;
  const size = 128, width = span * 1.6;
  // Skip complex models rather than stalling a phone or drawing partial feet.
  const meshes = [];
  let corners = 0;
  offset.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.material.transparent || mesh.material.opacity < mesh.material.alphaTest) return;
    const { index, attributes: { position } } = mesh.geometry;
    const count = index?.count ?? position.count;
    corners += count;
    meshes.push({ mesh, index, position, count });
  });
  if (!corners || corners > 180000) return;
  const mask = document.createElement('canvas');
  mask.width = mask.height = size;
  const ctx = mask.getContext('2d');
  if (!ctx) return;
  const cutoff = .045 * Math.min(y, span);
  const point = new Vector3();
  let contacts = 0;
  offset.updateMatrixWorld(true);
  for (const { mesh, index, position, count } of meshes) {
    for (let i = 0; i < count; i += 3) {
      let low = 0;
      for (let j = i; j < i + 3; j++) {
        point.fromBufferAttribute(position, index ? index.getX(j) : j).applyMatrix4(mesh.matrixWorld);
        if (point.y > cutoff) continue;
        const u = size * (.5 + point.x / width), v = size * (.5 + point.z / width);
        if (low === 0) {
          ctx.beginPath();
          ctx.moveTo(u, v);
        } else ctx.lineTo(u, v);
        low++;
      }
      if (low < 2) continue;
      contacts++;
      if (low === 3) ctx.fill();
      ctx.stroke();
    }
  }
  if (!contacts) return;
  // Draw only the blurred silhouettes onto the texture. The tight edge
  // meets the foot and the wider, fainter pass fades into the room.
  const surface = mask.cloneNode();
  const shade = surface.getContext('2d');
  if (!shade) return;
  shade.shadowOffsetX = size;
  shade.shadowColor = 'rgba(0,0,0,.52)';
  shade.shadowBlur = 6;
  shade.drawImage(mask, -size, 0);
  shade.shadowColor = 'rgba(0,0,0,.34)';
  shade.shadowBlur = 19;
  shade.drawImage(mask, -size, 0);
  const shadow = new Mesh(new PlaneGeometry(width, width), new MeshBasicMaterial({
    map: new CanvasTexture(surface), transparent: true, depthWrite: false,
  }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1; // Above the scan, below the grid and selection ring.
  shadow.raycast = () => {};
  return shadow;
}

export function createStage(canvas, { select, place, notify, failed, presentation = false,
  autoFrame = !presentation, contactShadows = !presentation, rendered }) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!context) throw new Error('WebGL 2 unavailable.');
  const renderer = new WebGLRenderer({ canvas, context });
  const scene = new Scene();
  const camera = new PerspectiveCamera(46, 1, 0.01, 500);
  const orbit = new OrbitControls(camera, canvas);
  orbit.minDistance = 0.04;
  if (!presentation) orbit.maxPolarAngle = Math.PI / 2 - 0.01;
  orbit.screenSpacePanning = false;
  const light = new DirectionalLight(0xfff7ee, 2.45);
  light.position.set(3, 5, 2);
  let grid = new GridHelper(24, 96, 0xa2ada7, 0xbcc5c2);
  let gridWidth = 24;
  grid.material.transparent = true;
  grid.material.depthWrite = false;
  grid.renderOrder = 2;
  const ring = new Mesh(new RingGeometry(0.95, 1, 96),
    new MeshBasicMaterial({ color: 0x167964, transparent: true, opacity: 0.95, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 3;
  ring.visible = false;
  scene.add(grid, ring, light, new HemisphereLight(0xffffff, 0xd7e2ee, 2.1));
  const models = new Map();
  let active, frame, disposed, placing = false, spark, scan, scanRequest;
  let panelHeight = 0;
  let showScan = true, showGrid = !presentation, showShadows = contactShadows, queue = Promise.resolve();
  const dark = matchMedia('(prefers-color-scheme: dark)');

  // Loading the bytes can finish several frames before Spark draws its first sorted splats.
  let pendingFrame = false;
  function hasContent() {
    if (active.room && showScan && !(scan && spark?.visible && spark.activeSplats > 0)) return false;
    return [...models.values()].every(entry => entry.loaded);
  }

  // On-demand repaint includes asynchronous Spark sort completions.
  function draw() {
    if (frame || disposed || document.hidden) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (disposed) return;
      try {
        renderer.render(scene, camera);
      } catch {
        if (spark?.visible) {
          spark.visible = false;
          notify('Couldn’t render the scan. Try a smaller room file.', 'error');
          draw();
        } else failed();
        return;
      }
      if (pendingFrame && hasContent()) {
        pendingFrame = false;
        rendered();
      }
    });
  }

  function theme() {
    scene.background = new Color(dark.matches ? 0x1d2423 : 0xeef1ef);
    scene.fog = new FogExp2(scene.background, active?.room && showScan ? 0.002 : 0.057);
    grid.material.opacity = dark.matches ? 0.16 : 0.56;
    ring.material.color.set(dark.matches || (active?.room && showScan) ? 0x65efcb : 0x167964);
    draw();
  }

  let usingOpening = false;
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height || disposed) return;
    renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio || 1, 1.4), 2, Math.sqrt(2300000 / (width * height))));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (autoFrame) {
      // Preserve horizontal coverage in a narrow chat, with a limit on distortion.
      const fit = 360 / Math.PI * Math.atan(Math.tan(Math.PI / 6) / camera.aspect);
      camera.fov = usingOpening ? Math.max(60, Math.min(96, fit)) : 46;
    }
    // Keep the visual centre above the model controls on short phone screens.
    const bottom = active?.models.length ? (active.selected && !active.readOnly ? 116 : 62) : 0;
    if (presentation) camera.updateProjectionMatrix();
    else camera.setViewOffset(width, height, 0, Math.min(height * 0.25, ((panelHeight && width < 700 ? panelHeight : bottom) - 40) / 2), width, height);
    draw();
  }

  function roomFrame(room) {
    const corners = box(room.focusBounds || room.bounds);
    const frame = new Box3();
    for (const corner of [corners.min, corners.max]) {
      corner.applyAxisAngle(new Vector3(1, 0, 0), UP[room.up]);
      corner.y -= room.floor;
      frame.expandByPoint(corner.multiplyScalar(room.scale));
    }
    return frame;
  }

  function floorGrid() {
    const room = active?.room;
    const area = showScan && room?.bounds && roomFrame(room);
    const size = area && area.getSize(new Vector3());
    // Quarter-metre squares stay square when a scan has a rectangular footprint.
    const width = area ? Math.min(48, Math.max(1, Math.ceil(Math.max(size.x, size.z)))) : 24;
    if (width !== gridWidth) {
      release(grid);
      grid = new GridHelper(width, width * 4, 0xa2ada7, 0xbcc5c2);
      grid.material.transparent = true;
      grid.material.depthWrite = false;
      grid.renderOrder = 2;
      gridWidth = width;
      scene.add(grid);
      theme();
    }
    grid.visible = placing || showGrid;
    if (area) area.getCenter(grid.position);
    else grid.position.copy(orbit.target);
    grid.position.y = 0;
  }

  function reset() {
    const target = new Vector3();
    const room = showScan && active?.room;
    const selected = active?.models.find(m => m.id === active.selected);
    let distance = 4;
    const direction = room ? new Vector3(0.36, 0.22, 1) : new Vector3(0.6, 0.49, 1);
    const view = autoFrame && room?.opening;
    usingOpening = !!view && view.up === room.up;
    if (usingOpening) {
      target.fromArray(view.target);
      direction.fromArray(view.eye).sub(target);
      distance = direction.length() * room.scale;
      target.y -= room.floor;
      target.multiplyScalar(room.scale);
      if (selected) {
        // Approach from the sampled clear space. Looking from the nearest
        // outer wall instead can hide the entire selection on reopen.
        const object = box(selected.bounds).getSize(new Vector3()).multiplyScalar(selected.scale);
        const eye = target.clone().addScaledVector(direction, room.scale);
        target.set(selected.x, object.y / 2, selected.z);
        const offset = eye.sub(target);
        const size = Math.max(.04, object.length());
        distance = Math.max(size * 1.5, Math.min(size * 2.5, offset.length()));
        if (Math.hypot(offset.x, offset.z) > size * .25) direction.copy(offset);
        const span = Math.hypot(direction.x, direction.z);
        direction.y = Math.max(span * .25, Math.min(span * .85, direction.y));
      }
    } else if (room?.bounds) {
      const corners = roomFrame(room);
      const size = corners.getSize(new Vector3());
      corners.getCenter(target);
      distance = Math.max(0.4, Math.min(size.z * 0.96, size.x + size.y, 5));
      target.y = Math.min(1, size.y * 0.225);
      if (selected) {
        // Look in from the selected side of a large room. Camera framing
        // never moves the model, changes its scale or guesses a floor.
        const object = box(selected.bounds).getSize(new Vector3()).multiplyScalar(selected.scale);
        const horizontal = new Vector3(selected.x - target.x, 0, selected.z - target.z);
        if (horizontal.length() > 1) {
          direction.copy(horizontal.normalize());
          direction.y = 0.3;
        }
        target.set(selected.x, object.y * 0.8, selected.z);
        const fit = Math.max(object.y, Math.hypot(object.x, object.z) / Math.min(1, camera.aspect));
        distance = Math.max(fit * 1.65, Math.min(distance, Math.max(2.5, fit * 2.8)));
      }
    } else if (active?.models.length) {
      const bounds = new Box3();
      for (const model of active.models) {
        if (selected && model !== selected) continue;
        const size = box(model.bounds).getSize(new Vector3()).multiplyScalar(model.scale);
        const offset = new Vector3(Math.hypot(size.x, size.z), size.y, Math.hypot(size.x, size.z));
        const center = new Vector3(model.x, size.y / 2, model.z);
        bounds.expandByPoint(center.clone().addScaledVector(offset, 0.5));
        bounds.expandByPoint(center.addScaledVector(offset, -0.5));
      }
      bounds.getCenter(target);
      const size = bounds.getSize(new Vector3());
      distance = Math.max(0.08, size.y * 2.35, 1.85 * size.x / Math.min(1, camera.aspect));
    }
    camera.position.copy(direction.normalize().multiplyScalar(distance).add(target));
    camera.far = Math.max(500, distance * 10);
    resize();
    orbit.target.copy(target);
    orbit.update();
    floorGrid();
    draw();
  }

  function highlight(model, point) {
    ring.visible = !!model && !presentation;
    if (model) {
      const size = box(model.bounds).getSize(new Vector3());
      ring.position.set(point?.x ?? model.x, 0.002, point?.z ?? model.z);
      ring.scale.setScalar(Math.max(0.05, Math.hypot(size.x, size.z) * model.scale * 0.56));
    }
    draw();
  }

  async function loadModel(model, entry) {
    const { signal } = entry.request;
    try {
      signal.throwIfAborted();
      const data = await bytes(model.url, 12, signal);
      const manager = new LoadingManager();
      manager.setURLModifier(url => {
        if (!url.startsWith('blob:')) throw new Error();
        return url;
      });
      const { scene: glb } = await new GLTFLoader(manager).parseAsync(data, '');
      if (signal.aborted) return release(glb);
      // Translate a wrapper so an authored root transform is preserved.
      const offset = new Group();
      const center = box(model.bounds).getCenter(new Vector3());
      offset.position.set(-center.x, -model.bounds.min[1], -center.z);
      offset.add(glb);
      if (contactShadows) {
        try { entry.shadow = floorShadow(offset, model.bounds); }
        catch { /* Optional canvas effects must not prevent the model opening. */ }
      }
      entry.group.add(offset);
      if (entry.shadow) {
        entry.shadow.visible = showShadows;
        entry.group.add(entry.shadow);
      }
      // Site authors can attach their own children before the GLB arrives.
      entry.loaded = true;
      draw();
    } catch {
      if (!signal.aborted) notify('Couldn’t open ' + model.name + '. Try a self-contained GLB.', 'error');
    }
  }

  async function loadRoom(room, signal) {
    let candidate;
    try {
      notify('Opening room scan…');
      const [{ SparkRenderer, SplatMesh }, data] = await Promise.all([
        import('@sparkjsdev/spark'), bytes(room.url, 20, signal),
      ]);
      signal.throwIfAborted();
      const fileType = /\.spz$/i.test(room.name) || /\.spz$/i.test(room.url) ? 'spz' : 'ply';
      candidate = new SplatMesh({ fileBytes: data, fileType, lod: false, raycastable: false });
      await candidate.initialized;
      signal.throwIfAborted();
      spark ??= new SparkRenderer({ renderer, onDirty: draw, enableLod: false });
      scan = candidate;
      scan.visible = spark.visible = showScan;
      align(scan, active.room);
      scene.add(spark, scan);
      notify('');
      draw();
    } catch {
      candidate?.dispose();
      if (!signal.aborted) notify('Couldn’t open the room scan.' + (presentation ? '' : ' You can still arrange models on the grid.'), 'error');
    }
  }

  function preview(model, room) {
    if (model) {
      const entry = models.get(model.id);
      if (entry) position(entry.group, model);
    }
    highlight(model);
    if (scan && room) align(scan, room);
    draw();
  }

  // A chat edit can send a model outside the current view. Keep the
  // user's orbit and zoom when a nearby move still leaves it on screen.
  function needsFocus(model) {
    if (!model) return false;
    const before = active?.models.find(m => m.id === model.id);
    if (active?.selected === model.id && before?.x === model.x && before.z === model.z) return false;
    camera.updateMatrixWorld();
    const height = (model.bounds.max[1] - model.bounds.min[1]) * model.scale;
    const p = new Vector3(model.x, height / 2, model.z).project(camera);
    return Math.abs(p.x) > 0.94 || Math.abs(p.y) > 0.94 || Math.abs(p.z) > 1;
  }

  function sync(state) {
    const selected = state.models.find(m => m.id === state.selected);
    const changedRoom = active?.room?.url !== state.room?.url;
    const aligned = ['up', 'floor', 'scale'].some(k => active?.room?.[k] !== state.room?.[k]);
    // Align can add the first opening estimate to an older room without changing its axes.
    const newOpening = JSON.stringify(active?.room?.opening) !== JSON.stringify(state.room?.opening);
    const frameSelection = !active || (autoFrame && (changedRoom || aligned || newOpening ||
      (!active.models.length && state.models.length) || needsFocus(selected)));
    active = state;
    pendingFrame = !!rendered;
    if (changedRoom) {
      scanRequest?.abort();
      scan?.removeFromParent();
      scan?.dispose();
      scan = null;
      if (state.room) {
        scanRequest = new AbortController();
        void loadRoom(state.room, scanRequest.signal);
      }
    }
    for (const [id, entry] of models) {
      if (state.models.some(model => model.id === id && model.url === entry.url)) continue;
      entry.request.abort();
      release(entry.group);
      models.delete(id);
    }
    for (const model of state.models) {
      if (!models.has(model.id)) {
        const entry = { group: new Group(), url: model.url, loaded: false, request: new AbortController() };
        models.set(model.id, entry);
        scene.add(entry.group);
        queue = queue.then(() => loadModel(model, entry));
      }
      position(models.get(model.id).group, model);
    }
    floorGrid();
    preview(selected, state.room);
    theme();
    if (frameSelection) reset();
    else resize();
  }

  const ray = new Raycaster();
  const floor = new Plane(new Vector3(0, 1, 0), 0);
  function cast(event) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new Vector2(2 * (event.clientX - rect.x) / rect.width - 1,
      1 - 2 * (event.clientY - rect.y) / rect.height), camera);
    return ray.ray.intersectPlane(floor, new Vector3());
  }
  let down;
  canvas.addEventListener('pointerdown', event => { down = event.isPrimary && event.button === 0 ? event : null; });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointermove', event => {
    if (down && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 5) down = null;
    if (placing && !event.buttons) highlight(active.models.find(m => m.id === active.selected), cast(event));
  });
  canvas.addEventListener('pointerup', event => {
    if (presentation || !down || down.pointerId !== event.pointerId || !active) return;
    down = null;
    const point = cast(event);
    if (placing) {
      if (!point || Math.max(Math.abs(point.x), Math.abs(point.z)) > 10000) {
        return notify('Choose a spot on the floor below the horizon.');
      }
      return place(Number(point.x.toFixed(3)), Number(point.z.toFixed(3)));
    }
    let id = null, nearest = Infinity;
    for (const [key, { group }] of models) {
      const hit = ray.intersectObject(group, true)[0];
      if (hit && hit.distance < nearest) {
        nearest = hit.distance;
        id = key;
      }
    }
    if (id !== active.selected) select(id);
  });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  orbit.addEventListener('change', draw);
  dark.addEventListener('change', theme);
  document.addEventListener('visibilitychange', draw);
  canvas.addEventListener('webglcontextlost', failed);
  theme();
  reset();
  return {
    // Site authors can compose ordinary Three.js objects with the same live scene.
    scene, camera, orbit, renderer, light, draw,
    modelGroup(id) { return models.get(id)?.group; },
    sync, reset, preview,
    panel(height) { panelHeight = height; resize(); },
    grid(value) { showGrid = value; floorGrid(); draw(); },
    shadows(value) {
      showShadows = value;
      for (const { shadow } of models.values()) if (shadow) shadow.visible = value;
      draw();
    },
    showRoom(value) {
      showScan = value;
      floorGrid();
      if (scan) scan.visible = spark.visible = value;
      theme();
    },
    placeMode(value) {
      placing = value;
      floorGrid();
      highlight(active?.models.find(m => m.id === active.selected));
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      dark.removeEventListener('change', theme);
      document.removeEventListener('visibilitychange', draw);
      orbit.dispose();
      cancelAnimationFrame(frame);
      scanRequest?.abort();
      for (const entry of models.values()) { entry.request.abort(); release(entry.group); }
      scan?.dispose();
      spark?.dispose();
      release(grid);
      release(ring);
      renderer.dispose();
    },
  };
}
