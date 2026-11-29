/** Compute the Core track effect of one loss, including overflow and crossed boxes. */
export function coreGritLoss(before: number, adrenaline: number, loss: number) {
  const after = Math.min(12, before + loss);
  const crossedBadBox = before < 8 && after >= 8;
  const crossedHotBox = before < 12 && after === 12;
  const adrenalineAfter = crossedHotBox ? Math.min(6, adrenaline + 2) : adrenaline;
  return {
    before,
    after,
    crossedBadBox,
    crossedHotBox,
    adrenalineAfter,
    adrenalineGained: adrenalineAfter - adrenaline,
    rouletteRequired: before === 12 && loss > 0
  };
}
