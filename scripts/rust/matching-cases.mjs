// A server chooses fresh random faces for each request. Re-evaluate the exact
// faces it returned through the original rules, including the kept subset.
import assert from "node:assert/strict";
import {
  evaluateMatchingPool,
  keepMatchedDice,
  matchingRollMoves,
  resolveMatchingRoll
} from "../../server/src/dice.ts";
import { assessCoreDifficulty } from "../../shared/src/index.ts";

export const hero = (id, extra = {}) => ({
  id,
  attribute: "nerves",
  skill: "shoot",
  modifier: 0,
  reckless: false,
  ...extra
});
export const order = (id, attributes = {}, other = {}) => ({
  matchingPool: { turn: "action", hero: hero(id, attributes), ...other }
});
export function table(ctx) {
  const { get, post, prefix, player } = ctx;
  const roll = prefix + "/rolls";
  const pending = async (u = player) => (await get(roll + "/pending", u)).rolls;
  const send = (b, status = 201, u = player) => post(roll, b, status, u);
  const keep = (value, b = {}, status = 200, u = player) =>
    post(roll + "/keep", { token: value.matchingProgress?.nextToken ?? value, ...b }, status, u);
  const protect = (value, b = {}, status = 200, u = player) =>
    post(roll + "/protection", { token: value.matchingProgress?.nextToken ?? value, ...b }, status, u);
  const panel = (u = player) => get(roll + "/core-hero", u);
  return { roll, pending, send, keep, protect, panel };
}
export function verify(v, count, prior, follow) {
  const { roll, matchingProgress: p, diceAnimations } = v;
  assert(p?.nextToken, "Expected a matching decision");
  assert(p.expiresAt > Date.now() && p.expiresAt <= Date.now() + 181000);
  const kept = prior ? keepMatchedDice(prior.matchingProgress.pool, prior.roll.matchingPool) : [];
  const pool = [...kept, ...roll.rolls];
  assert.deepEqual(p.pool, pool);
  assert.equal(pool.length, count, "Wrong dice pool");
  assert(roll.rolls.every((n) => n >= 1 && n <= 6));
  assert.equal(
    roll.total,
    roll.rolls.reduce((a, b) => a + b, 0)
  );
  const expected = prior
    ? resolveMatchingRoll(prior.roll.matchingPool, pool, follow.move, follow.riskFace)
    : evaluateMatchingPool(pool);
  assert.deepEqual(roll.matchingPool, JSON.parse(JSON.stringify(expected)));
  for (const [k, val] of Object.entries(expected)) assert.deepEqual(p[k], val);
  assert.deepEqual(p.moves, matchingRollMoves(pool, expected, follow?.move, expected.improved));
  if (p.assessment) assert.deepEqual(p.assessment, assessCoreDifficulty(expected, p.assessment.difficulty));
  if (diceAnimations.length) {
    const animation = diceAnimations[0];
    assert.deepEqual(
      animation.dice.map((d) => d.value),
      pool
    );
    assert(animation.physics.frames.length);
    assert(animation.physics.frames.every((f) => f.length === 7 * pool.length));
    if (prior) {
      const before = prior.diceAnimations[0];
      assert.equal(animation.continues, before.id);
      const poses = before.dice.flatMap((die, i) =>
        prior.matchingProgress.successes.some((s) => s.face === die.value)
          ? before.physics.frames.at(-1).slice(i * 7, i * 7 + 7)
          : []
      );
      for (const frame of animation.physics.frames) assert.deepEqual(frame.slice(0, poses.length), poses);
    }
  }
  return p;
}
