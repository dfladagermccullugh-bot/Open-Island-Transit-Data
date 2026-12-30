// The Service Atlas's 3D scene: the relief of Whidbey and Camano Islands,
// the roads, the route lines, the buses, and the delay columns of a trip
// story, drawn with three.js.
//
// This is the scene of the Service Atlas reference design (world.js), with
// its sample data taken out. It draws what it is handed: the terrain files of
// site/vendor/atlas-geo-1/, and routes, stops and buses in scene coordinates
// (site/atlas/project.js). It knows nothing of days, trips or the address.
//
// Heights are exaggerated about five times, buses and road widths scale with
// the camera, and trees and buildings are illustrative (they mark no real
// tree or address). The About text of the Atlas says so.

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (a, lo, hi) => Math.max(lo, Math.min(a, hi));
const bearing = (a, b) => Math.atan2(a[1] - b[1], b[0] - a[0]);

// Whether this browser can draw the scene at all.
export function canDraw() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    return gl != null;
  } catch (e) {
    return false;
  }
}

// The bus: one merged geometry with a color for each vertex, so every bus is
// one draw call. Lengths are meters of a 12-meter transit bus.
function busGeometry(T) {
  const pieces = [];
  function add(g, x, y, z, c, angle = 0) {
    if (g.index) g = g.toNonIndexed();
    g.deleteAttribute("uv");
    g.rotateZ(angle);
    g.translate(x, y, z);
    const color = new T.Color(c), colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    g.setAttribute("color", new T.BufferAttribute(colors, 3));
    pieces.push(g);
  }
  const box = (x, y, z, w, h, d, c, r = 0) => add(r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), x, y, z, c);
  const body = 0xff5422, ivory = 0xfff7df, glass = 0x142e3d, rubber = 0x15212b;
  box(0, 1.78, 0, 11.85, 2.72, 2.66, ivory, .29);
  box(0, 1.05, 0, 11.95, 1.38, 2.73, body, .17);
  box(0, 2.14, 0, 11.97, 1.39, 2.755, glass, .15);
  box(0, 2.97, 0, 11.94, .44, 2.77, body, .18);
  box(-1, 3.24, 0, 4.8, .28, 1.94, ivory, .12);
  box(3.25, 3.21, 0, 1.44, .19, 1.44, 0xe6deca, .08);
  for (const x of [-2, -.2]) {
    add(new T.CylinderGeometry(.61, .61, .045, 16), x, 3.39, 0, 0x50616a);
    for (let j = -2; j < 3; j++) box(x + j * .2, 3.42, 0, .08, .03, .87, 0x9baba9);
  }
  for (const s of [-1, 1]) {
    box(0, 1.38, 1.373 * s, 11.65, .14, .04, ivory);
    for (let j = 0; j < 8; j++) {
      const x = -5.1 + j * 1.38;
      box(x, 2.15, 1.386 * s, 1.23, .97, .022, j % 3 === 0 ? 0x385361 : 0x254557);
      box(x, 2.53, 1.404 * s, 1.21, .07, .02, 0x789097);
    }
    for (const x of [-3.64, 3.42]) {
      for (const [rad, z, c] of [[.685, 1.37, rubber], [.394, 1.49, 0xb5bdba], [.208, 1.54, 0x38424a]]) {
        const g = new T.CylinderGeometry(rad, rad, .18, 20);
        g.rotateX(Math.PI / 2);
        add(g, x, .67, s * z, c);
      }
    }
    for (const x of (s === 1 ? [4.93, -.7] : [])) {
      box(x, 1.58, 1.42, 1.43, 2.31, .09, rubber);
      for (const j of [-1, 1]) box(x + .33 * j, 1.69, 1.48, .54, 1.91, .04, 0x375668);
    }
    box(5.81, 2.51, s * 1.53, .14, .45, .32, glass);
    box(5.99, .94, s * .87, .07, .19, .53, 0xfffbc7);
    box(-5.99, 1.08, s * 1.05, .07, .46, .22, 0xb5230b);
  }
  box(6.01, .5, 0, .1, .23, 2.42, rubber);
  box(6.005, 2.6, 0, .045, .32, 2.2, 0x111c25);
  for (let i = -4; i <= 4; i++) box(6.04, 2.6, i * .185, .03, .105, .125, 0xffbf50);
  const merged = T.mergeGeometries(pieces);
  for (const g of pieces) g.dispose();
  return merged;
}

