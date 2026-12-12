/** Visual steering only. Road-wheel angles and chassis forces are read-only. */
export function steeringDisplayAngle(frontAngle: number, speed: number) {
  const kmh = Math.abs(Number.isFinite(speed) ? speed : 0) * 3.6;
  const u = Math.min(1, Math.max(0, (kmh - 12) / 123));
  const cruise = u * u * (3 - 2 * u);
  const gain = 2.18 - 0.74 * cruise;
  const lock = ((65 - 33 * cruise) * Math.PI) / 180;
  const road =
    Math.abs(frontAngle) < 0.00035 || !Number.isFinite(frontAngle)
      ? 0
      : frontAngle;
  return Math.max(-lock, Math.min(lock, -road * gain));
}

export function followDisplayAngle(angle: number, goal: number, dt: number) {
  const returning = Math.abs(goal) < Math.abs(angle) || goal * angle < 0;
  const rate = returning ? 13.5 : 10.5;
  const step = (goal - angle) * (1 - Math.exp(-rate * dt));
  const limit = (((returning ? 315 : 255) * Math.PI) / 180) * dt;
  const next = angle + Math.max(-limit, Math.min(limit, step));
  return goal === 0 && Math.abs(next) < 0.0003 ? 0 : next;
}
