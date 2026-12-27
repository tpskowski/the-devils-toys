// Only used to check a creation step's expression during installation.
export function rollDice(input) {
  const error = validateDice(input);
  if (error) throw new Error(error);
}
