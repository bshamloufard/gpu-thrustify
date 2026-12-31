type Size = { width: number; height: number };
export type Uniforms = Record<string, number | number[] | { texture: WebGLTexture }>;

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec2 corner;
out vec2 uv;

void main() {
  uv = corner;
  gl_Position = vec4(corner * 2. - 1., 0., 1.);
}`;

export function createContext(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    // A software rasterizer would starve the flight loop.
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl?.getExtension("EXT_color_buffer_float")) throw new Error("No float targets");
  // One triangle covers every target. Firefox on a Mac is slow without a real vertex array.
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return gl;
}

export class Program {
  private readonly program: WebGLProgram;
  private readonly uniforms: { name: string; type: number; location: WebGLUniformLocation }[] = [];

  constructor(
    private readonly gl: WebGL2RenderingContext,
    fragmentShader: string,
  ) {
    this.program = gl.createProgram();
    this.attach(gl.VERTEX_SHADER, VERTEX_SHADER);
    this.attach(gl.FRAGMENT_SHADER, fragmentShader);
    gl.linkProgram(this.program);
    const count = gl.getProgramParameter(this.program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const { name, type } = gl.getActiveUniform(this.program, i)!;
      const location = gl.getUniformLocation(this.program, name)!;
      this.uniforms.push({ name: name.replace("[0]", ""), type, location });
    }
  }

  run(values: Uniforms) {
    const { gl } = this;
    let textureUnit = 0;
    gl.useProgram(this.program);
    for (const { name, type, location } of this.uniforms) {
      const value = values[name];
      if (typeof value === "number") {
        this.setNumbers(type, location, [value]);
      } else if (Array.isArray(value)) {
        this.setNumbers(type, location, value);
      } else {
        gl.activeTexture(gl.TEXTURE0 + textureUnit);
        gl.bindTexture(gl.TEXTURE_2D, value.texture);
        gl.uniform1i(location, textureUnit++);
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private attach(type: number, source: string) {
    const { gl } = this;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed");
    gl.attachShader(this.program, shader);
  }

  private setNumbers(type: number, location: WebGLUniformLocation, numbers: number[]) {
    const { gl } = this;
    // WebGL refuses an empty list.
    if (!numbers.length) return;
    if (type === gl.INT) gl.uniform1iv(location, numbers);
    if (type === gl.FLOAT) gl.uniform1fv(location, numbers);
    if (type === gl.FLOAT_VEC2) gl.uniform2fv(location, numbers);
    if (type === gl.FLOAT_VEC3) gl.uniform3fv(location, numbers);
    if (type === gl.FLOAT_VEC4) gl.uniform4fv(location, numbers);
  }
}

export class Target {
  constructor(
    protected readonly gl: WebGL2RenderingContext,
    private readonly size: Size,
    protected readonly framebuffer: WebGLFramebuffer | null = null,
  ) {}

  draw(program: Program, uniforms: Uniforms) {
    this.bind();
    this.gl.viewport(0, 0, this.size.width, this.size.height);
    program.run(uniforms);
  }

  clear() {
    this.bind();
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  protected bind() {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.framebuffer);
  }
}

export class TextureTarget extends Target {
  readonly texture: WebGLTexture;

  constructor(gl: WebGL2RenderingContext, size: Size, format: number = gl.RGBA16F) {
    super(gl, size, gl.createFramebuffer());
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, size.width, size.height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.bind();
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
  }

  delete() {
    this.gl.deleteTexture(this.texture);
    this.gl.deleteFramebuffer(this.framebuffer);
  }
}

/** Two targets that take turns, so that a program can read what it replaces. */
export class SwapTarget {
  private front: TextureTarget;
  private back: TextureTarget;

  constructor(gl: WebGL2RenderingContext, size: Size) {
    this.front = new TextureTarget(gl, size);
    this.back = new TextureTarget(gl, size);
  }

  get texture() {
    return this.front.texture;
  }

  draw(program: Program, uniforms: Uniforms) {
    this.back.draw(program, uniforms);
    [this.front, this.back] = [this.back, this.front];
  }

  clear() {
    this.front.clear();
    this.back.clear();
  }

  delete() {
    this.front.delete();
    this.back.delete();
  }
}