// The two looks of the scene. The terrain image is the same in both; the
// dark look shades it, and the sky and haze follow.
const LOOKS = {
  light: {sky: "#c2d7d7", fog: [.79, .86, .86], shade: [1, 1, 1], sun: 2.05, hemi: 1.9},
  dark: {sky: "#0f2227", fog: [.07, .15, .17], shade: [.5, .58, .62], sun: 1.25, hemi: 1.05},
};

// createScene(T, canvas, geo, {dark, onLost, signal}) -> the scene's handles.
//   T      the three.js names of site/vendor/three-<v>/three.js
//   geo    {scene, texture, heights}: scene.json and the addresses of the
//          two terrain images
//   onLost called when the browser takes the drawing context away
//   signal aborted when the opening is given up: the graphics context is
//          given back at once, and no scene is built when the pictures arrive
export async function createScene(T, canvas, geo, {dark = false, onLost = () => {}, signal = null} = {}) {
  const D = geo.scene;
  const renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: false, powerPreference: "high-performance"});
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(35, 1, .12, 2800);
  scene.background = new T.Color(LOOKS.light.sky);
  scene.fog = new T.FogExp2("#d2dfde", .0035);
  const loader = new T.TextureLoader();
  let freed = false;
  const free = () => { if (freed) return; freed = true; renderer.dispose(); renderer.forceContextLoss(); };
  signal?.addEventListener("abort", free, {once: true});
  // Both pictures, or neither: when one cannot be loaded, or the opening was
  // given up meanwhile, the other and the graphics context are given back
  // before that is reported.
  const got = await Promise.allSettled([loader.loadAsync(geo.texture), loader.loadAsync(geo.heights)]);
  signal?.removeEventListener("abort", free);
  if (signal?.aborted || got.some(r => r.status === "rejected")) {
    for (const r of got) r.value?.dispose();
    free();
    throw new Error(signal?.aborted ? "the opening was given up" : "the terrain pictures could not be loaded");
  }
  const [tex, dem] = got.map(r => r.value);
  tex.anisotropy = 4;
  tex.colorSpace = T.NoColorSpace;
  // The height field, read once into memory: elev(x, z) is asked for every
  // vertex, every road point and every bus.
  const cn = document.createElement("canvas"), ctx = cn.getContext("2d", {willReadFrequently: true});
  const W = cn.width = dem.image.width, H = cn.height = dem.image.height;
  ctx.drawImage(dem.image, 0, 0);
  const pix = ctx.getImageData(0, 0, W, H).data;
  const {x0, y0, scale} = D;
  const steps = D.height_steps_per_unit ?? 14;
  function elev(x, z) {
    const u = clamp((x - x0) * scale - .5, 0, W - 2), v = clamp((z - y0) * scale - .5, 0, H - 2);
    const i = Math.floor(u), j = Math.floor(v), o = (j * W + i) * 4, k = o + W * 4;
    return mix(mix(pix[o], pix[o + 4], u - i), mix(pix[k], pix[k + 4], u - i), v - j) / steps;
  }
  dem.dispose();
  cn.width = cn.height = 0;

  const spec = {
    mapTex: {value: tex}, dims: {value: new T.Vector4(x0, y0, scale / W, scale / H)}, time: {value: 0},
    fogDensity: {value: .0027}, relief: {value: 1}, fogCol: {value: new T.Color().setRGB(...LOOKS.light.fog)},
    shade: {value: new T.Vector3(1, 1, 1)},
  };
  const mat = new T.ShaderMaterial({uniforms: spec, vertexShader: `
    varying vec3 wp;uniform float relief;
    void main(){wp=position;wp.y*=relief;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
  fragmentShader: `
    varying vec3 wp;uniform vec4 dims;uniform float time,fogDensity;uniform vec3 fogCol,shade;uniform sampler2D mapTex;
    float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711,.00584))));}
    void main(){
    vec2 uv=(wp.xz-dims.xy)*dims.zw;
    vec3 c=texture2D(mapTex,vec2(uv.x,1.-uv.y)).rgb;
    vec3 v=cameraPosition-wp;
    float depth=length(v);float grain=hash(gl_FragCoord.xy)-.5;
    if(c.b>c.r+.035){
    vec2 p=wp.xz;float tm=time*.37;
    p.y+=sin(p.x*.62+p.y*.46+tm)*.32+sin(p.y*1.53+p.x*.19-tm)*.18;float a=sin(p.y*5.+p.x*.67+sin(p.x*1.9+tm)+tm)+sin(p.y*9.2-p.x*.94+tm*2.1)+sin(p.y*14.+p.x*2.4-tm);
    float ripple=smoothstep(1.65,2.98,a);
    float glint=pow(max(0.,dot(normalize(v),normalize(vec3(.2,.38,1.)))),12.);
    c+=vec3(.82,.95,1.)*(.011*a+.067*ripple+glint*(.06+.24*ripple))*exp(-depth*.003);
    c+=.015*sin(p.x*.25+p.y*.14+tm);
    }else{
    vec3 n=normalize(cross(dFdx(wp),dFdy(wp)));
    c*=clamp(.93+.21*dot(n,normalize(vec3(-.72,.55,-.52))),.78,1.09);
    float contour=abs(fract(wp.y*1.7)-.5);
    c-=.065*(1.-smoothstep(.01,.06+fwidth(wp.y),contour))*smoothstep(.22,.55,wp.y)*exp(-depth*.006);
    }
    c*=shade;
    float fog=1.-exp(-pow(depth*fogDensity,2.));
    float edge=smoothstep(.0,.065,min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y)));
    c=mix(c,fogCol,fog);c=mix(fogCol,c,edge);gl_FragColor=vec4(c+grain*.022,1.);
    }`});

  // The ground: a fine grid that moves with the camera, inside two coarser
  // rings, each lifted to the height field when the camera has moved.
  const patches = [];
  for (const [size, n, hole] of [[156, 300, 0], [624, 320, 69], [3120, 452, 286]]) {
    const g = new T.PlaneGeometry(size, size, n, n);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position, orig = p.array.slice();
    if (hole) {
      const idx = [];
      for (let i = 0; i < g.index.count; i += 3) {
        const j = g.index.array[i];
        if (Math.abs(p.getX(j)) > hole || Math.abs(p.getZ(j)) > hole) idx.push(g.index.array[i], g.index.array[i + 1], g.index.array[i + 2]);
      }
      g.setIndex(idx);
    }
    const mesh = new T.Mesh(g, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    patches.push({p, orig});
  }
  let prior = [-9999, 0], detail = true;
  const scenery = new T.Group();
  scene.add(scenery);
  const treeGeo = new T.ConeGeometry(.17, .76, 6), blockGeo = new T.BoxGeometry(1, 1, 1);
  function instance(g, count) {
    const o = new T.InstancedMesh(g, new T.MeshStandardMaterial({roughness: 1}), count);
    o.frustumCulled = false;
    scenery.add(o);
    return o;
  }
  const trees = instance(treeGeo, 12000), buildings = instance(blockGeo, 10500);
  const obj = new T.Object3D(), col = new T.Color();
  function populate(x, z) {
    for (const [data, mesh, isTree] of [[D.trees, trees, true], [D.blocks, buildings, false]]) {
      let i = 0;
      for (const [u, v, a] of data) {
        if (Math.abs(u - x) > 90 || Math.abs(v - z) > 90 || i >= mesh.instanceMatrix.count) continue;
        const t = Math.abs(Math.sin(u * 37 + v * 9)), h = elev(u, v);
        if (isTree) {
          const k = .46 + t * .86;
          obj.scale.set(k, k, k);
          obj.position.set(u, h + .25 * k, v);
          obj.rotation.y = t * 6;
          col.set(t < .42 ? 0x7e9173 : 0x9aa789);
        } else {
          const k = .13 + t * .36;
          obj.scale.set(.25 + .42 * t, k, .25 + t * .2);
          obj.rotation.y = -a;
          obj.position.set(u, h + .28 * k, v);
          col.set(t < .3 ? 0xcac2ac : 0xf8f3e2);
        }
        obj.updateMatrix();
        mesh.setMatrixAt(i, obj.matrix);
        mesh.setColorAt(i, col);
        i++;
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  function terrain(x, z) {
    if (Math.hypot(prior[0] - x, prior[1] - z) < 19) return;
    x = Math.round(x / 26) * 26;
    z = Math.round(z / 26) * 26;
    prior = [x, z];
    for (const {orig, p} of patches) {
      for (let i = 0; i < orig.length; i += 3) {
        const u = x + orig[i], v = z + orig[i + 2];
        p.array[i] = u;
        p.array[i + 1] = elev(u, v);
        p.array[i + 2] = v;
      }
      p.needsUpdate = true;
    }
    populate(x, z);
  }
  const hemi = new T.HemisphereLight(0xfffcf3, 0xadbec8, 1.9);
  scene.add(hemi);
  const sun = new T.DirectionalLight(0xffedd4, 2.05);
  sun.position.set(-200, 350, -200);
  scene.add(sun);

  // A flat band along one or more lines, laid on the ground.
  function ribbon(paths, width, color, lift, opacity = 1, depth = true) {
    const pos = [], idx = [];
    for (const points of paths) {
      if (!points || points.length < 2) continue;
      const pts = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const [x, z] = points[i - 1], [a, b] = points[i], n = Math.max(1, Math.ceil(Math.hypot(x - a, z - b) / .45));
        for (let j = 1; j <= n; j++) pts.push([mix(x, a, j / n), mix(z, b, j / n)]);
      }
      for (let i = 0; i < pts.length; i++) {
        const [x, z] = pts[i], ang = bearing(pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]), j = pos.length / 3;
        for (const d of [-width / 2, width / 2]) {
          const u = x + d * Math.sin(ang), v = z + d * Math.cos(ang);
          pos.push(u, elev(u, v) + lift, v);
        }
        if (i) idx.push(j - 2, j - 1, j, j, j - 1, j + 1);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = new T.Mesh(g, new T.MeshBasicMaterial({color, side: T.DoubleSide, transparent: true, opacity, depthTest: depth, depthWrite: false}));
    scene.add(m);
    return m;
  }
  const drop = m => { if (!m) return; scene.remove(m); m.geometry.dispose(); m.material.dispose(); };

  const lanes = ribbon(D.roads, .094, 0xfffdf1, .067, .92);
  lanes.renderOrder = 1;

  // Every route, thin and slate: the network behind the route that is picked.
  let other = null;
  function setNetwork(paths) {
    drop(other);
    other = paths?.length ? ribbon(paths, 1.7, 0x2b7779, .22, .83, false) : null;
    if (other) other.renderOrder = 2;
  }
  // The story's route, at three widths for three camera distances, each a
  // cream casing under the orange line.
  let lines = [];
  function setFeatured(path) {
    for (const pair of lines) pair.forEach(drop);
    lines = path ? [.46, 1.25, 3.55].map(w => {
      const a = ribbon([path], w * 1.72, 0xfffcf0, .17, .98, false), b = ribbon([path], w, 0xf74d1c, .22, 1, false);
      a.renderOrder = 3;
      b.renderOrder = 4;
      return [a, b];
    }) : [];
  }
  // One route picked out in the fleet view (the bus being followed).
  let pick = null;
  function setPick(paths) {
    drop(pick);
    pick = null;
    if (!paths?.length) return;
    const zs = paths.flat().map(p => p[1]);
    pick = ribbon(paths, clamp((Math.max(...zs) - Math.min(...zs)) * .008, .43, 2.4), 0xe64a1d, .22, 1, false);
    pick.renderOrder = 4;
  }

  const model = busGeometry(T), buses = new Map();
  const sprite = document.createElement("canvas");
  sprite.width = 128;
  sprite.height = 64;
  const c = sprite.getContext("2d");
  c.filter = "blur(6px)";
  c.fillStyle = "rgba(26,29,25,.72)";
  c.fillRect(15, 13, 99, 38);
  const shadowMap = new T.CanvasTexture(sprite);
  const shadowGeo = new T.PlaneGeometry(15, 5.8);
  const shadowMat = new T.MeshBasicMaterial({map: shadowMap, transparent: true, depthWrite: false});
  function busFor(id) {
    let group = buses.get(id);
    if (group) return group;
    group = new T.Group();
    const mesh = new T.Mesh(model, new T.MeshStandardMaterial({vertexColors: true, roughness: .52, transparent: true}));
    mesh.renderOrder = 10;
    const sh = new T.Mesh(shadowGeo, shadowMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(.45, .03, .33);
    sh.renderOrder = 6;
    group.add(mesh, sh);
    group.visible = false;
    scene.add(group);
    buses.set(id, group);
    return group;
  }

  // The story's timetable stops (disks) and its delay columns.
  let stops = [], pillars = [];
  const disk = new T.CylinderGeometry(.73, .73, .14, 24), cap = new T.CylinderGeometry(.43, .43, .18, 24);
  const diskMat = new T.MeshBasicMaterial({color: 0x12353b, transparent: true}), capMat = new T.MeshBasicMaterial({color: 0xfffcee, transparent: true});
  function setStops(points) {
    for (const s of stops) scene.remove(s);
    stops = (points ?? []).map(([x, z]) => {
      const mesh = new T.Mesh(disk, diskMat);
      mesh.position.set(x, elev(x, z) + .29, z);
      mesh.renderOrder = 7;
      const top = new T.Mesh(cap, capMat);
      top.renderOrder = 8;
      mesh.add(top);
      scene.add(mesh);
      return mesh;
    });
  }
  // One column for each stop: 9 scene units a minute of delay, teal up to
  // the limit (5 minutes), orange above it, with a cream ring at the limit.
  const UNIT_PER_MIN = 9;
  function setPillars(items, limitMin = 5) {
    for (const g of pillars) {
      scene.remove(g);
      g.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
    }
    pillars = (items ?? []).map(({x, z, minutes}) => {
      const height = Math.max(0, minutes) * UNIT_PER_MIN, limit = limitMin * UNIT_PER_MIN;
      const g = new T.Group();
      g.position.set(x, elev(x, z) + .3, z);
      const segment = (bottom, h, color, r) => {
        const mesh = new T.Mesh(new T.CylinderGeometry(r, r, Math.max(h, .01), 28), new T.MeshStandardMaterial({color, roughness: .69, transparent: true, opacity: .95}));
        mesh.position.y = bottom + h / 2;
        mesh.renderOrder = 6;
        g.add(mesh);
      };
      segment(0, Math.min(limit, height), 0x00786e, 2.55);
      if (height > limit) {
        segment(limit, height - limit, 0xff4b1c, 2.55);
        segment(limit - .6, 1.5, 0xfff9e9, 2.7);
      }
      segment(height, 1.5, 0xfff5d9, 2.6);
      g.visible = false;
      scene.add(g);
      return g;
    });
  }

  function resize() {
    const {clientWidth: w, clientHeight: h} = canvas;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(1.7, window.devicePixelRatio));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const watcher = new ResizeObserver(resize);
  watcher.observe(canvas);

  // Where a scene point falls on the canvas: [x, y, in front of the camera].
  const probe = new T.Vector3();
  function screen(x, z, h = 0) {
    const p = probe.set(x, elev(x, z) + h, z).project(camera);
    return [(p.x + 1) * canvas.clientWidth / 2, (1 - p.y) * canvas.clientHeight / 2, p.z < 1 && p.z > -1];
  }

  function setLook(isDark) {
    const look = isDark ? LOOKS.dark : LOOKS.light;
    scene.background.set(look.sky);
    scene.fog.color.setRGB(...look.fog);
    spec.fogCol.value.setRGB(...look.fog);
    spec.shade.value.set(...look.shade);
    sun.intensity = look.sun;
    hemi.intensity = look.hemi;
  }
  setLook(dark);

  // Draw one frame. `state` is the camera and what to show; `all` the buses:
  // [{id, p: [x, z], ang, faint}]. Each bus gets `screen` and `top`, the
  // places on the canvas where its tag may go.
  function render(state, all, ms) {
    const {x, z, az, el, dist, offsetX = 0, offsetY = 0, network, bus} = state;
    terrain(x, z);
    const y = state.towers ? 27 : elev(x, z), span = height = dist * Math.tan(35 * Math.PI / 360) * 2;
    camera.position.set(x + dist * Math.sin(az) * Math.cos(el), y + dist * Math.sin(el), z + dist * Math.cos(az) * Math.cos(el));
    camera.lookAt(x, y, z);
    camera.setViewOffset(canvas.clientWidth, canvas.clientHeight, -offsetX, -offsetY, canvas.clientWidth, canvas.clientHeight);
    camera.updateMatrixWorld();
    spec.time.value = ms * .001;
    scene.fog.density = spec.fogDensity.value = 1 / (dist * 3.9 + 47);
    scenery.visible = detail && dist < 265;
    lanes.visible = detail && dist < 370;
    if (other) other.visible = !!network;
    pillars.forEach(g => (g.visible = !!state.towers));
    lines.forEach((pair, i) => pair.forEach(l => (l.visible = !pick && i === (dist > 360 ? 2 : dist > 125 ? 1 : 0))));
    // A stop record's one stop (F2, `state.mark`) shows over its picked route; a story's stops do not.
    stops.forEach(s => { s.scale.setScalar(clamp(dist / 79, .32, 5)); s.visible = !network && (!pick || !!state.mark); });
    for (const g of buses.values()) g.visible = false;
    const unit = span / canvas.clientHeight;
    for (const b of all) {
      const focus = b.id === bus, [u, v] = b.p;
      b.screen = b.top = null;
      if (state.towers && !focus) continue;
      if (!focus && !network && Math.hypot(u - x, v - z) > dist * 1.35) continue;
      const g = busFor(b.id);
      let k = clamp(unit * (focus ? (state.towers ? 3.5 : 8.9) : 3.45), focus ? .415 : .12, state.towers ? 1.69 : 4.4);
      if (state.ride && focus) k = .43;
      // A bus that is context for the story's bus is smaller and faint.
      if (b.faint) k *= .72;
      g.children[0].material.opacity = b.faint ? .42 : 1;
      const dx = 4.3 * k * Math.cos(b.ang), dz = -4.3 * k * Math.sin(b.ang);
      let h1 = elev(u + dx, v + dz), h2 = elev(u - dx, v - dz);
      // Align a model with the local slope without pitching the vehicle at a cliff.
      if (dist > 195) h1 = h2 = elev(u, v);
      g.position.set(u, Math.max(elev(u, v), (h1 + h2) / 2) + Math.min(.42, k * .25), v);
      g.rotation.order = "YXZ";
      g.rotation.y = b.ang;
      g.rotation.z = clamp(Math.atan2(h1 - h2, 8.6 * k), -.31, .31);
      g.scale.setScalar(k);
      g.visible = true;
      b.screen = screen(u, v, 2.4 * k);
      b.top = screen(u, v, 4.2 * k);
    }
    renderer.render(scene, camera);
  }

  // The browser can take the drawing context away (a GPU reset, too many
  // contexts). The Atlas then goes back to the 2D page.
  let disposed = false;
  const lost = e => { e.preventDefault(); if (!disposed) onLost(); };
  canvas.addEventListener("webglcontextlost", lost);

  // Free everything the scene holds: geometries, materials, textures, the
  // drawing context and the listeners.
  function dispose() {
    if (disposed) return;
    disposed = true;
    watcher.disconnect();
    canvas.removeEventListener("webglcontextlost", lost);
    scene.traverse(o => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material ?? [])) m.dispose();
    });
    for (const g of [model, treeGeo, blockGeo, disk, cap, shadowGeo]) g.dispose();
    for (const m of [mat, diskMat, capMat, shadowMat]) m.dispose();
    tex.dispose();
    shadowMap.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  // The distance at which a scene unit is k pixels high in the middle of the picture (of a view from above).
  const distOf = k => canvas.clientHeight / k / (Math.tan(35 * Math.PI / 360) * 2);
  // How far the picture is shifted, in pixels right and down. At a desk the
  // panel covers the left of it. On a phone the controls take the top of the
  // map and the panel the bottom: the bus is kept in the middle of what is
  // left between them.
  function shift(phone, panel, modes, ride) {
    if (!phone) return [panel.offsetWidth * .49, ride ? canvas.clientHeight * .105 : 0];
    const above = modes.offsetTop + modes.offsetHeight, below = Math.min(panel.offsetHeight + 10, 180);
    return [0, Math.max(-85, Math.min(60, (above - below) / 2))];
  }

  // Leave for the flat map: the camera rises until it looks straight down at
  // about the flat map's scale, over the same place. The flat map can then
  // take over with nothing out of its place (takeOff in atlas.js). Only
  // `goal`, where the camera is asked to be, is set here: the view's own
  // easing brings the camera after it. A hand on the map ends the rise at once, and
  // the flat map comes. When the change is given up (`signal`), the camera is
  // asked back to where it was to be.
  let height = 1;
  function leave(camera, goal, signal) {
    const back = {...goal}, up = {az: 0, el: 1.5, dist: Math.max(goal.dist, distOf(2.1))};
    // The short way round to north.
    camera().az = back.az = Math.atan2(Math.sin(goal.az), Math.cos(goal.az));
    return new Promise(done => {
      const own = new AbortController();
      let last = null, u = 0, raf = 0, over = 0;
      const end = () => {
        own.abort();
        cancelAnimationFrame(raf);
        clearTimeout(late);
        if (signal.aborted) Object.assign(goal, {az: back.az, el: back.el, dist: back.dist});
        done(true);
      };
      // A window that draws nothing (another tab in front) does not hold the
      // change up. A slow device, which still draws, has the time it needs:
      // the wait for the camera is counted as the view's easing counts (at most
      // .09 s a frame, atlas.js), and ends after 2 s of that: about 25 frames
      // of a slow device, 120 of a quick one.
      let late = setTimeout(end, 5000);
      for (const act of ["wheel", "pointerdown", "keydown"]) canvas.addEventListener(act, end, {signal: own.signal, passive: true});
      signal.addEventListener("abort", end, {signal: own.signal});
      const step = ms => {
        clearTimeout(late);
        late = setTimeout(end, 5000);
        const gone = last == null ? 0 : (ms - last) / 1000;
        if (u === 1) over += Math.min(.09, gone);
        u = Math.min(1, u + Math.min(.25, gone) / .9);
        last = ms;
        const e = u * u * (3 - 2 * u);
        goal.dist = back.dist * (up.dist / back.dist) ** e;
        for (const k of ["az", "el"]) goal[k] = back[k] + (up[k] - back[k]) * e;
        const cam = camera();
        if (u === 1 && (over > 2 || Math.abs(cam.el - up.el) < .02 && Math.abs(cam.dist / up.dist - 1) < .02)) end(); else raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    });
  }

  // The camera that shows every delay column of a story.
  const columns = phone => (phone ? {x: 409, z: 464, az: .57, el: .88, dist: 920}
    : {x: 409, z: 464, az: 2.13, el: .43, dist: Math.max(325, 1250 / (canvas.clientWidth / Math.max(1, canvas.clientHeight)))});

  return {
    leave, columns, k: () => canvas.clientHeight / height,
    render, screen, distOf, shift, elev, resize, setNetwork, setFeatured, setPick, setStops, setPillars, setLook, dispose,
    details(v) { detail = v; },
    unitPerMinute: UNIT_PER_MIN,
    // For tests and measurements: what the drawing context holds.
    info: () => ({...renderer.info.memory, calls: renderer.info.render.calls, buses: buses.size}),
    loseContext: () => renderer.getContext().getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
