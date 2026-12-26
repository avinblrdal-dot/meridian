/* Liquid glass for the hero email bar.
   CSS can blur what is behind an element, but only Chrome can bend it. So the bar
   gets a canvas: we redraw the photos behind it, then a small shader refracts them
   through a rounded slab of glass and lights the rim. The photos drift a little with
   the pointer and the scroll, and the glass bends them as they go. It repaints only while
   something is moving. If anything here fails, the bar keeps the plain blur from site.css. */
(function () {
  "use strict";

  var bar = document.querySelector(".hero-card");
  var strip = document.querySelector(".hero-strip");
  if (!bar || !strip || !("ResizeObserver" in window) || !("IntersectionObserver" in window)) return;

  // All in px. BEZEL: width of the curved edge. DEPTH: glass thickness, so how far it bends.
  // BLUR and EDGE: how soft the photos look through the middle and through the curved edge.
  var BEZEL = 16, DEPTH = 13, BLUR = 2.5, EDGE = .8;
  var PAD = 24;
  var GAP = 14;   // the widest space .hero-strip leaves between photos
  var DRIFT = 14; // the furthest a photo moves. site.css makes the photos 16px bigger on each side to cover it.
  var REST = Math.atan2(-.8, -.6); // light from the top left

  var VERT = "#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
  var FRAG = [
    "#version 300 es",
    "precision highp float;",
    "uniform sampler2D bg;",
    "uniform vec2 size, sun;",
    "uniform vec3 touch;",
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
    "  vec2 side = vec2(c.x < 0. ? -1. : 1., c.y < 0. ? -1. : 1.);",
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
    "  vec2 bend = ray.xy / -ray.z * depth * (1. + h * bezel * .5 / 13.);",

    // Clear all the way through: the photos keep their own color. Only the extremes are pulled in, so white
    // words read over a pale shirt and dark hair shows as warm brown and not a black hole.
    "  vec3 col = behind(p + bend, bend * .03, mix(edge, blur, smoothstep(0., 1., t)));",
    "  float grey = dot(col, vec3(.2126, .7152, .0722));",
    "  col = clamp(mix(vec3(grey), col, 1.15), 0., 1.);",
    "  float calm = grey < .4 ? grey : .4 + (grey - .4) * .95;",
    "  col = col * (calm / max(grey, .01)) + vec3(.15, .095, .06) * .8 * pow(1. - grey, 3.);",

    // The light: a bright rim, a soft glow just inside it, and a glint on the two corners that face it.
    "  float lit = dot(n, sun), facing = lit * lit;",
    "  float cornerLit = dot(side * .7071, sun);",
    "  col += exp(-d / 5.) * (.08 + .26 * facing);",
    "  col += exp(-length(abs(c) - size * .5 + radius * .4) / 15.) * .22 * cornerLit * cornerLit;",
    // The rim also brightens where the pointer or a finger is. It stays on the edge, clear of the words.
    "  vec2 away = (p - touch.xy) / 80.;",
    "  float near = exp(-dot(away, away)) * touch.z;",
    "  col += exp(-d / 5.) * near * .3;",
    "  float rim = smoothstep(1.5 + near, .3, d);",
    "  col = mix(col, vec3(1.), rim * min(1., .6 + .4 * facing + .4 * near));",

    "  float a = clamp(d * dpr + .5, 0., 1.);",
    "  color = vec4(clamp(col, 0., 1.) * a, a);",
    "}"
  ].join("\n");

  var canvas = document.createElement("canvas"); // what shows
  var back = document.createElement("canvas");   // the photos, redrawn
  var lens, gl, uniforms;
  canvas.className = "lens-canvas";
  canvas.setAttribute("aria-hidden", "true");
  bar.prepend(canvas);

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
    ["dpr", "pad", "radius", "bezel", "depth", "blur", "edge", "size", "sun", "touch"].forEach(function (name) {
      uniforms[name] = gl.getUniformLocation(program, name);
    });
    return true;
  }

  // The photos on screen, or null while one of them is still loading.
  function photos() {
    var shown = [];
    var ready = Array.prototype.every.call(strip.querySelectorAll(".tile"), function (tile) {
      var img = tile.querySelector("img"), box = tile.getBoundingClientRect();
      if (!box.width) return true;
      shown.push({ img: img, box: box, at: img.getBoundingClientRect() });
      return img.complete && img.naturalWidth;
    });
    return ready ? shown : null;
  }

  function resize(c, w, h) {
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
  }

  // form: 0 is a flat pane, 1 is the finished lens.
  function paint(shown, form) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var box = bar.getBoundingClientRect();
    if (!box.width || !box.height) return;

    // What is behind the bar: white, then the photos, each widened to meet the next.
    // The gaps between them would smear into bright streaks inside the glass.
    resize(back, Math.round((box.width + 2 * PAD) * dpr), Math.round((box.height + 2 * PAD) * dpr));
    var ctx = back.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, (PAD - box.left) * dpr, (PAD - box.top) * dpr);
    ctx.fillStyle = "#fff";
    ctx.fillRect(box.left - PAD, box.top - PAD, box.width + 2 * PAD, box.height + 2 * PAD);
    shown.forEach(function (photo) {
      var img = photo.img, r = photo.box, at = photo.at;
      var x = at.left + at.width / 2, y = at.top + at.height / 2;
      var wide = Math.max(at.width, r.width + GAP + 2 * Math.abs(x - r.left - r.width / 2));
      var k = Math.max(wide / img.naturalWidth, at.height / img.naturalHeight);
      var w = img.naturalWidth * k, h = img.naturalHeight * k;
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.left - GAP / 2, r.top, r.width + GAP, r.height);
      ctx.clip();
      ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
      ctx.restore();
    });

    var W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
    resize(lens, W, H);
    gl.viewport(0, 0, W, H);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, back);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform2f(uniforms.size, box.width, box.height);
    gl.uniform2f(uniforms.sun, Math.cos(now.sun), Math.sin(now.sun));
    gl.uniform3f(uniforms.touch, spot.x - box.left, spot.y - box.top, now.touch);
    gl.uniform1f(uniforms.dpr, dpr);
    gl.uniform1f(uniforms.pad, PAD);
    gl.uniform1f(uniforms.radius, parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 0);
    gl.uniform1f(uniforms.bezel, BEZEL);
    gl.uniform1f(uniforms.depth, DEPTH * form);
    gl.uniform1f(uniforms.blur, BLUR);
    gl.uniform1f(uniforms.edge, EDGE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    resize(canvas, W, H);
    var out = canvas.getContext("2d");
    out.clearRect(0, 0, W, H);
    out.drawImage(lens, 0, 0);
    bar.classList.add("lens");
  }

  // Motion. Each value in now eases toward the same value in goal.
  var still = window.matchMedia("(prefers-reduced-motion: reduce)");
  var now = { x: 0, y: 0, sun: REST, touch: 0 };
  var goal = { x: 0, y: 0, sun: REST, touch: 0 };
  var spot = { x: 0, y: 0 };  // the pointer
  var held = false;           // is the pointer over the photos
  var near = false, stale = true, failed = false;
  var frame = 0, last = 0;
  var slow = 0, SLOW = 12;    // late frames in a row, and how many are too many
  var born = 0;               // when the glass started to form
  var formed = false;

  function aim() {
    var calm = still.matches || slow > SLOW; // a computer that can't keep up gets still glass
    goal.x = goal.y = goal.touch = 0;
    goal.sun = REST;
    if (!calm) {
      var s = strip.getBoundingClientRect(), b = bar.getBoundingClientRect();
      var way = (s.top + s.height / 2 - window.innerHeight / 2) / ((window.innerHeight + s.height) / 2);
      goal.y = -Math.max(-1, Math.min(1, way * 2)) * (DRIFT - 2);
      if (held) {
        var px = Math.max(-1, Math.min(1, (spot.x - s.left - s.width / 2) / (s.width / 2)));
        var py = Math.max(-1, Math.min(1, (spot.y - s.top - s.height / 2) / (s.height / 2)));
        goal.x = -px * DRIFT;
        goal.y -= py * 2;
        goal.touch = 1;
        goal.sun = Math.atan2((spot.y - b.top) / b.height - .5, (spot.x - b.left) / b.width - .5);
      }
    }
    // The rim looks the same from either end of the light, so never turn more than a quarter circle.
    goal.sun += Math.PI * Math.round((now.sun - goal.sun) / Math.PI);
    return calm;
  }

  function step(time) {
    frame = 0;
    if (!near || failed) { last = 0; return; }
    var gap = last ? time - last : 16;
    last = time;
    if (slow <= SLOW) slow = gap > 45 ? slow + 1 : 0;

    var calm = aim(), moving = false;
    var pull = calm ? 1 : 1 - Math.exp(-Math.min(gap, 50) / 130);
    Object.keys(goal).forEach(function (key) {
      var left = goal[key] - now[key];
      if (!left) return;
      stale = true;
      if (calm || Math.abs(left) < (key === "sun" || key === "touch" ? .004 : .03)) { now[key] = goal[key]; return; }
      now[key] += left * pull;
      moving = true;
    });

    // The glass forms once: it thickens a touch too far, settles, and the light runs round the rim.
    var form = 1, turn = now.sun;
    if (!formed && !calm) {
      var age = born ? Math.max(0, time - born) / 1000 : 0;
      form = 1 - Math.exp(-5 * age) * Math.cos(7 * age);
      now.sun = turn - 2.6 * Math.pow(Math.max(0, 1 - age / 1.3), 3);
      stale = true;
      if (age > 1.5) { formed = true; form = 1; }
      else if (born) moving = true;
    }

    if (stale) {
      strip.style.setProperty("--dx", now.x.toFixed(2) + "px");
      strip.style.setProperty("--dy", now.y.toFixed(2) + "px");
      try {
        var shown = photos();
        if (shown) {
          if ((!gl || gl.isContextLost()) && !setup()) throw new Error("no WebGL2");
          paint(shown, form);
          stale = false;
          if (!born && risen && seen) { born = time; moving = true; }
        }
      } catch (e) {
        failed = true;
        bar.classList.remove("lens");
        strip.style.removeProperty("--dx");
        strip.style.removeProperty("--dy");
      }
    }
    now.sun = turn;
    if (moving) wake();
    else last = 0;
  }

  function wake() {
    if (!frame && near && !failed) frame = requestAnimationFrame(step);
  }
  function expire() { stale = true; wake(); }

  // site.css brings the bar in after the photos. On a phone it starts below the screen, so hold it
  // until it is scrolled into view. The glass starts to form when the bar does.
  var seen = false, risen = getComputedStyle(bar).opacity !== "0";
  var rise = !risen && bar.getAnimations && bar.getAnimations()[0], began = performance.now();
  if (rise) rise.pause();
  if (!risen) bar.addEventListener("animationstart", function () { risen = true; expire(); }, { once: true });
  var arrived = new IntersectionObserver(function (entries) {
    if (!entries[entries.length - 1].isIntersecting) return;
    arrived.disconnect();
    seen = true;
    if (rise) {
      rise.currentTime = Math.min(rise.effect.getTiming().delay, (rise.currentTime || 0) + performance.now() - began);
      rise.play();
    }
    expire();
  }, { threshold: .6 });
  arrived.observe(bar);

  strip.addEventListener("animationend", expire); // the photos and the bar have landed

  function follow(e) {
    spot.x = e.clientX;
    spot.y = e.clientY;
    held = true;
    wake();
  }
  function release() { held = false; wake(); }
  strip.addEventListener("pointermove", follow, { passive: true });
  strip.addEventListener("pointerdown", follow, { passive: true });
  strip.addEventListener("pointerleave", release);
  strip.addEventListener("pointercancel", release);
  window.addEventListener("scroll", wake, { passive: true });
  if (still.addEventListener) still.addEventListener("change", expire);

  var resized = new ResizeObserver(expire);
  resized.observe(bar);
  resized.observe(strip);
  strip.querySelectorAll(".tile img").forEach(function (img) { img.addEventListener("load", expire); });
  new IntersectionObserver(function (entries) {
    near = entries[entries.length - 1].isIntersecting;
    wake();
  }, { rootMargin: "200px" }).observe(strip);
})();
