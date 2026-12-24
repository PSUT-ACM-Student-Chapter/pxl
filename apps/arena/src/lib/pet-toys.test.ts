import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampThrowVelocity,
  createSnowflakes,
  matchSecretCodeBuffer,
  pickTargetSnowflake,
  stepBallPhysics,
  stepPendulum,
  stepPetChase,
  stepSnowflakesInPlace,
} from "./pet-toys";

describe("Interactive pet toy physics & secret codes", () => {
  it("applies gravity, bounces off walls and floor with damping, and slows via friction", () => {
    const start = { x: 5, y: 100, vx: -200, vy: 0, radius: 16, kind: "yarn" as const, rotation: 0 };
    const afterWall = stepBallPhysics(start, 0.02, { width: 800, height: 600 });
    assert.equal(afterWall.x, 16);
    assert.ok(afterWall.vx > 0, "should bounce off left wall");
    assert.ok(afterWall.vy > 0, "gravity should pull downward");

    // Floor bounce
    const nearFloor = { x: 200, y: 580, vx: 120, vy: 300, radius: 16, kind: "bell_ball" as const, rotation: 0 };
    const bounced = stepBallPhysics(nearFloor, 0.03, { width: 800, height: 600, floorOffset: 12 });
    assert.equal(bounced.y, 600 - 12 - 16);
    assert.ok(bounced.vy < 0, "should bounce upward off floor");
    assert.ok(bounced.vx < 120, "floor friction should slow horizontal roll");
  });

  it("clamps excessive throw velocities and sways feather wand pendulum", () => {
    const clamped = clampThrowVelocity(3000, 4000);
    assert.ok(Math.hypot(clamped.vx, clamped.vy) <= 1401);

    const swayed = stepPendulum(0, 0, 500, 0.03);
    assert.notEqual(swayed.angle, 0);
  });

  it("detects secret ICPC and 2018 keyboard sequences", () => {
    assert.equal(matchSecretCodeBuffer("helloicpc"), "icpc");
    assert.equal(matchSecretCodeBuffer("ICPC"), "icpc");
    assert.equal(matchSecretCodeBuffer("beijing2018"), "2018");
    assert.equal(matchSecretCodeBuffer("hello world"), null);
  });

  it("uses hysteresis and direction-flip cooldown for jitter-free pet chasing", () => {
    const base = { x: 200, vx: 0, dir: 1 as const, chasing: false, staring: false, lastFlipAt: 0 };
    // Inside start deadzone (center=230, target=260 -> dx=30 < 46): stays calm without twitching
    const calm = stepPetChase(base, { targetX: 260, spriteWidth: 60, viewportWidth: 1000, dt: 0.016, nowMs: 1000 });
    assert.equal(calm.chasing, false);
    assert.equal(calm.vx, 0);

    // Far target: accelerates smoothly toward target
    const chase = stepPetChase(base, { targetX: 500, spriteWidth: 60, viewportWidth: 1000, dt: 0.016, nowMs: 1000 });
    assert.equal(chase.chasing, true);
    assert.ok(chase.vx > 0 && chase.x > base.x);

    // Rapid flip blocked within 200ms cooldown
    const flipped = stepPetChase(
      { ...chase, lastFlipAt: 1000 },
      { targetX: 50, spriteWidth: 60, viewportWidth: 1000, dt: 0.016, nowMs: 1050 },
    );
    assert.equal(flipped.dir, 1, "should not flip direction during 200ms cooldown");

    // Flip allowed after cooldown passes
    const afterCooldown = stepPetChase(
      { ...chase, lastFlipAt: 1000 },
      { targetX: 50, spriteWidth: 60, viewportWidth: 1000, dt: 0.016, nowMs: 1250 },
    );
    assert.equal(afterCooldown.dir, -1);

    // Stationary laser puts pet into staring mode
    const staring = stepPetChase(chase, {
      targetX: 500,
      spriteWidth: 60,
      viewportWidth: 1000,
      dt: 0.016,
      nowMs: 1500,
      laserStill: true,
    });
    assert.equal(staring.staring, true);
    assert.equal(staring.chasing, false);
  });

  it("advances falling snowflakes in-place, wraps/clamps, recycles landed flakes, and picks the lowest reachable target", () => {
    const flakes = createSnowflakes(6, 1000, 600, () => 0.4);
    assert.equal(flakes.length, 6);

    const startY = flakes[0].y;
    stepSnowflakesInPlace(flakes, 0.04, { width: 1000, height: 600, floorOffset: 18 }, 1.0, () => 0.5);
    assert.ok(flakes[0].y > startY, "snowflakes should drift downward");

    // Large dt is clamped to 0.05s
    const hugeDtFlake = [{ ...flakes[0], y: 100, vy: 100 }];
    stepSnowflakesInPlace(hugeDtFlake, 5.0, { width: 1000, height: 600, floorOffset: 18 }, 0, () => 0.5);
    assert.equal(hugeDtFlake[0].y, 105, "dt should clamp to 0.05s");

    // Horizontal wrap-around at left edge
    const edgeFlake = [{ ...flakes[0], x: 10, y: 100, swayAmp: 0 }];
    stepSnowflakesInPlace(edgeFlake, 0.04, { width: 1000, height: 600, floorOffset: 18 }, 0, () => 0.5);
    assert.equal(edgeFlake[0].x, 980, "flake past left edge should wrap to right side");

    // Floor recycling
    const landed = [{ ...flakes[0], y: 590 }];
    stepSnowflakesInPlace(landed, 0.04, { width: 1000, height: 600, floorOffset: 18 }, 1.0, () => 0.5);
    assert.ok(landed[0].y < 0, "landed snowflake should recycle above the top edge");

    const target = pickTargetSnowflake(
      [
        { ...flakes[0], id: 1, x: 200, y: 100 },
        { ...flakes[0], id: 2, x: 400, y: 420 },
        { ...flakes[0], id: 3, x: 960, y: 500 }, // excluded: behind corner Petting Zoo button
      ],
      600,
      1000,
    );
    assert.equal(target?.id, 2);
  });
});
