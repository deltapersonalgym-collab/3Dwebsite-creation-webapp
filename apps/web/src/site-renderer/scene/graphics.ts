/** Drawn by the processor instead of a graphics chip: slow, so the engine leaves out detail. */
export function drawsInSoftware(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

/** Overrides the level of detail, for tests and for pictures made by scripts. */
export const forcedQuality = (): string | undefined =>
  document.documentElement.dataset.voxigonQuality;

type Graphics = 'none' | 'processor' | 'chip';
let known: Graphics | undefined;

/** What draws 3D here. Asked once per page: browsers keep only so many contexts. */
export function graphics(): Graphics {
  return (known ??= look());
}

function look(): Graphics {
  try {
    const canvas = document.createElement('canvas');
    const quick = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    const gl = quick ?? canvas.getContext('webgl2');
    if (!gl) return 'none';
    const found = quick && !drawsInSoftware(gl) ? 'chip' : 'processor';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return found;
  } catch {
    return 'none';
  }
}

const ASKED = 'voxigon-3d';
let asked = false;

/** Somebody wants the 3D although this device is slow with it. Holds for the pages of this tab. */
export function askFor3d() {
  asked = true;
  try {
    sessionStorage.setItem(ASKED, 'on');
  } catch {
    // Storage is blocked: it holds for this page
  }
}

/**
 * Whether a scene that has a picture may start its 3D by itself. Without a graphics chip it would make
 * the whole page stutter, and with data saving on it costs more than the picture.
 */
export function startsByItself(): boolean {
  if (forcedQuality() || asked) return true;
  try {
    if (sessionStorage.getItem(ASKED)) return true;
  } catch {
    // Storage is blocked
  }
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return !connection?.saveData && graphics() === 'chip';
}
