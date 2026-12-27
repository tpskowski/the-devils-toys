export class DicePhysicsError extends Error {}
export async function simulate(dice, fixed) {
  try {
    return native("simulate", { dice, fixed });
  } catch (error) {
    throw new DicePhysicsError(error.message);
  }
}
