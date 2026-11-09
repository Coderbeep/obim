export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

const WHEEL_STEP_PIXELS = 40;
const WHEEL_STEP_RATIO = 1.1;
const WHEEL_LINE_HEIGHT_PIXELS = 16;
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

export const clampZoom = (value: number, minimum = MIN_ZOOM) => {
  const lowerBound = Math.min(MIN_ZOOM, minimum);
  if (!Number.isFinite(value)) return lowerBound;
  return Math.max(lowerBound, Math.min(MAX_ZOOM, value));
};

export const computeFitScale = (
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
) => {
  if (!(naturalWidth > 0) || !(naturalHeight > 0) || !(viewportWidth > 0) || !(viewportHeight > 0)) {
    return 1;
  }
  return Math.min(1, viewportWidth / naturalWidth, viewportHeight / naturalHeight);
};

export const wheelZoomFactor = (deltaY: number, deltaMode: number, viewportHeight: number) => {
  if (!Number.isFinite(deltaY)) return 1;
  const pixels =
    deltaMode === DOM_DELTA_LINE
      ? deltaY * WHEEL_LINE_HEIGHT_PIXELS
      : deltaMode === DOM_DELTA_PAGE
        ? deltaY * Math.max(1, viewportHeight)
        : deltaY;
  const bounded = Math.max(-WHEEL_STEP_PIXELS, Math.min(WHEEL_STEP_PIXELS, pixels));
  return WHEEL_STEP_RATIO ** (-bounded / WHEEL_STEP_PIXELS);
};
