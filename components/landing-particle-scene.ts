export type ParticleFrame = {
  /** Accumulated animation time, in seconds; callers stop advancing it on pause. */
  time: number;
  /** Normalized pointer coordinates; positive Y points down the screen. */
  pointerX: number;
  pointerY: number;
  /** START hover/focus, 0..1. A share of the particles streams into the button. */
  attraction: number;
  /** START centre in normalized device coordinates (positive Y up). */
  targetX: number;
  targetY: number;
  /** Launch progress, 0..1. The sheet collapses into a light band at the top. */
  exit: number;
  reduced: boolean;
};

export type ParticleScene = {
  resize(width: number, height: number, dpr: number): void;
  render(frame: ParticleFrame): boolean;
  dispose(): void;
  readonly particleCount: number;
};

const DESKTOP_PARTICLES = 26_000;
const MOBILE_PARTICLES = 10_000;

/** Tall viewports place the sheet in the upper half; the CSS uses the same threshold. */
export function isPortraitViewport(width: number, height: number) {
  return height > width * 1.25;
}

// One immutable seed buffer drives a single silk-like sheet. Shape, wave,
// light, pointer response, the START stream and the launch all run on the GPU.
const VERTEX_SHADER = `
precision highp float;

attribute vec4 aSeed;
uniform float uTime;
uniform vec2 uPointer;
uniform vec2 uAspect;
uniform vec2 uTarget;
uniform float uAttraction;
uniform float uExit;
uniform float uDpr;
uniform float uMobile;
uniform float uPortrait;
uniform float uMaxPointSize;

varying vec3 vColor;
varying float vAlpha;

const float PI = 3.14159265359;
const float CAMERA = 6.45;
const float FOCAL = 2.52;

// A ribbon of silk: long in u, short in v, folded once and twisted along its
// length, with a slow wave travelling from one end to the other.
vec3 sheet(vec2 uv, float t) {
  float u = uv.x - 0.5;
  float v = uv.y - 0.5;
  float x = u * 4.8;
  float y = v * 2.1 * (0.72 + 0.38 * cos(u * PI));
  float wave = sin(u * 4.6 - t * 0.85 + v * 1.4) * 0.22
    + sin(u * 9.0 + t * 0.55 - v * 3.0) * 0.05;
  float fold = sin(u * PI * 1.15 + 0.6 + 0.25 * sin(t * 0.21)) * 0.5;
  float curl = cos(v * PI) * 0.38;
  float z = wave + curl + fold * (0.55 + 0.45 * cos(v * PI));
  float twist = u * 2.7 + 0.25 * sin(t * 0.17);
  float c = cos(twist), s = sin(twist);
  vec3 p = vec3(x, y * c - z * s, y * s + z * c);
  p.y += sin(u * PI * 0.9 + t * 0.13) * 0.32;
  return p;
}

mat3 rotateZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
mat3 rotateY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotateX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

vec2 ndcToWorld(vec2 ndc) { return ndc * CAMERA / (FOCAL * uAspect); }

void main() {
  float t = uTime;
  float launch = smoothstep(0.0, 1.0, uExit);
  vec2 uv = aSeed.xy;
  float e = 0.004;
  vec3 p = sheet(uv, t);
  vec3 normal = normalize(cross(sheet(uv + vec2(e, 0.0), t) - p, sheet(uv + vec2(0.0, e), t) - p));
  // A thin layer, not a mathematical surface: a few particles sit just off it.
  p += normal * (aSeed.z - 0.5) * 0.07;

  float scale = mix(1.0, 1.2, uPortrait);
  mat3 pose = rotateZ(mix(-0.3, -1.12, uPortrait) + 0.04 * sin(t * 0.11))
    * rotateY(0.22 * sin(t * 0.09) + uPointer.x * 0.16)
    * rotateX(0.32 + uPointer.y * 0.1);
  p = pose * (p * scale);
  normal = normalize(pose * normal);
  p.xy += mix(vec2(1.2, 0.08), vec2(0.1, 1.55), uPortrait);

  // Pointer: the sheet lifts toward the viewer with a ring of ripple around it.
  vec2 pointerWorld = ndcToWorld(vec2(uPointer.x, -uPointer.y));
  float dist = length(p.xy - pointerWorld);
  float nearby = exp(-dist * dist * 1.6);
  p.z += nearby * 0.32 + sin(dist * 9.0 - t * 3.4) * 0.035 * nearby;

  // START: a quarter of the particles keep flowing from the sheet into the button.
  float streamer = step(0.74, aSeed.w);
  float phase = fract(aSeed.w * 13.7 + t * 0.32);
  vec3 target = vec3(ndcToWorld(uTarget), 0.6);
  vec3 bend = vec3(0.0, 0.35 * sin(aSeed.w * 40.0), 0.25);
  float travel = smoothstep(0.0, 1.0, phase);
  vec3 streamed = mix(p, target, travel) + bend * sin(travel * PI);
  float pull = uAttraction * streamer;
  p = mix(p, streamed, pull);

  // Launch: flatten, stretch across the screen and settle as the workbench's top hairline.
  vec2 band = vec2((uv.x - 0.5) * 2.3 / uAspect.x * CAMERA / FOCAL, ndcToWorld(vec2(0.0, 0.86)).y + (uv.y - 0.5) * 0.05);
  p = mix(p, vec3(band, 0.0), launch);

  float viewDepth = CAMERA - p.z;
  gl_Position = vec4(p.x * FOCAL * uAspect.x, p.y * FOCAL * uAspect.y, 0.0, viewDepth);

  // Light from upper left. Edges that turn away from the viewer catch a white rim.
  vec3 view = vec3(0.0, 0.0, 1.0);
  float facingSigned = dot(normal, view);
  float rim = pow(1.0 - abs(facingSigned), 2.4);
  float back = 1.0 - smoothstep(-0.2, 0.2, facingSigned);
  float diffuse = max(0.0, dot(normal * sign(facingSigned + 0.001), normalize(vec3(-0.5, 0.7, 0.9))));
  float front = smoothstep(-1.2, 1.2, p.z);
  vec3 slate = vec3(0.25, 0.34, 0.39);
  vec3 mist = vec3(0.50, 0.59, 0.65);
  // The underside of the silk is in shade; the upper face takes the light.
  vec3 base = mix(mix(slate, mist, diffuse), slate * 0.9, back * 0.7);
  float highlight = clamp(rim * 1.3 + step(0.55, aSeed.w) * pow(diffuse, 3.0) * (1.0 - back) * 0.9, 0.0, 1.0);
  highlight = max(highlight, pull * 0.8);
  vColor = mix(base, vec3(0.98, 0.99, 1.0), highlight);
  float alpha = mix(0.22, 0.6, front) * mix(1.0, 0.75, back) + highlight * 0.35;
  alpha *= mix(1.0, 1.0 - smoothstep(0.82, 1.0, phase), pull);
  alpha *= mix(1.0, 1.25, launch) * (1.0 - smoothstep(0.78, 1.0, uExit));
  vAlpha = clamp(alpha, 0.0, 0.92);

  float size = mix(1.5, 2.6, aSeed.w) * mix(0.75, 1.15, front) + highlight * 0.8;
  size *= mix(1.0, 0.85, uMobile);
  gl_PointSize = clamp(size * uDpr * CAMERA / viewDepth, 1.0, uMaxPointSize);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;

void main() {
  float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
  if (d > 1.0 || vAlpha < 0.01) discard;
  // A soft sprite rather than a hard dot: reads as light, not as dust.
  float coverage = exp(-d * d * 3.2);
  gl_FragColor = vec4(vColor, vAlpha * coverage);
}
`;

