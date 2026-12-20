// Says what draws WebGL in the test browser on this machine, and how fast:
// the renderer, the GPU process's flags, and the time for 120 frames of a
// full-screen shader. A diagnostic for CI (handoff section 26), not a test.
import {chromium} from "@playwright/test";
import os from "node:os";

const browser = await chromium.launch();
const page = await browser.newPage({viewport: {width: 1280, height: 900}});
await page.setContent("<canvas width=1280 height=900></canvas>");
const gl = await page.evaluate(async () => {
  const c = document.querySelector("canvas"), g = c.getContext("webgl2") || c.getContext("webgl");
  if (!g) return {webgl: false};
  const ext = g.getExtension("WEBGL_debug_renderer_info");
  const sh = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); return x; };
  const p = g.createProgram();
  g.attachShader(p, sh(g.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}"));
  g.attachShader(p, sh(g.FRAGMENT_SHADER, "precision highp float;uniform float t;void main(){float v=0.;for(int i=0;i<64;i++)v+=sin(gl_FragCoord.x*.01+float(i)+t);gl_FragColor=vec4(v,0,0,1);}"));
  g.linkProgram(p); g.useProgram(p);
  const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const u = g.getUniformLocation(p, "t"), px = new Uint8Array(4), t0 = performance.now();
  for (let i = 0; i < 120; i++) { g.uniform1f(u, i); g.drawArrays(g.TRIANGLES, 0, 3); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); }
  return {webgl: true, version: g.getParameter(g.VERSION), vendor: ext && g.getParameter(ext.UNMASKED_VENDOR_WEBGL),
    renderer: ext && g.getParameter(ext.UNMASKED_RENDERER_WEBGL), ms_per_frame: +((performance.now() - t0) / 120).toFixed(1)};
});
console.log(JSON.stringify({browser: browser.version(), cpus: os.cpus().length, cpu: os.cpus()[0]?.model, mem_gb: Math.round(os.totalmem() / 2 ** 30), ...gl}));
await browser.close();
// GL_PROBE_EXPECT (CI): the renderer must be this one. A browser without
// WebGL would send the 3D tests down the view's no-WebGL path and could pass
// them without drawing anything, so it stops the job here.
const want = process.env.GL_PROBE_EXPECT;
if (want && !(gl.webgl && new RegExp(want, "i").test(gl.renderer ?? ""))) {
  console.error(`gl-probe: expected a WebGL renderer matching /${want}/i, found ${gl.webgl ? gl.renderer : "no WebGL"}`);
  process.exit(1);
}
