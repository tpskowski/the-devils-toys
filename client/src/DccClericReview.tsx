export const clericPowers = [
  {
    key: "layOnHands",
    heading: "Cleric · page 30",
    name: "Lay on hands",
    entry: /^Lay on hands:[ \t]*([\s\S]*?)(?=^Divine aid:)/im
  },
  {
    key: "turnUnholy",
    heading: "Turning unholy",
    name: "Turn unholy",
    entry: /^#### TURNING UNHOLY[ \t]*\r?\n([\s\S]*?)(?=^### Combat · page 98|^#### SPELL DUELS)/im
  },
  {
    key: "divineAid",
    heading: "Cleric · page 31",
    name: "Divine aid",
    entry: /^Divine aid:[ \t]*([\s\S]*?)(?=^Luck:)/im
  }
];

export function DccClericReview({ weapons }: { weapons: string }) {
  return (
    <>
      {clericPowers.map(({ name }) => (
        <li key={name}>{name}</li>
      ))}
      <li>Weapons training: {weapons}</li>
    </>
  );
}