type Uniforms = {
  time: WebGLUniformLocation;
  pointer: WebGLUniformLocation;
  aspect: WebGLUniformLocation;
  target: WebGLUniformLocation;
  attraction: WebGLUniformLocation;
  exit: WebGLUniformLocation;
  dpr: WebGLUniformLocation;
  mobile: WebGLUniformLocation;
  portrait: WebGLUniformLocation;
  maxPointSize: WebGLUniformLocation;
};

type Resources = {
  program: WebGLProgram;
  vertexShader: WebGLShader;
  fragmentShader: WebGLShader;
  buffer: WebGLBuffer;
  seedAttribute: number;
  uniforms: Uniforms;
};

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, finiteOr(value, 0)));
}

/** Client-only WebGL creation. Importing this module is safe during SSR. */
export function createParticleScene(canvas: HTMLCanvasElement): ParticleScene | null {
  let gl: WebGLRenderingContext | null;
  try {
    gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      depth: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
    });
  } catch {
    return null;
  }
  if (!gl) return null;
  const context = gl;

  let disposed = false;
  let lost = false;
  let width = 1;
  let height = 1;
  let dpr = 1;
  let particleCount = DESKTOP_PARTICLES;
  let resources: Resources | null = null;

  // An irrational sequence spreads every prefix evenly across the sheet,
  // so reducing draw count on mobile never cuts off a section of it.
  const seeds = new Float32Array(DESKTOP_PARTICLES * 4);
  let randomState = 0x5713a95;
  for (let i = 0; i < DESKTOP_PARTICLES; i++) {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    const random = randomState / 4294967296;
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    const jitter = randomState / 4294967296;
    // A small jitter breaks the lattice an additive sequence would otherwise show.
    seeds[i * 4] = ((i + 0.5) * 0.754877666246693 + (jitter - 0.5) * 0.008 + 1) % 1;
    seeds[i * 4 + 1] = ((i + 0.5) * 0.569840290998053 + (random - 0.5) * 0.012 + 1) % 1;
    seeds[i * 4 + 2] = jitter;
    seeds[i * 4 + 3] = random;
  }

  function deleteResources(current: Resources | null) {
    if (!current) return;
    context.deleteBuffer(current.buffer);
    context.deleteProgram(current.program);
    context.deleteShader(current.vertexShader);
    context.deleteShader(current.fragmentShader);
  }

  function compileShader(type: number, source: string): WebGLShader | null {
    const shader = context.createShader(type);
    if (!shader) return null;
    context.shaderSource(shader, source);
    context.compileShader(shader);
    if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
      context.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createResources(): Resources | null {
    const vertexShader = compileShader(context.VERTEX_SHADER, VERTEX_SHADER);
    if (!vertexShader) return null;
    const fragmentShader = compileShader(context.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!fragmentShader) {
      context.deleteShader(vertexShader);
      return null;
    }
    const program = context.createProgram();
    const buffer = context.createBuffer();
    const abandon = () => {
      if (buffer) context.deleteBuffer(buffer);
      if (program) context.deleteProgram(program);
      context.deleteShader(vertexShader);
      context.deleteShader(fragmentShader);
      return null;
    };
    if (!program || !buffer) return abandon();
    context.attachShader(program, vertexShader);
    context.attachShader(program, fragmentShader);
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) return abandon();

    const seedAttribute = context.getAttribLocation(program, "aSeed");
    const uniformNames = {
      time: "uTime",
      pointer: "uPointer",
      aspect: "uAspect",
      target: "uTarget",
      attraction: "uAttraction",
      exit: "uExit",
      dpr: "uDpr",
      mobile: "uMobile",
      portrait: "uPortrait",
      maxPointSize: "uMaxPointSize",
    } as const;
    const uniforms: Partial<Uniforms> = {};
    for (const key of Object.keys(uniformNames) as (keyof Uniforms)[]) {
      const location = context.getUniformLocation(program, uniformNames[key]);
      if (location === null) return abandon();
      uniforms[key] = location;
    }
    if (seedAttribute < 0) return abandon();

    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(context.ARRAY_BUFFER, seeds, context.STATIC_DRAW);
    context.useProgram(program);
    context.enableVertexAttribArray(seedAttribute);
    context.vertexAttribPointer(seedAttribute, 4, context.FLOAT, false, 0, 0);
    // Translucent light particles: no depth writes, ordinary "over" compositing.
    context.disable(context.DEPTH_TEST);
    context.enable(context.BLEND);
    context.blendFuncSeparate(context.SRC_ALPHA, context.ONE_MINUS_SRC_ALPHA, context.ONE, context.ONE_MINUS_SRC_ALPHA);
    context.clearColor(0, 0, 0, 0);
    context.viewport(0, 0, canvas.width, canvas.height);
    const pointRange = context.getParameter(context.ALIASED_POINT_SIZE_RANGE) as Float32Array;
    context.uniform1f(uniforms.maxPointSize!, pointRange[1]);
    if (context.getError() !== context.NO_ERROR) return abandon();

    return { program, vertexShader, fragmentShader, buffer, seedAttribute, uniforms: uniforms as Uniforms };
  }

  try {
    resources = createResources();
  } catch {
    resources = null;
  }
  if (!resources) return null;

  function handleContextLost(event: Event) {
    event.preventDefault();
    lost = true;
    // WebGL invalidates these handles itself; restored contexts get fresh ones.
    resources = null;
  }

  function handleContextRestored() {
    if (disposed) return;
    lost = false;
    try {
      resources = createResources();
    } catch {
      resources = null;
    }
  }

  canvas.addEventListener("webglcontextlost", handleContextLost);
  canvas.addEventListener("webglcontextrestored", handleContextRestored);

  return {
    get particleCount() {
      return particleCount;
    },
    resize(nextWidth, nextHeight, nextDpr) {
      if (disposed) return;
      width = Math.max(1, finiteOr(nextWidth, 1));
      height = Math.max(1, finiteOr(nextHeight, 1));
      dpr = Math.max(0.5, Math.min(3, finiteOr(nextDpr, 1)));
      particleCount = width < 768 ? MOBILE_PARTICLES : DESKTOP_PARTICLES;
      const pixelWidth = Math.max(1, Math.round(width * dpr));
      const pixelHeight = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      if (!lost) context.viewport(0, 0, pixelWidth, pixelHeight);
    },
    render(frame) {
      if (disposed || lost || !resources || context.isContextLost()) return false;
      const { uniforms, program, buffer, seedAttribute } = resources;
      const shorterSide = Math.min(width, height);
      const pointerX = frame.reduced ? 0 : Math.max(-1, Math.min(1, finiteOr(frame.pointerX, 0)));
      const pointerY = frame.reduced ? 0 : Math.max(-1, Math.min(1, finiteOr(frame.pointerY, 0)));
      context.useProgram(program);
      context.bindBuffer(context.ARRAY_BUFFER, buffer);
      context.enableVertexAttribArray(seedAttribute);
      context.vertexAttribPointer(seedAttribute, 4, context.FLOAT, false, 0, 0);
      context.uniform1f(uniforms.time, frame.reduced ? 0 : finiteOr(frame.time, 0) % 3600);
      context.uniform2f(uniforms.pointer, pointerX, pointerY);
      context.uniform2f(uniforms.aspect, shorterSide / width, shorterSide / height);
      context.uniform2f(uniforms.target, Math.max(-1, Math.min(1, finiteOr(frame.targetX, 0))), Math.max(-1, Math.min(1, finiteOr(frame.targetY, 0))));
      context.uniform1f(uniforms.attraction, frame.reduced ? 0 : clamp01(frame.attraction));
      context.uniform1f(uniforms.exit, clamp01(frame.exit));
      context.uniform1f(uniforms.dpr, dpr);
      context.uniform1f(uniforms.mobile, width < 768 ? 1 : 0);
      context.uniform1f(uniforms.portrait, isPortraitViewport(width, height) ? 1 : 0);
      context.clear(context.COLOR_BUFFER_BIT);
      context.drawArrays(context.POINTS, 0, particleCount);
      return !context.isContextLost();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      if (!lost) {
        context.useProgram(null);
        context.bindBuffer(context.ARRAY_BUFFER, null);
        deleteResources(resources);
      }
      resources = null;
    },
  };
}
