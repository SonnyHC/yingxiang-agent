/** Positions and dimensions are CSS pixels. Time advances in seconds while playing. */
export type FlowFrame = {
  t: number;
  enter: number;
  fly: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  span: number;
  dpr: number;
  mx: number;
  my: number;
  strength: number;
  bend: number;
  lift: number;
};

export interface FlowRenderer {
  resize(): void;
  frame(input: FlowFrame): void;
  dispose(): void;
}

// The silver layers use premultiplied alpha.
const VERTEX_SHADER = `#version 300 es
  precision highp float;
  precision highp int;
  layout(location=0) in vec2 sampleUV;
  uniform vec2 screenSize, origin, pointer, pressure;
  uniform float span, t, strength, enter, fly;
  uniform int layer;
  out vec2 uv;
  out vec3 surface;
  out float opacity;

  vec3 silk(float u, float v, float id) {
    float a=(u-.5)*2.;
    float w=v-.5;
    float time=t*.38;
    float wave=sin(time*.84);
    float twist=4.35*a+1.05+1.8*v+.33*cos(time)+.77*id;
    float rise=.15*sin(4.75*a+.83*v+wave*.26+.11*id-.4);
    float x=.97*a-.035+(.23+.095*sin(twist))*w-.055*id
           +.12*sin(2.57*a+v*2.+time*.72)*w+.023*cos(6.*a-2.*v+time);
    float y=-.46*a-rise+.015+.046*id+.037*cos(time+2.4*a+id)
           +w*(.38*sin(twist)+.088*cos(3.7*a+2.9*v-.48*time)+.18);
    float z=.28*cos(twist)*w+.14*sin(4.5*a+v+time*.49)+.065*id;
    y+=.034*sin(8.9*a-4.5*v+time*.6+id*.85);
    x+=pressure.x*(.11*sin(twist)+.06);
    y+=pressure.y*(.08+.14*cos(twist))+.13*pressure.x*z;
    return vec3(x,y,z);
  }
  void main(){
    float id=float(layer);
    float u=sampleUV.x, v=sampleUV.y;
    float phase=1.-smoothstep(.01,.99,enter);
    uv=sampleUV;
    vec3 p=silk(u,v,id);
    p.x+=phase*(.18+.24*v);
    p.y+=phase*(.2+.23*cos(u*5.+id));
    float alpha=1.-phase*.88;
    surface=p;
    vec2 delta=(p.xy*span+origin-pointer)/span;
    float touch=(1.-smoothstep(.0,.215,length(delta)))*strength;
    p.xy+=touch*(.31*delta+vec2(.0,-.022));
    p.z+=touch*.072;
    float zoom=1./max(.07,1.-p.z*.46-.93*fly);
    vec2 at=mix(origin,screenSize*.5,smoothstep(0.,.87,fly));
    vec2 pos=p.xy*zoom*span;
    pos.x+=fly*span*.099*sin(4.*u+v);
    gl_Position=vec4(((at+pos)/screenSize*2.-1.)*vec2(1.,-1.),0.,1.);
    float mask=smoothstep(-.93,-.35,pos.x/span);
    bool stacked=origin.x/screenSize.x<.57;
    if(stacked) mask=1.-smoothstep(.27,.53,abs(pos.y/span));
    mask=mix(mask,1.,fly);
    opacity=alpha*(mask*smoothstep(0.,.16,u)*(1.-smoothstep(.82,1.,u)));
  }`;

