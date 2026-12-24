// Pure 2D arcade physics, pendulum sway, secret keyboard sequence detection,
// and localStorage helpers for PXL's interactive pet toys & cursor tools.

export type ToyToolMode = "none" | "ball" | "laser" | "wand";
export type BallKind = "yarn" | "bell_ball";
export type VerdictKind = "AC" | "WA" | "TLE" | "RE";

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  kind: BallKind;
  rotation: number;
}

export interface PhysicsBounds {
  width: number;
  height: number;
  floorOffset?: number;
}

export interface ToyBroadcast {
  mode: ToyToolMode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** True when the laser dot has been stationary for >= 2 seconds. */
  laserStill?: boolean;
  active: boolean;
}

export const PET_TOY_STATE_EVENT = "pxl:pet-toy-state";
export const PET_BAT_BALL_EVENT = "pxl:pet-bat-ball";
export const PET_SNACK_EVENT = "pxl:pet-snack";
export const PET_TOYS_PREF_KEY = "pxl-pet-toys-prefs";
export const CATS_SKIP_CONFIRM_DAY_KEY = "pxl-cats-skip-confirm-day";

export const GRAVITY_PX_S2 = 1280;
export const RESTITUTION = 0.66;
export const FLOOR_FRICTION = 0.94;
export const MAX_THROW_SPEED = 1400;

/** Advance throwable ball physics by dt seconds within viewport bounds. */
export function stepBallPhysics(ball: BallState, dt: number, bounds: PhysicsBounds): BallState {
  const clampedDt = Math.min(0.05, Math.max(0, dt));
  const r = ball.radius;
  const floorY = Math.max(r * 2, bounds.height - (bounds.floorOffset ?? 12) - r);

  let vx = ball.vx;
  let vy = ball.vy + GRAVITY_PX_S2 * clampedDt;
  let x = ball.x + vx * clampedDt;
  let y = ball.y + vy * clampedDt;

  // Left & right walls
  if (x < r) {
    x = r;
    vx = Math.abs(vx) * RESTITUTION;
  } else if (x > bounds.width - r) {
    x = bounds.width - r;
    vx = -Math.abs(vx) * RESTITUTION;
  }

  // Ceiling
  if (y < r) {
    y = r;
    vy = Math.abs(vy) * RESTITUTION;
  }

  // Floor bounce + rolling friction
  if (y >= floorY) {
    y = floorY;
    if (Math.abs(vy) > 55) {
      vy = -Math.abs(vy) * RESTITUTION;
    } else {
      vy = 0;
    }
    vx *= Math.pow(FLOOR_FRICTION, clampedDt * 60);
    if (Math.abs(vx) < 6) vx = 0;
  }

  const rotation = (ball.rotation + (vx * clampedDt) / Math.max(1, r) * (180 / Math.PI)) % 360;
  return { ...ball, x, y, vx, vy, rotation };
}

/** Clamp pointer-release throw velocity to a playful arcade range. */
export function clampThrowVelocity(vx: number, vy: number): { vx: number; vy: number } {
  const speed = Math.hypot(vx, vy);
  if (speed <= MAX_THROW_SPEED || speed === 0) return { vx, vy };
  const scale = MAX_THROW_SPEED / speed;
  return { vx: vx * scale, vy: vy * scale };
}

/** Damped pendulum sway for the feather wand's dangling feathers. */
export function stepPendulum(
  angle: number,
  angularVel: number,
  cursorVx: number,
  dt: number,
): { angle: number; angularVel: number } {
  const clampedDt = Math.min(0.05, Math.max(0, dt));
  const stiffness = 28;
  const damping = 6.5;
  const drive = Math.max(-18, Math.min(18, -cursorVx * 0.015));
  const acc = -stiffness * angle - damping * angularVel + drive;
  const nextVel = angularVel + acc * clampedDt;
  const nextAngle = Math.max(-0.95, Math.min(0.95, angle + nextVel * clampedDt));
  return { angle: nextAngle, angularVel: nextVel };
}

