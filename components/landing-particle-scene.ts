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
  /** Launch progress, 0..1. The sheet opens into a light curtain, then a top band. */
  exit: number;
  reduced: boolean;
};

export type ParticleScene = {
  resize(width: number, height: number, dpr: number): void;
  render(frame: ParticleFrame): boolean;
  dispose(): void;
  readonly particleCount: number;
};

const SAMPLES_PER_STRAND = 224;
const DESKTOP_PARTICLES = 96 * SAMPLES_PER_STRAND;
const MOBILE_PARTICLES = 40 * SAMPLES_PER_STRAND;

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
varying vec2 vTangent;
varying float vWidth;
varying float vSpark;

const float PI = 3.14159265359;
const float CAMERA = 6.45;
const float FOCAL = 2.52;

// Tapered, folded strands: quiet gaps between streams expose the depth of the
// fold. Advancing the seeds along u gives the surface a visible direction.
vec3 sheet(vec2 uv, float t) {
  float u = uv.x - 0.5;
  float v = uv.y - 0.5;
  float x = u * 5.45;
  float taper = 0.22 + 0.78 * pow(max(0.0, cos(u * PI)), 1.8);
  float breath = 1.0 + 0.12 * sin(t * 0.42 + u * 2.8);
  float y = v * 2.05 * taper * breath;
  float wave = sin(u * 5.6 - t * 0.72 + v * 1.2) * 0.25;
  float fold = sin(u * PI * 1.7 + 0.4 + 0.32 * sin(t * 0.28)) * 0.88;
  float curl = cos(v * PI) * 0.38;
  float z = wave + curl + fold;
  float twist = u * 3.2 + 0.32 * sin(t * 0.25);
  float c = cos(twist), s = sin(twist);
  vec3 p = vec3(x, y * c - z * s, y * s + z * c);
  p.y += sin(u * PI * 1.7 + t * 0.24) * 0.62;
  return p;
}

mat3 rotateZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
mat3 rotateY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotateX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

vec2 ndcToWorld(vec2 ndc) { return ndc * CAMERA / (FOCAL * uAspect); }