const FRAGMENT_SHADER = `#version 300 es
  precision highp float;
  precision highp int;
  in vec2 uv;
  in vec3 surface;
  in float opacity;
  uniform float t;
  uniform int layer;
  out vec4 outColor;

  void main(){
    float u=uv.x, v=uv.y, id=float(layer);
    float a=opacity;
    // A thin, undulating sheet, with a blue-grey back face and fine silk highlights.
    vec3 n=normalize(cross(dFdx(surface),dFdy(surface)));
    float edge=pow(1.-abs(n.z),2.);
    float lighting=dot(n,normalize(vec3(-.33,.72,-.54)));
    float gloss=pow(max(0.,1.-abs(lighting-.22)),7.);
    float g=sin(11.*v+5.1*u+t*.14+id*.65);
    float wave=.5+.5*cos(18.*v+u*4.8+t*.41+id);
    float smoothThread=.5+.5*sin(63.*v+.8*g+.35*t);
    float fibre=pow(.5+.5*cos(838.*v+2.*g+t*.06),4.);
    float rim=exp(-min(v,1.-v)*94.);
    float fleck=.5+.5*sin(v*338.+g*1.9);
    float diffuse=clamp(.53+.31*lighting+.12*g+.06*wave+.04*smoothThread,0.,1.);
    vec3 shade=mix(vec3(.33,.55,.77),vec3(.94,.982,1.),diffuse);
    shade=mix(shade,vec3(.97,.989,1.),.63*gloss+.29*edge);
    shade+=.04*fleck+.075*fibre+rim*.16;
    float border=smoothstep(0.,.008,v)*(1.-smoothstep(.992,1.,v));
    a*=border*(.31+.28*diffuse+.24*edge+.18*rim+.11*fibre);
    if(layer==0) a*=1.22;
    else a*=.84;
    outColor=vec4(shade*a,clamp(a,0.,1.));
  }`;

function sheetVertices() {
  const columns = 216;
  const rows = 88;
  const vertices: number[] = [];
  // Duplicate the strip endpoints to connect successive rows without visible triangles.
  for (let j = 0; j < rows; j++) {
    if (j) vertices.push(0, j / rows);
    for (let i = 0; i <= columns; i++) {
      vertices.push(i / columns, j / rows, i / columns, (j + 1) / rows);
    }
    if (j < rows - 1) vertices.push(1, (j + 1) / rows);
  }
  return new Float32Array(vertices);
}

const SILK_LAYERS = [-1, 1, 0];

