/* Liquid glass for the hero email bar.
   CSS can blur what is behind an element, but only Chrome can bend it. So the bar
   gets a canvas: we redraw the photos behind it, then a small shader
   refracts it through a rounded slab of glass and lights the rim. It paints when
   the bar is near the screen, and again only if the layout changes. If anything here
   fails, the bar keeps the plain blur from site.css. */
(function () {
  "use strict";

  var PAD = 24;
  var GAP = 14; // the widest space .hero-strip leaves between photos

  // What is behind the email bar: the page color, then the photos, widened to meet each other.
  // The white gaps between them would smear into bright streaks inside the glass.
  function paintHero(ctx, scene) {
    var hero = document.querySelector(".hero").getBoundingClientRect();
    var top = hero.top - scene.top;
    var page = ctx.createLinearGradient(0, top, 0, top + hero.height * 0.78);
    page.addColorStop(0, "#FBF7EE");
    page.addColorStop(1, "#FFFFFF");
    ctx.fillStyle = page;
    ctx.fillRect(-200, -200, scene.width + 400, scene.height + 400);

    document.querySelectorAll(".hero-strip .tile").forEach(function (tile) {
      var img = tile.querySelector("img");
      var r = tile.getBoundingClientRect();
      if (!r.width || !img.complete || !img.naturalWidth) return;
      var x = r.left - scene.left, y = r.top - scene.top;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - GAP / 2, y, r.width + GAP, r.height);
      ctx.clip();
      var k = Math.max((r.width + GAP) / img.naturalWidth, r.height / img.naturalHeight);
      var w = img.naturalWidth * k, h = img.naturalHeight * k;
      ctx.drawImage(img, x + (r.width - w) / 2, y + (r.height - h) / 2, w, h);
      ctx.restore();
    });
  }

  // field: the text box, drawn as a second lens pressed into the bar.
  // bezel: width of the curved edge. depth: glass thickness, so how far it bends.
  // blur and edge: how soft the photos look through the middle and through the curved edge. All in px.
  var panels = [
    { el: ".hero-card", scene: ".hero-strip", paint: paintHero, field: "input", bezel: 16, depth: 13, blur: 2.5, edge: .8 }
  ];

  var VERT = "#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  var FRAG = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D bg;",
    "uniform vec2 size;",
    "uniform vec4 field;",
    "uniform float dpr, pad, radius, bezel, depth, blur, edge;",
    "out vec4 color;",

    "vec3 look(vec2 p, float lod) { return textureLod(bg, (p + pad) / (size + 2. * pad), lod).rgb; }",

    // Color behind the glass at p, softened over r px. Red and blue land split px apart, like a prism.
    "vec3 behind(vec2 p, vec2 split, float r) {",
    "  bool prism = dot(split, split) > .02;",
    "  vec3 sum = vec3(0.); float total = 0.;",
    "  float lod = log2(max(1., r * dpr * .36));",
    "  for (int i = 0; i < 40; i++) {",
    "    float f = (float(i) + .5) / 40., a = float(i) * 2.39996323;",
    "    float w = exp(-2.2 * f);",
    "    vec2 q = p + sqrt(f) * r * vec2(cos(a), sin(a));",
    "    vec3 s = look(q, lod);",
    "    if (prism) { s.r = look(q - split, lod).r; s.b = look(q + split, lod).b; }",
    "    sum += w * s;",
    "    total += w;",
    "  }",
    "  return sum / total;",
    "}",

    "void main() {",
    "  vec2 p = vec2(gl_FragCoord.x, size.y * dpr - gl_FragCoord.y) / dpr;",
    "  vec2 c = p - size * .5, q = abs(c) - size * .5 + radius;",
    "  float d = radius - length(max(q, 0.)) - min(max(q.x, q.y), 0.);",   // distance in from the edge
    "  vec2 side = (c.x < 0. ? vec2(-1., 1.) : vec2(1., 1.)) * (c.y < 0. ? vec2(1., -1.) : vec2(1.));",
    // Depth and direction for the curve itself. Near a corner the two edges melt together, so it has no crease.
    "  vec2 e = max(size * .5 - abs(c), 0.);",
    "  float mixed = max(bezel - abs(e.x - e.y), 0.) / bezel;",
    "  float curve = min(e.x, e.y) - mixed * mixed * bezel * .25;",
    "  float toX = e.x < e.y ? 1. - mixed * .5 : mixed * .5;",
    "  vec2 n = side * normalize(vec2(toX, 1. - toX));",

    // A flat slab whose edge rolls off like a lens. Snell's law gives the bend.
    "  float t = clamp(curve / bezel, .004, 1.), u = 1. - t;",
    "  float h = pow(1. - u * u * u, 1. / 3.);",
    "  float slope = u * u / (h * h);",
    "  vec3 ray = refract(vec3(0., 0., -1.), normalize(vec3(n * slope, 1.)), 1. / 1.5);",
    "  vec2 bend = ray.xy / -ray.z * (depth + h * bezel * .5);",

    // The email box is a second, shallow lens pressed into the first.
    "  vec2 half_ = (field.zw - field.xy) * .5, fc = p - field.xy - half_, fq = abs(fc) - half_ + 9.;",
    "  float fd = 9. - length(max(fq, 0.)) - min(max(fq.x, fq.y), 0.);",
    "  vec2 fn = sign(fc) * (fq.x > 0. && fq.y > 0. ? normalize(fq) : (fq.x > fq.y ? vec2(1., 0.) : vec2(0., 1.)));",
    "  float dip = fd > 0. ? pow(1. - clamp(fd / 9., 0., 1.), 2.) : 0.;",
    "  bend += fn * dip * 9.;",

    // Clear all the way through: the photos keep their own color. Only the extremes are pulled in, so white
    // words read over a pale shirt and dark hair shows as warm brown and not a black hole.
    "  vec3 col = behind(p + bend, bend * .03, mix(edge, blur, smoothstep(0., 1., t)));",
    "  float grey = dot(col, vec3(.2126, .7152, .0722));",
    "  col = clamp(mix(vec3(grey), col, 1.15), 0., 1.);",
    "  float calm = grey < .4 ? grey : .4 + (grey - .4) * .95;",
    "  col = col * (calm / max(grey, .01)) + vec3(.15, .095, .06) * .8 * pow(1. - grey, 3.);",

    // Light from the top left: a bright rim, a soft glow just inside it, and a glint on the two lit corners.
    "  vec2 sun = normalize(vec2(-.6, -.8));",
    "  float lit = dot(n, sun), facing = lit * lit;",
    "  col += exp(-d / 5.) * (.08 + .26 * facing);",
    "  float corner = min(length(p - vec2(radius * .4)), length(p - size + vec2(radius * .4)));",
    "  col += exp(-corner / 15.) * .22;",
    "  float rim = smoothstep(1.5, .3, d);",
    "  col = mix(col, vec3(1.), rim * (.6 + .4 * facing));",
    // The box is pressed in, so its shade and light fall the other way round.
    "  float flit = dot(fn, sun);",
    "  float line = smoothstep(1.1, .1, abs(fd - .5));",
    "  col *= 1. - (fd > 0. ? exp(-fd / 4.) * max(flit, 0.) * .25 + .05 : 0.);",
    "  col = mix(col, vec3(1.), line * (.4 + .4 * max(-flit, 0.)));",

    "  float a = clamp(d * dpr + .5, 0., 1.);",
    "  color = vec4(clamp(col, 0., 1.) * a, a);",
    "}"
  ].join("\n");

  var gl, lens, uniforms;

  function setup() {
    lens = document.createElement("canvas");
    gl = lens.getContext("webgl2", { premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
    if (!gl) return false;
    var program = gl.createProgram();
    [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(function (s) {
      var shader = gl.createShader(s[0]);
      gl.shaderSource(shader, s[1]);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    });
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var at = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    uniforms = {};
    ["dpr", "pad", "radius", "bezel", "depth", "blur", "edge", "size", "field"].forEach(function (name) {
      uniforms[name] = gl.getUniformLocation(program, name);
    });
    return true;
  }

  function paint(panel) {
    if ((!gl || gl.isContextLost()) && !setup()) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var box = panel.node.getBoundingClientRect();
    var scene = panel.sceneNode.getBoundingClientRect();
    if (!box.width || !box.height) return;

    var back = document.createElement("canvas");
    back.width = Math.round((box.width + 2 * PAD) * dpr);
    back.height = Math.round((box.height + 2 * PAD) * dpr);
    var ctx = back.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.translate(scene.left - box.left + PAD, scene.top - box.top + PAD);
    panel.paint(ctx, scene);

    var w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
    lens.width = w;
    lens.height = h;
    gl.viewport(0, 0, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, back);
    gl.generateMipmap(gl.TEXTURE_2D);
    var radius = Math.min(parseFloat(getComputedStyle(panel.node).borderTopLeftRadius) || 0, box.height / 2, box.width / 2);
    gl.uniform2f(uniforms.size, box.width, box.height);
    var field = panel.node.querySelector(panel.field).getBoundingClientRect();
    gl.uniform4f(uniforms.field, field.left - box.left, field.top - box.top, field.right - box.left, field.bottom - box.top);
    gl.uniform1f(uniforms.dpr, dpr);
    gl.uniform1f(uniforms.pad, PAD);
    gl.uniform1f(uniforms.radius, radius);
    gl.uniform1f(uniforms.bezel, panel.bezel);
    gl.uniform1f(uniforms.depth, panel.depth);
    gl.uniform1f(uniforms.blur, panel.blur);
    gl.uniform1f(uniforms.edge, panel.edge);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    panel.canvas.width = w;
    panel.canvas.height = h;
    panel.canvas.getContext("2d").drawImage(lens, 0, 0);
    panel.node.classList.add("lens");
  }

  // Paints the panels that are near the screen and out of date, at most once a frame.
  var queued = false;
  function refresh() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      panels.forEach(function (panel) {
        if (!panel.near || !panel.stale) return;
        panel.stale = false;
        try {
          paint(panel);
        } catch (e) {
          panel.node.classList.remove("lens");
        }
      });
    });
  }

  if (!("ResizeObserver" in window) || !("IntersectionObserver" in window) || !CanvasRenderingContext2D.prototype.roundRect) return;
  panels = panels.filter(function (panel) {
    panel.node = document.querySelector(panel.el);
    panel.sceneNode = document.querySelector(panel.scene);
    return panel.node && panel.sceneNode && panel.node.querySelector(panel.field);
  });
  if (!panels.length) return;

  panels.forEach(function (panel) {
    panel.canvas = document.createElement("canvas");
    panel.canvas.className = "lens-canvas";
    panel.canvas.setAttribute("aria-hidden", "true");
    panel.node.prepend(panel.canvas);

    var expire = function () { panel.stale = true; refresh(); };
    var resized = new ResizeObserver(expire);
    resized.observe(panel.node);
    resized.observe(panel.node.querySelector(panel.field)); // its width shifts when the button's font loads
    resized.observe(panel.sceneNode);
    panel.sceneNode.querySelectorAll(".tile img").forEach(function (img) { img.addEventListener("load", expire); });
    new IntersectionObserver(function (entries) {
      panel.near = entries[entries.length - 1].isIntersecting;
      refresh();
    }, { rootMargin: "400px" }).observe(panel.node);
  });
})();