void main() {
  float t = uTime;
  float opening = smoothstep(0.0, 0.64, uExit);
  float gathering = smoothstep(0.48, 1.0, uExit);
  vec2 uv = aSeed.xy;
  uv.x = fract(uv.x + t * 0.025);
  float e = 0.004;
  vec3 p = sheet(uv, t);
  vec3 normal = normalize(cross(sheet(uv + vec2(e, 0.0), t) - p, sheet(uv + vec2(0.0, e), t) - p));
  // A thin layer, not a mathematical surface: a few particles sit just off it.
  p += normal * (aSeed.z - 0.5) * 0.018;

  // Near-square windows need a smaller, higher sculpture: a landscape-sized
  // sheet would otherwise cross the title or disappear past the right edge.
  // Blend continuously into the portrait pose before CSS changes at 4 / 5.
  float viewportRatio = uAspect.y / uAspect.x;
  float portraitPose = max(uPortrait, 1.0 - smoothstep(0.8, 1.28, viewportRatio));
  float compact = smoothstep(0.8, 1.0, viewportRatio) * (1.0 - smoothstep(1.0, 1.45, viewportRatio));
  float scale = mix(mix(1.0, 1.04, portraitPose), 0.68, compact);
  mat3 pose = rotateZ(mix(-0.3, -1.12, portraitPose) + 0.075 * sin(t * 0.18))
    * rotateY(0.3 * sin(t * 0.16) + uPointer.x * 0.22)
    * rotateX(0.32 + 0.065 * sin(t * 0.22) + uPointer.y * 0.14);
  p = pose * (p * scale);
  normal = normalize(pose * normal);
  vec3 tangent = pose * normalize(sheet(uv + vec2(e, 0.0), t) - sheet(uv, t));
  p.xy += mix(vec2(1.36, 0.08), vec2(0.1, 1.55), portraitPose)
    + vec2(0.95 * portraitPose, 0.25) * compact;

  // Pointer: the sheet lifts toward the viewer with a ring of ripple around it.
  vec2 pointerWorld = ndcToWorld(vec2(uPointer.x, -uPointer.y));
  float dist = length(p.xy - pointerWorld);
  float nearby = exp(-dist * dist * 1.6);
  p.z += nearby * 0.48 + sin(dist * 8.0 - t * 3.0) * 0.055 * nearby;

  // START: a few complete strands flow into the badge, leaving the sculpture intact.
  float streamer = step(0.9, aSeed.w);
  float phase = fract(uv.x + aSeed.w * 2.7 + t * 0.42);
  // Invert the perspective at the target's actual depth, so projection lands
  // exactly on the badge rather than overshooting it away from screen centre.
  float targetDepth = 0.6;
  vec3 target = vec3(uTarget * (CAMERA - targetDepth) / (FOCAL * uAspect), targetDepth);
  // The nearest tip leans toward START as a whole. Only a few separated
  // strands leave it, so hover preserves the recognisable silk silhouette.
  float tip = 1.0 - smoothstep(0.08, 0.48, uv.x);
  float tipPull = uAttraction * tip * 0.48;
  p += (target - p) * tipPull;
  p.z += sin(tip * PI) * uAttraction * 0.2;
  vec3 bend = vec3(0.12, 0.58 * sin(aSeed.w * 40.0), 0.42);
  float travel = smoothstep(0.0, 1.0, phase);
  vec3 streamed = mix(p, target, travel) + bend * sin(travel * PI);
  float pull = uAttraction * streamer;
  tangent = normalize(mix(tangent, normalize(target - p + vec3(0.0001)), pull));
  p = mix(p, streamed, pull);

  // Launch: first open the silk into a broad, softly curved light curtain.
  // The same strands then gather at the top; there is no page or UI distortion.
  vec2 curtainNdc = vec2(
    (uv.x - 0.5) * 2.6,
    (uv.y - 0.5) * 1.7 + sin(uv.x * PI) * 0.16
  );
  vec3 curtain = vec3(ndcToWorld(curtainNdc), 0.0);
  vec2 band = vec2((uv.x - 0.5) * 2.3 / uAspect.x * CAMERA / FOCAL, ndcToWorld(vec2(0.0, 0.86)).y + (uv.y - 0.5) * 0.05);
  p = mix(p, curtain, opening);
  p = mix(p, vec3(band, 0.0), gathering);
  tangent = normalize(mix(tangent, vec3(1.0, 0.0, 0.0), opening));

  float viewDepth = CAMERA - p.z;
  gl_Position = vec4(p.x * FOCAL * uAspect.x, p.y * FOCAL * uAspect.y, 0.0, viewDepth);

  // Slate in the fold, silver at grazing angles; travelling highlights reveal
  // curvature without bleaching the entire sheet into a uniform pale cloud.
  vec3 view = vec3(0.0, 0.0, 1.0);
  float facingSigned = dot(normal, view);
  float rim = pow(1.0 - abs(facingSigned), 2.0);
  float back = 1.0 - smoothstep(-0.2, 0.2, facingSigned);
  float diffuse = max(0.0, dot(normal * sign(facingSigned + 0.001), normalize(vec3(-0.5, 0.7, 0.9))));
  float front = smoothstep(-1.25, 1.4, p.z);
  vec3 slate = vec3(0.25, 0.38, 0.44);
  vec3 mist = vec3(0.58, 0.7, 0.75);
  // The underside of the silk is in shade; the upper face takes the light.
  vec3 base = mix(mix(slate, mist, diffuse), slate * 0.9, back * 0.7);
  float lightWave = 0.5 + 0.5 * sin(uv.x * 8.5 - t * 0.95 + uv.y * 2.2);
  float pulse = pow(lightWave, 9.0);
  float silver = pow(lightWave, 28.0);
  float highlight = clamp(rim * 0.82 + pulse * 0.66 + silver * 0.22 + pow(diffuse, 8.0) * 0.35, 0.0, 0.98);
  highlight = max(highlight, pull * 0.75);
  highlight = mix(highlight, 0.96, opening * (1.0 - gathering * 0.55));
  vColor = mix(base, vec3(0.98, 0.99, 1.0), highlight);
  float lane = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(uv.y * 21.0 + uv.x * 3.0), 2.0);
  float ends = smoothstep(0.0, 0.05, uv.x) * (1.0 - smoothstep(0.94, 1.0, uv.x));
  float alpha = mix(0.16, 0.7, front) * lane + rim * 0.16 + pulse * 0.2;
  alpha *= ends;
  alpha *= mix(1.0, 1.0 - smoothstep(0.82, 1.0, phase), pull);
  alpha *= mix(1.0, 1.8, opening) * (1.0 - smoothstep(0.86, 1.0, uExit));
  float bead = step(0.93, aSeed.z);
  vAlpha = clamp(alpha * mix(1.0, 1.6, bead), 0.0, 0.92);

  // Anisotropic sprites join into fine flowing strands, with occasional crisp
  // beads. Rear strands are broader/softer and quieter than the near fold.
  vTangent = normalize(vec2(tangent.x, -tangent.y) + vec2(0.00001));
  vSpark = bead;
  vWidth = mix(0.32, 0.14, front);
  float size = mix(mix(5.8, 7.4, front), 2.0 + front * 1.5 + pulse, bead);
  size *= 1.0 + opening * (1.0 - gathering) * 0.65;
  size *= mix(1.0, 0.75, uMobile);
  gl_PointSize = clamp(size * uDpr * CAMERA / viewDepth, 1.0, uMaxPointSize);
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vTangent;
varying float vWidth;
varying float vSpark;

void main() {
  vec2 point = (gl_PointCoord - vec2(0.5)) * 2.0;
  float along = dot(point, vTangent);
  float across = dot(point, vec2(-vTangent.y, vTangent.x));
  float width = mix(vWidth, 1.0, vSpark);
  float d = along * along + across * across / (width * width);
  if (d > 1.0 || vAlpha < 0.01) discard;
  float coverage = exp(-d * 2.0) * (1.0 - smoothstep(0.65, 1.0, d));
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

  // Each complete strand gets a stable position across the fold. Prefixes
  // retain full-length strands on mobile instead of a sparse dust texture.
  const seeds = new Float32Array(DESKTOP_PARTICLES * 4);
  let randomState = 0x5713a95;
  for (let i = 0; i < DESKTOP_PARTICLES; i++) {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    const random = randomState / 4294967296;
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    const jitter = randomState / 4294967296;
    const strand = Math.floor(i / SAMPLES_PER_STRAND);
    const lane = ((strand + 0.5) * 0.618033988749895) % 1;
    seeds[i * 4] = ((i % SAMPLES_PER_STRAND) + (strand * 0.381966) % 1) / SAMPLES_PER_STRAND;
    seeds[i * 4 + 1] = 0.5 + Math.sin((lane - 0.5) * Math.PI) * 0.5 + (random - 0.5) * 0.0006;
    seeds[i * 4 + 2] = jitter;
    seeds[i * 4 + 3] = ((strand + 0.5) * 0.754877666246693) % 1;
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