/** Detects secret keyboard sequences ("icpc" or "2018") in a rolling character buffer. */
export function matchSecretCodeBuffer(buffer: string): "icpc" | "2018" | null {
  const lower = buffer.toLowerCase();
  if (lower.endsWith("icpc")) return "icpc";
  if (lower.endsWith("2018")) return "2018";
  return null;
}

/** Local YYYY-MM-DD key for "Don't ask again today" confirmation skip. */
export function localDayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shouldSkipDisableConfirm(now = new Date()): boolean {
  try {
    return window.localStorage.getItem(CATS_SKIP_CONFIRM_DAY_KEY) === localDayKey(now);
  } catch {
    return false;
  }
}

export function markSkipDisableConfirmToday(now = new Date()): void {
  try {
    window.localStorage.setItem(CATS_SKIP_CONFIRM_DAY_KEY, localDayKey(now));
  } catch {
    // Ignore storage errors.
  }
}

export interface PetMotionState {
  x: number;
  vx: number;
  dir: 1 | -1;
  chasing: boolean;
  staring: boolean;
  lastFlipAt: number;
}

export interface PetChaseInput {
  targetX: number;
  spriteWidth: number;
  viewportWidth: number;
  dt: number;
  nowMs: number;
  maxSpeed?: number;
  laserStill?: boolean;
}

const CHASE_START_DIST = 46;
const CHASE_STOP_DIST = 22;
const FLIP_DEADZONE_PX = 18;
const FLIP_COOLDOWN_MS = 200;

/**
 * Smooth, jitter-free horizontal pet locomotion with chase deadzone hysteresis,
 * ease-out braking, and direction-flip cooldown so sprites never strobe or snap.
 */
export function stepPetChase(state: PetMotionState, input: PetChaseInput): PetMotionState {
  const dt = Math.min(0.05, Math.max(0, input.dt));
  const maxSpeed = input.maxSpeed ?? 210;
  const maxX = Math.max(8, input.viewportWidth - input.spriteWidth - 8);
  const clampedTarget = Math.max(8 + input.spriteWidth / 2, Math.min(maxX + input.spriteWidth / 2, input.targetX));
  const centerX = state.x + input.spriteWidth / 2;
  const dx = clampedTarget - centerX;
  const absDx = Math.abs(dx);

  let dir = state.dir;
  let lastFlipAt = state.lastFlipAt;
  const desiredDir: 1 | -1 = dx >= 0 ? 1 : -1;
  if (desiredDir !== dir && absDx >= FLIP_DEADZONE_PX && input.nowMs - lastFlipAt >= FLIP_COOLDOWN_MS) {
    dir = desiredDir;
    lastFlipAt = input.nowMs;
  }

  if (input.laserStill && absDx > 32) {
    let vx = state.vx * Math.pow(0.78, dt * 60);
    if (Math.abs(vx) < 4) vx = 0;
    const x = Math.max(8, Math.min(maxX, state.x + vx * dt));
    return { x, vx, dir, chasing: false, staring: true, lastFlipAt };
  }

  const chasing = state.chasing ? absDx > CHASE_STOP_DIST : absDx >= CHASE_START_DIST;

  let vx = state.vx;
  if (chasing) {
    const targetSpeed = Math.min(maxSpeed, Math.max(68, absDx * 2.4));
    const desiredVx = (dx >= 0 ? 1 : -1) * targetSpeed;
    vx += (desiredVx - vx) * Math.min(1, dt * 11);
  } else {
    vx *= Math.pow(0.78, dt * 60);
    if (Math.abs(vx) < 4) vx = 0;
  }

  let x = state.x + vx * dt;
  if (x <= 8) {
    x = 8;
    if (vx < 0) vx = 0;
  } else if (x >= maxX) {
    x = maxX;
    if (vx > 0) vx = 0;
  }

  return { x, vx, dir, chasing, staring: false, lastFlipAt };
}

