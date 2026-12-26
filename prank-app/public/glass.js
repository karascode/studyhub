// Liquid glass: bends whatever is behind the edge of each .glass element, like a
// thick lens. Only Chromium can use an SVG filter as a backdrop-filter; other
// browsers keep the frosted version from the stylesheet.
const NS = "http://www.w3.org/2000/svg";
const canRefract = !!window.chrome || /Chrom(e|ium)\//.test(navigator.userAgent);
const still = matchMedia("(prefers-reduced-motion: reduce)");
const solid = matchMedia("(prefers-reduced-transparency: reduce)");

function lensMap(w, h, r, bezel) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d"), img = ctx.createImageData(w, h), d = img.data;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const px = x + .5 - w / 2, py = y + .5 - h / 2;
      const qx = Math.abs(px) - w / 2 + r, qy = Math.abs(py) - h / 2 + r;
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
      const depth = r - len - Math.min(Math.max(qx, qy), 0);
      let nx = 0, ny = 0;
      if (depth < bezel) {
        const bend = (1 - Math.max(depth, 0) / bezel) ** 2;
        if (len) { nx = ox / len; ny = oy / len; } else if (qx > qy) nx = 1; else ny = 1;
        nx *= -Math.sign(px) * bend; ny *= -Math.sign(py) * bend;
      }
      d[i] = 128 + nx * 127; d[i + 1] = 128 + ny * 127; d[i + 2] = 128; d[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}

const make = (tag, attrs, parent) => {
  const el = document.createElementNS(NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  return parent.appendChild(el);
};

export function glassify(root) {
  if (!canRefract || solid.matches) return;
  root.querySelectorAll("[data-glass]").forEach((el, n) => {
    const id = `lens-${n}`;
    const f = make("filter", { id, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" }, document.getElementById("lenses"));
    make("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 5, result: "soft" }, f);
    const image = make("feImage", { x: 0, y: 0, preserveAspectRatio: "none", result: "map" }, f);
    make("feDisplacementMap", { in: "soft", in2: "map", scale: 90, xChannelSelector: "R", yChannelSelector: "G" }, f);
    let timer;
    const build = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      if (!w || !h) return;
      for (const node of [f, image]) { node.setAttribute("width", w); node.setAttribute("height", h); }
      f.setAttribute("x", 0); f.setAttribute("y", 0);
      const r = Math.min(+el.dataset.glass, w / 2, h / 2);
      image.setAttribute("href", lensMap(w, h, r, Math.min(26, h / 2)));
      el.style.backdropFilter = `url(#${id}) saturate(170%) brightness(1.1)`;
    };
    new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(build, 60); }).observe(el);
  });
}

// A pigeon's neck: overlapping feathers whose colour shifts with the angle you
// see them from. The pointer moves that angle; nothing moves on its own.
export function plumage(canvas) {
  const ctx = canvas.getContext("2d");
  let w, h, angle = .35, target = .35, raf = 0;
  const S = 34;

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dpr = Math.min(devicePixelRatio, 2);
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
    const rows = Math.ceil(h / (S * .62)) + 2, cols = Math.ceil(w / S) + 2;
    for (let j = rows; j >= -1; j--)
      for (let i = -1; i < cols; i++) {
        const x = i * S + (j % 2 ? S / 2 : 0), y = j * S * .62;
        const spine = w * .06 + Math.sin(y / h * 2.6 + .3) * w * .1;
        const crest = Math.exp(-(((x - spine) / (w * .1)) ** 2)) * .62;
        const top = Math.exp(-((y / (h * .09)) ** 2)) * Math.exp(-(((x - w * .42) / (w * .24)) ** 2)) * .5;
        const light = Math.min(1, crest + top);
        if (light < .02) continue;
        const t = .5 + .5 * Math.sin(x * .0062 - y * .0085 + angle * 5);
        const hue = 152 + t * 150;                       // green, through blue, to violet
        const lum = 20 + 24 * (.5 + .5 * Math.sin(x * .013 + y * .017 - angle * 7));
        ctx.beginPath();
        ctx.moveTo(x - S * .56, y - S * .5);
        ctx.quadraticCurveTo(x - S * .6, y + S * .35, x, y + S * .72);
        ctx.quadraticCurveTo(x + S * .6, y + S * .35, x + S * .56, y - S * .5);
        ctx.closePath();
        ctx.fillStyle = "#000"; ctx.fill();
        const g = ctx.createLinearGradient(x, y - S * .3, x, y + S * .72);
        g.addColorStop(0, `hsl(${hue} 60% ${lum * .25}% / ${light})`);
        g.addColorStop(.8, `hsl(${hue} 68% ${lum}% / ${light})`);
        g.addColorStop(1, `hsl(${hue + 24} 80% ${lum + 18}% / ${light})`);
        ctx.fillStyle = g; ctx.fill();
      }
  }
  function tick() {
    angle += (target - angle) * .12;
    draw();
    raf = Math.abs(target - angle) > .002 ? requestAnimationFrame(tick) : 0;
  }
  function size() {
    const dpr = Math.min(devicePixelRatio, 2);
    w = innerWidth; h = innerHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    draw();
  }
  addEventListener("resize", size);
  addEventListener("pointermove", (e) => {
    if (still.matches || e.pointerType === "touch") return;
    target = e.clientX / w * .5 + e.clientY / h * .3;
    raf ||= requestAnimationFrame(tick);
  });
  size();
}
