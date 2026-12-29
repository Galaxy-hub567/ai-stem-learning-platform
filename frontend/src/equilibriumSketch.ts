// Normalized heights for a qualitative sketch, not a kinetic law or yield estimate.
export function equilibriumSketch(pressureMpa: number) {
  const initial = 0.44
  const ratio = pressureMpa / 20
  const forward = initial * ratio ** 0.72
  const reverse = initial * ratio ** 0.38
  const final = (forward + reverse) / 2
  const direction = ratio > 1 ? 'forward' : ratio < 1 ? 'reverse' : 'none'
  return { initial, forward, reverse, final, direction }
}

// A horizontal tangent at the end joins the new equilibrium without overshoot.
export function approachEquilibrium(start: number, end: number, progress: number) {
  return end + (start - end) * (1 - progress) ** 2
}
