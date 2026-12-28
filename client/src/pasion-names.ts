// Optional casting suggestions for the wizard, separate from the core book tables.
export const masculine = [
  "Alejandro",
  "Álvaro",
  "Andrés",
  "Armando",
  "Cristóbal",
  "Damián",
  "Diego",
  "Emiliano",
  "Esteban",
  "Fernando",
  "Gabriel",
  "Ignacio",
  "José Luis",
  "Juan Pablo",
  "Leonardo",
  "Lorenzo",
  "Mateo",
  "Rafael",
  "Sebastián",
  "Santiago"
];
export const feminine = [
  "Altagracia",
  "Aurora",
  "Camila",
  "Catalina",
  "Constanza",
  "Daniela",
  "Esperanza",
  "Fernanda",
  "Gabriela",
  "Isabela",
  "Lucía",
  "Luz Elena",
  "María José",
  "Mariana",
  "Paloma",
  "Regina",
  "Rosario",
  "Soledad",
  "Valentina",
  "Ximena"
];
export const surnames = [
  "Aguilar",
  "Alcázar",
  "Altamirano",
  "Arriaga",
  "Beltrán",
  "Cárdenas",
  "Carranza",
  "Castillo",
  "Cervantes",
  "Cortés",
  "de la Cruz",
  "del Río",
  "Domínguez",
  "Escobar",
  "Estrada",
  "Figueroa",
  "Gallardo",
  "Guerrero",
  "Herrera",
  "Iturbide",
  "Mendoza",
  "Montenegro",
  "Navarro",
  "Ocampo",
  "Robles",
  "Salazar",
  "Santillán",
  "Valdés",
  "Villarreal",
  "Zamora"
];

export function rollStarName(pronouns: string, current: string, random = Math.random) {
  const given = pronouns === "He/him" ? masculine : pronouns === "She/her" ? feminine : [...masculine, ...feminine];
  const names = given.flatMap((first) => surnames.map((last) => first + " " + last));
  const previous = current.trim();
  const options = names.filter((name) => name !== previous);
  return options[Math.floor(random() * options.length)];
}