export function createFlowRenderer(gl: WebGL2RenderingContext): FlowRenderer {
  const program = gl.createProgram();
  if (!program) throw new Error("Failed to create flow program");

  let vao: WebGLVertexArrayObject | null = null;
  let buffer: WebGLBuffer | null = null;
  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.useProgram(null);
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  }

  try {
    const sources = [
      [gl.VERTEX_SHADER, VERTEX_SHADER],
      [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
    ] as const;
    for (const [type, source] of sources) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("Failed to create flow shader");
      try {
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(shader) || "Failed to compile flow shader");
        }
        gl.attachShader(program, shader);
      } finally {
        // Attached shaders remain available to the program until it is deleted.
        gl.deleteShader(shader);
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "Failed to link flow program");
    }
    gl.useProgram(program);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const loc = {
      screenSize: uniform("screenSize"),
      origin: uniform("origin"),
      pointer: uniform("pointer"),
      pressure: uniform("pressure"),
      span: uniform("span"),
      t: uniform("t"),
      strength: uniform("strength"),
      enter: uniform("enter"),
      fly: uniform("fly"),
      layer: uniform("layer"),
    };
    vao = gl.createVertexArray();
    if (!vao) throw new Error("Failed to create flow vertex array");
    buffer = gl.createBuffer();
    if (!buffer) throw new Error("Failed to create flow vertex buffer");
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const vertices = sheetVertices();
    const count = vertices.length / 2;
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.BLEND);

    return {
      resize() {
        gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      },
      frame({ t, enter, fly, width, height, cx, cy, span, mx, my, strength, bend, lift }) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform2f(loc.screenSize, width, height);
        gl.uniform2f(loc.origin, cx, cy);
        gl.uniform2f(loc.pointer, mx, my);
        gl.uniform2f(loc.pressure, bend, lift);
        gl.uniform1f(loc.span, span);
        gl.uniform1f(loc.t, t);
        gl.uniform1f(loc.strength, strength);
        gl.uniform1f(loc.enter, enter);
        gl.uniform1f(loc.fly, fly);
        gl.bindVertexArray(vao);
        for (const layer of SILK_LAYERS) {
          gl.uniform1i(loc.layer, layer);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, count);
        }
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function createFlowFallback(canvas: HTMLCanvasElement): FlowRenderer {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("Canvas 2D unavailable");
  const { sin, cos, PI, min } = Math;
  const steps = 84,
    rows = 78,
    stride = (steps + 1) * 2;
  const mesh = new Float32Array(stride * (rows + 1));
  let gradient: CanvasGradient | undefined;
  function resize() {
    gradient = undefined;
  }

  const frame = ({ t, enter, fly, width, height, cx, cy, span, dpr, mx, my, strength, bend, lift }: FlowFrame) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!span || enter <= 0 || fly >= 1) return;
    const px = cx + (width * 0.5 - cx) * fly;
    const py = cy + (height * 0.5 - cy) * fly;
    const zoom = (1 + 1.6 * fly * fly) * (0.9 + 0.1 * enter);
    const sx = span * zoom,
      sy = min(span, height * 0.92) * zoom * (span > width * 0.7 ? 0.81 : 1);
    const opacity = enter * (1 - fly ** 3);
    ctx.save();
    ctx.translate(px, py);
    ctx.globalCompositeOperation = "multiply";
    if (!gradient) {
      gradient = ctx.createLinearGradient(-span * 0.53, 0, span * 0.67, 0);
      const colors = ["#90caff00", "#69b3f4", "#358bed", "#689dfd", "#89cdff", "#afdaff00"];
      const stops = [0, 0.14, 0.34, 0.56, 0.82, 1];
      for (let i = 0; i < stops.length; i++) gradient.addColorStop(stops[i], colors[i]);
    }
    ctx.strokeStyle = ctx.fillStyle = gradient;
    const time = 0.34 * t,
      spread = (1 - enter) ** 2;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps,
        a = PI * u,
        wave = 2 * a + time;
      const flutter = sin(a) * (0.043 * sin(wave) + 0.024 * sin(4 * a - time));
      const x = -0.55 + 1.27 * u + 0.064 * sin(2 * a + 0.4);
      const y = 0.31 - 0.61 * u + 0.133 * sin(2.7 * a - 0.65 + 0.32 * cos(time));
      const twist = 2.5 * a + 0.68 * sin(time + a) + 0.42;
      const radius = 0.165 + 0.045 * cos(3 * a - time) + 0.25 * spread;
      const vx = radius * (0.62 * cos(twist) + 0.34 * sin(3 * a + time));
      const vy = radius * sin(twist);
      const ax = 0.098 * cos(3 * a - time * 0.7),
        ay = 0.079 * sin(4 * a + time);
      for (let j = 0, k = 2 * i; j <= rows; j++, k += stride) {
        const v = (2 * j) / rows - 1;
        const fold = v * v - 0.33;
        let X = sx * (x + vx * v + ax * fold + bend * (0.045 + 0.042 * v));
        let Y = sy * (y + flutter + vy * v + ay * fold + lift * (0.04 - 0.03 * v));
        if (strength > 0.001) {
          const dx = px + X - mx,
            dy = py + Y - my;
          const w = (strength * 0.49) / (1 + (55 * (dx * dx + dy * dy)) / (span * span)) ** 2;
          X += w * (dx + 0.64 * dy);
          Y += w * (dy - 0.64 * dx);
        }
        mesh[k] = X;
        mesh[k + 1] = Y;
      }
    }
    // Fill adjacent strips. Folds accumulate colour where the surface turns.
    for (let j = 0; j <= rows; j++) {
      const k = j * stride,
        v = j / rows;
      const edge = 0.23 + 0.77 * sin(PI * v);
      ctx.beginPath();
      ctx.moveTo(mesh[k], mesh[k + 1]);
      for (let l = k + 2; l < k + stride; l += 2) ctx.lineTo(mesh[l], mesh[l + 1]);
      ctx.globalAlpha = opacity * edge * (j % 11 === 0 ? 0.54 : 0.3);
      ctx.lineWidth = j % 11 === 0 ? 0.83 : 0.48;
      ctx.stroke();
      if (j % 3 === 0 && j < rows) {
        for (let l = k + 4 * stride - 2; l >= k + 3 * stride; l -= 2) ctx.lineTo(mesh[l], mesh[l + 1]);
        ctx.closePath();
        ctx.globalAlpha = opacity * edge * 0.235 * (1 + 0.33 * cos(18 * v + time));
        ctx.fill();
      }
    }
    ctx.restore();
  };

  return {
    resize,
    frame,
    dispose() {
      gradient = undefined;
    },
  };
}
