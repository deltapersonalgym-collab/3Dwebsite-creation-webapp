/** Drawn by the processor instead of a graphics chip: slow, so the engine leaves out detail. */
export function drawsInSoftware(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

/** Overrides the level of detail, for tests and for pictures made by scripts. */
export const forcedQuality = (): string | undefined =>
  document.documentElement.dataset.voxigonQuality;
