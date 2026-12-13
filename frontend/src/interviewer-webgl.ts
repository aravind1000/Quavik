import type { RefObject } from "react";
import {
  interviewerPersonas,
  type InterviewerPersonaId,
  type InterviewerSpeechSync,
} from "./interviewer-speech";

type Vec3 = [number, number, number];
type Matrix = Float32Array;
type Part = {
  p: Vec3;
  r: Vec3;
  s: Vec3;
  shape?: "sphere" | "box" | "cap";
  color: Vec3;
  children: Part[];
  basis?: Matrix;
};
export interface SceneDriver {
  refresh(): void;
  theme(dark: boolean): void;
  dispose(): void;
}
const identity = (): Matrix =>
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++)
    for (let row = 0; row < 4; row++)
      for (let k = 0; k < 4; k++)
        out[col * 4 + row] += a[k * 4 + row] * b[col * 4 + k];
  return out;
}
function normalize(a: Vec3): Vec3 {
  const n = Math.hypot(...a) || 1;
  return a.map((x) => x / n) as Vec3;
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function lookAt(eye: Vec3, target: Vec3): Matrix {
  const z = normalize(eye.map((x, i) => x - target[i]) as Vec3),
    x = normalize(cross([0, 1, 0], z)),
    y = cross(z, x);
  return new Float32Array([
    x[0],
    y[0],
    z[0],
    0,
    x[1],
    y[1],
    z[1],
    0,
    x[2],
    y[2],
    z[2],
    0,
    -dot(x, eye),
    -dot(y, eye),
    -dot(z, eye),
    1,
  ]);
}
function perspective(aspect: number): Matrix {
  const f = 1 / Math.tan((34 * Math.PI) / 360),
    near = 0.1,
    far = 40;
  return new Float32Array([
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) / (near - far),
    -1,
    0,
    0,
    (2 * far * near) / (near - far),
    0,
  ]);
}
function transform(part: Part): Matrix {
  const [x, y, z] = part.r,
    sx = Math.sin(x),
    cx = Math.cos(x),
    sy = Math.sin(y),
    cy = Math.cos(y),
    sz = Math.sin(z),
    cz = Math.cos(z);
  const rx = new Float32Array([
    1,
    0,
    0,
    0,
    0,
    cx,
    sx,
    0,
    0,
    -sx,
    cx,
    0,
    0,
    0,
    0,
    1,
  ]);
  const ry = new Float32Array([
    cy,
    0,
    -sy,
    0,
    0,
    1,
    0,
    0,
    sy,
    0,
    cy,
    0,
    0,
    0,
    0,
    1,
  ]);
  const rz = new Float32Array([
    cz,
    sz,
    0,
    0,
    -sz,
    cz,
    0,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  ]);
  const t = identity();
  t[12] = part.p[0];
  t[13] = part.p[1];
  t[14] = part.p[2];
  const scale = identity();
  scale[0] = part.s[0];
  scale[5] = part.s[1];
  scale[10] = part.s[2];
  return multiply(
    multiply(t, part.basis ?? multiply(rz, multiply(ry, rx))),
    scale,
  );
}
function color(hex: string): Vec3 {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec3;
}
function primitive(shape: "sphere" | "box" | "cap") {
  const vertices: number[] = [],
    indices: number[] = [];
  if (shape === "box") {
    const faces = [
      [
        [0, 0, 1],
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ],
      [
        [0, 0, -1],
        [1, -1, -1],
        [-1, -1, -1],
        [-1, 1, -1],
        [1, 1, -1],
      ],
      [
        [1, 0, 0],
        [1, -1, 1],
        [1, -1, -1],
        [1, 1, -1],
        [1, 1, 1],
      ],
      [
        [-1, 0, 0],
        [-1, -1, -1],
        [-1, -1, 1],
        [-1, 1, 1],
        [-1, 1, -1],
      ],
      [
        [0, 1, 0],
        [-1, 1, 1],
        [1, 1, 1],
        [1, 1, -1],
        [-1, 1, -1],
      ],
      [
        [0, -1, 0],
        [-1, -1, -1],
        [1, -1, -1],
        [1, -1, 1],
        [-1, -1, 1],
      ],
    ];
    faces.forEach(([normal, ...points], i) => {
      points.forEach((p) => vertices.push(...p.map((x) => x * 0.5), ...normal));
      indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
  } else {
    const rows = 20,
      columns = 28,
      maxTheta = shape === "cap" ? Math.PI * 0.47 : Math.PI;
    for (let row = 0; row <= rows; row++)
      for (let col = 0; col <= columns; col++) {
        const theta = (row / rows) * maxTheta,
          phi = (col / columns) * Math.PI * 2;
        const normal = [
          Math.sin(theta) * Math.cos(phi),
          Math.cos(theta),
          Math.sin(theta) * Math.sin(phi),
        ];
        vertices.push(...normal, ...normal);
        if (row < rows && col < columns) {
          const a = row * (columns + 1) + col,
            b = a + columns + 1;
          indices.push(a, a + 1, b, b, a + 1, b + 1);
        }
      }
  }
  return {
    vertices: new Float32Array(vertices),
    indices: new Uint16Array(indices),
  };
}

/** Small local WebGL2 scene: original human geometry, no assets or network requests. */
export function createInterviewerScene(
  host: HTMLDivElement,
  sync: RefObject<InterviewerSpeechSync>,
  visible: RefObject<boolean>,
  reduced: RefObject<boolean>,
  dark: boolean,
  onLost?: () => void,
  persona: (typeof interviewerPersonas)[InterviewerPersonaId] = interviewerPersonas[
    "technical-one"
  ],
): SceneDriver {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", {
    antialias: true,
    alpha: false,
    powerPreference: "low-power",
  });
  if (!context) throw new Error("WebGL2 unavailable");
  const gl = context;
  const buffers: WebGLBuffer[] = [],
    arrays: WebGLVertexArrayObject[] = [],
    shaders: WebGLShader[] = [];
  let program: WebGLProgram | null = null,
    frame: number | null = null,
    disposed = false,
    lost = false;
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const release = () => {
    cancel();
    buffers.forEach((b) => gl.deleteBuffer(b));
    arrays.forEach((a) => gl.deleteVertexArray(a));
    shaders.forEach((s) => gl.deleteShader(s));
    if (program) gl.deleteProgram(program);
  };
  try {
    function shader(type: number, source: string) {
      const value = gl.createShader(type);
      if (!value) throw new Error("Shader unavailable");
      shaders.push(value);
      gl.shaderSource(value, source);
      gl.compileShader(value);
      if (!gl.getShaderParameter(value, gl.COMPILE_STATUS))
        throw new Error("Shader compilation unavailable");
      return value;
    }
    const vertex = shader(
      gl.VERTEX_SHADER,
      `#version 300 es
      in vec3 aPosition; in vec3 aNormal;
      uniform mat4 uModel; uniform mat4 uViewProjection;
      out vec3 vNormal;
      void main(){vNormal=normalize(mat3(transpose(inverse(uModel)))*aNormal);gl_Position=uViewProjection*uModel*vec4(aPosition,1.0);}`,
    );
    const fragment = shader(
      gl.FRAGMENT_SHADER,
      `#version 300 es
      precision highp float; in vec3 vNormal; uniform vec3 uColor; out vec4 outColor;
      void main(){vec3 n=normalize(vNormal);float key=max(dot(n,normalize(vec3(3.,5.,4.))),0.);float fill=max(dot(n,normalize(vec3(-4.,3.,1.))),0.);float light=.43+.45*key+.19*fill;outColor=vec4(uColor*light,1.);}`,
    );
    program = gl.createProgram();
    if (!program) throw new Error("Program unavailable");
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error("Program linking unavailable");
    const pos = gl.getAttribLocation(program, "aPosition"),
      normal = gl.getAttribLocation(program, "aNormal");
    const model = gl.getUniformLocation(program, "uModel"),
      vp = gl.getUniformLocation(program, "uViewProjection"),
      tint = gl.getUniformLocation(program, "uColor");
    const meshes = {} as Record<
      "sphere" | "box" | "cap",
      { vao: WebGLVertexArrayObject; count: number }
    >;
    for (const shape of ["sphere", "box", "cap"] as const) {
      const data = primitive(shape),
        vao = gl.createVertexArray(),
        vertexBuffer = gl.createBuffer(),
        indexBuffer = gl.createBuffer();
      if (vao) arrays.push(vao);
      if (vertexBuffer) buffers.push(vertexBuffer);
      if (indexBuffer) buffers.push(indexBuffer);
      if (!vao || !vertexBuffer || !indexBuffer)
        throw new Error("Geometry unavailable");
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(pos);
      gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(normal);
      gl.vertexAttribPointer(normal, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
      meshes[shape] = { vao, count: data.indices.length };
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(program);
    const root: Part = {
      p: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      color: [1, 1, 1],
      children: [],
    };
    function group(parent: Part, p: Vec3 = [0, 0, 0]): Part {
      const node: Part = {
        p,
        r: [0, 0, 0],
        s: [1, 1, 1],
        color: [1, 1, 1],
        children: [],
      };
      parent.children.push(node);
      return node;
    }
    function part(
      parent: Part,
      shape: "sphere" | "box" | "cap",
      hex: string,
      p: Vec3,
      s: Vec3,
    ): Part {
      const node = group(parent, p);
      node.shape = shape;
      node.color = color(hex);
      node.s = s;
      return node;
    }
    const sphere = (parent: Part, hex: string, p: Vec3, s: Vec3) =>
      part(parent, "sphere", hex, p, s);
    const box = (parent: Part, hex: string, p: Vec3, s: Vec3) =>
      part(parent, "box", hex, p, s);
    function limb(parent: Part, hex: string, a: Vec3, b: Vec3, radius: number) {
      const y = normalize(b.map((x, i) => x - a[i]) as Vec3),
        x = normalize(cross(y, Math.abs(y[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1])),
        z = cross(x, y);
      const node = sphere(
        parent,
        hex,
        a.map((x, i) => (x + b[i]) / 2) as Vec3,
        [
          radius,
          Math.hypot(...a.map((x, i) => x - b[i])) / 2 + radius * 0.2,
          radius,
        ],
      );
      node.basis = new Float32Array([...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1]);
      return node;
    }
    const { skin, shade, hair, suit, shirt, lapel, hairstyle, faceWidth } =
      persona.appearance;
    const ink = "#302d29",
      metal = "#79766b";
    const floor = box(
      root,
      dark ? "#25231e" : "#eee8dc",
      [0, -0.06, 0.3],
      [5.8, 0.1, 4.5],
    );
    sphere(root, "#4c4c45", [0, 0.91, -0.08], [0.49, 0.12, 0.42]);
    sphere(root, "#4c4c45", [0, 1.39, -0.32], [0.48, 0.53, 0.1]);
    limb(root, metal, [0, 0.1, -0.05], [0, 0.86, -0.05], 0.055);
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5,
        b: Vec3 = [Math.cos(a) * 0.5, 0.07, Math.sin(a) * 0.5 - 0.05];
      limb(root, metal, [0, 0.14, -0.05], b, 0.025);
      sphere(root, ink, [b[0], 0.05, b[2]], [0.06, 0.04, 0.06]);
    }
    for (const side of [-1, 1]) {
      limb(
        root,
        "#283537",
        [side * 0.19, 0.98, 0],
        [side * 0.26, 0.73, 0.58],
        0.16,
      );
      sphere(root, "#283537", [side * 0.26, 0.73, 0.58], [0.145, 0.15, 0.15]);
      limb(
        root,
        "#283537",
        [side * 0.26, 0.71, 0.58],
        [side * 0.27, 0.16, 0.77],
        0.12,
      );
      sphere(root, ink, [side * 0.27, 0.1, 0.88], [0.13, 0.09, 0.25]);
    }
    const body = group(root);
    sphere(body, suit, [0, 1.48, -0.015], [0.44, 0.54, 0.25]);
    box(body, suit, [0, 1.15, 0], [0.67, 0.24, 0.38]);
    sphere(body, shirt, [0, 1.64, 0.275], [0.135, 0.32, 0.025]);
    for (const side of [-1, 1]) {
      box(body, lapel, [side * 0.15, 1.74, 0.32], [0.13, 0.37, 0.045]).r[2] =
        side * -0.28;
      box(body, shirt, [side * 0.07, 1.91, 0.325], [0.09, 0.12, 0.035]).r[2] =
        side * -0.4;
      sphere(body, suit, [side * 0.375, 1.82, 0], [0.145, 0.16, 0.16]);
      limb(
        body,
        suit,
        [side * 0.405, 1.81, 0],
        [side * 0.54, 1.39, 0.39],
        0.125,
      );
      limb(
        body,
        suit,
        [side * 0.54, 1.39, 0.39],
        [side * 0.38, 1.38, 0.77],
        0.115,
      );
      limb(
        body,
        shirt,
        [side * 0.38, 1.38, 0.74],
        [side * 0.36, 1.38, 0.83],
        0.09,
      );
      sphere(body, skin, [side * 0.34, 1.355, 0.9], [0.095, 0.045, 0.13]);
      for (let f = 0; f < 4; f++)
        sphere(
          body,
          skin,
          [side * 0.34 + (f - 1.5) * 0.036, 1.35, 1.015],
          [0.019, 0.026, 0.075 - Math.abs(f - 1.5) * 0.009],
        );
      sphere(
        body,
        shade,
        [side * 0.24, 1.36, 0.93],
        [0.032, 0.03, 0.065],
      ).r[1] = side * -0.45;
    }
    for (let i = 0; i < 2; i++)
      sphere(body, ink, [0.09, 1.47 - i * 0.16, 0.24], [0.021, 0.021, 0.013]);
    limb(body, shade, [0, 1.89, 0], [0, 2.09, 0], 0.12);
    const head = group(body, [0, 2.29, 0]);
    sphere(head, skin, [0, 0.055, 0], [faceWidth, 0.335, 0.263]);
    for (const side of [-1, 1])
      sphere(
        head,
        shade,
        [side * (faceWidth - 0.001), 0.015, 0],
        [0.051, 0.082, 0.045],
      );
    sphere(head, skin, [0, 0.005, 0.267], [0.054, 0.09, 0.061]);
    sphere(head, shade, [0, -0.045, 0.292], [0.058, 0.033, 0.037]);
    const jaw = group(head, [0, -0.08, -0.045]);
    sphere(jaw, skin, [0, -0.077, 0.052], [faceWidth * 0.81, 0.135, 0.216]);
    const mouth = sphere(
      head,
      "#402a28",
      [0, -0.12, 0.259],
      [0.108, 0.011, 0.016],
    );
    sphere(head, "#8f5144", [0, -0.111, 0.269], [0.109, 0.012, 0.012]);
    sphere(jaw, "#8f5144", [0, -0.058, 0.307], [0.101, 0.014, 0.013]);
    const eyes: Part[] = [];
    for (const side of [-1, 1]) {
      const eye = group(head, [side * 0.116, 0.09, 0.239]);
      eyes.push(eye);
      sphere(eye, "#f0e9df", [0, 0, 0], [0.071, 0.034, 0.025]);
      sphere(eye, "#674931", [-side * 0.006, 0, 0.023], [0.024, 0.027, 0.009]);
      sphere(eye, "#28231f", [-side * 0.006, 0, 0.031], [0.011, 0.016, 0.004]);
      sphere(
        eye,
        "#fffdf8",
        [-side * 0.012, 0.01, 0.035],
        [0.005, 0.006, 0.003],
      );
      sphere(
        head,
        hair,
        [side * 0.115, 0.155, 0.24],
        [0.074, 0.016, 0.02],
      ).r[2] = side * -0.065;
    }
    part(
      head,
      "cap",
      hair,
      [0, 0.095, -0.015],
      [faceWidth + 0.012, 0.3, 0.271],
    );
    if (hairstyle === "cropped") {
      for (let row = 0; row < 3; row++)
        for (let column = 0; column < 5; column++) {
          const x = (column - 2) * 0.095;
          sphere(
            head,
            hair,
            [
              x,
              0.29 + Math.sqrt(Math.max(0, 0.04 - x * x)) * 0.25,
              (row - 1) * 0.11,
            ],
            [0.065, 0.057, 0.069],
          );
        }
      for (const side of [-1, 1])
        sphere(
          head,
          hair,
          [side * (faceWidth - 0.01), 0.12, -0.04],
          [0.03, 0.115, 0.15],
        );
    } else {
      sphere(head, hair, [-0.17, 0.21, 0.12], [0.16, 0.13, 0.17]).r[2] = -0.28;
      sphere(head, hair, [0.092, 0.27, 0.09], [0.185, 0.11, 0.19]).r[2] = 0.15;
      if (hairstyle === "bob") {
        for (const side of [-1, 1])
          sphere(
            head,
            hair,
            [side * (faceWidth - 0.01), -0.005, -0.055],
            [0.075, 0.29, 0.18],
          );
        sphere(head, hair, [0, -0.08, -0.235], [0.27, 0.28, 0.095]);
      } else {
        sphere(head, hair, [0, 0.19, -0.285], [0.18, 0.17, 0.15]);
        for (const side of [-1, 1])
          sphere(
            head,
            hair,
            [side * (faceWidth - 0.02), 0.1, -0.035],
            [0.045, 0.17, 0.17],
          );
      }
    }
    box(root, "#b49975", [0, 1.285, 0.85], [2.55, 0.1, 1.1]);
    for (const side of [-1, 1]) {
      box(root, metal, [side * 1.08, 0.62, 0.48], [0.075, 1.24, 0.07]);
      box(root, metal, [side * 1.08, 0.62, 1.23], [0.075, 1.24, 0.07]);
    }
    const notebook = group(root, [0.48, 1.343, 0.97]);
    notebook.r[1] = -0.18;
    box(notebook, "#f3eee3", [0, 0, 0], [0.5, 0.012, 0.38]);
    box(notebook, ink, [-0.19, 0.008, 0], [0.006, 0.005, 0.35]);
    for (let i = 0; i < 5; i++)
      box(
        notebook,
        metal,
        [0.025, 0.009, -0.12 + i * 0.055],
        [0.32, 0.003, 0.003],
      );
    limb(root, ink, [0.9, 1.345, 0.78], [1.01, 1.345, 1.12], 0.014);
    // Webcam composition: head and chest fill the call tile; legs stay below its view.
    const view = lookAt([0.42, 2.17, 2.55], [0, 2.04, 0.06]);
    let viewProjection = multiply(perspective(1), view),
      background = color(dark ? "#25231e" : "#eee8dc"),
      lastFrame = 0;
    function visit(node: Part, parent: Matrix) {
      const world = multiply(parent, transform(node));
      if (node.shape) {
        const mesh = meshes[node.shape];
        gl.bindVertexArray(mesh.vao);
        gl.uniformMatrix4fv(model, false, world);
        gl.uniform3fv(tint, node.color);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      }
      node.children.forEach((child) => visit(child, world));
    }
    function draw(now: number) {
      frame = null;
      if (disposed || lost || !visible.current) return;
      if (
        now - lastFrame < (reduced.current ? 90 : 40) &&
        sync.current.speaking
      ) {
        frame = requestAnimationFrame(draw);
        return;
      }
      lastFrame = now;
      const speech = sync.current;
      if (speech.speaking) {
        const elapsed = (now - speech.startedAt) / 1000,
          pulse = Math.exp(-Math.max(0, now - speech.boundaryAt) / 180),
          a =
            (0.24 + 0.76 * Math.abs(Math.sin(elapsed * 10.5))) *
            (0.65 + pulse * 0.35);
        jaw.r[0] = a * (reduced.current ? 0.075 : 0.18);
        mouth.s[1] = 0.011 + a * (reduced.current ? 0.017 : 0.033);
        head.r = [
          reduced.current ? 0 : Math.sin(elapsed * 1.4) * 0.022,
          reduced.current ? 0 : Math.sin(elapsed * 0.8) * 0.045,
          0,
        ];
        body.r[2] = reduced.current ? 0 : Math.sin(elapsed * 0.65) * 0.005;
        const blink = elapsed % 4.6;
        eyes.forEach(
          (eye) =>
            (eye.s[1] =
              !reduced.current && blink > 4.38
                ? Math.max(0.1, Math.abs(blink - 4.49) / 0.11)
                : 1),
        );
      } else {
        jaw.r[0] = 0;
        mouth.s[1] = 0.011;
        head.r = [0, 0, 0];
        body.r[2] = 0;
        eyes.forEach((eye) => (eye.s[1] = 1));
      }
      // Diagnostics reflect the exact pose sent to the GPU in this draw, not UI state.
      canvas.dataset.speaking = String(speech.speaking);
      canvas.dataset.mouthOpen = mouth.s[1].toFixed(4);
      gl.clearColor(...background, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniformMatrix4fv(vp, false, viewProjection);
      visit(root, identity());
      if (speech.speaking) frame = requestAnimationFrame(draw);
    }
    function refresh() {
      cancel();
      if (!disposed && !lost && visible.current) {
        lastFrame = 0;
        draw(performance.now());
      }
    }
    const resize = () => {
      if (disposed || lost) return;
      const width = Math.max(1, host.clientWidth),
        height = Math.max(1, host.clientHeight),
        dpr = Math.min(window.devicePixelRatio || 1, 1.6);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      viewProjection = multiply(perspective(width / height), view);
      refresh();
    };
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(host);
    window.addEventListener("resize", resize);
    const contextLost = () => {
      lost = true;
      cancel();
      canvas.removeAttribute("data-renderer");
      onLost?.();
    };
    canvas.addEventListener("webglcontextlost", contextLost);
    canvas.dataset.renderer = "webgl2";
    canvas.dataset.persona = persona.id;
    canvas.dataset.framing = "head-and-chest";
    host.appendChild(canvas);
    resize();
    return {
      refresh,
      theme(isDark) {
        background = color(isDark ? "#25231e" : "#eee8dc");
        floor.color = background;
        refresh();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        observer?.disconnect();
        window.removeEventListener("resize", resize);
        canvas.removeEventListener("webglcontextlost", contextLost);
        release();
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        canvas.remove();
      },
    };
  } catch (error) {
    release();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
    throw error;
  }
}
