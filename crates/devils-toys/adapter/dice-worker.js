export class DicePhysicsError extends Error {}
export async function simulate(dice, fixed) {
  try {
    return await deferWork("simulate", { dice, fixed });
  } catch (error) {
    throw new DicePhysicsError(error.message);
  }
}
