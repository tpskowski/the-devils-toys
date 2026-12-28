export const DICE_SHAPES = [3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 30] as const;
export type DiceShape = (typeof DICE_SHAPES)[number];
export const STANDARD_DICE = ["d4", "d6", "d8", "d10", "d12", "d20", "d00"] as const;
export type StandardDie = (typeof STANDARD_DICE)[number];
export type BuiltInDie = `d${DiceShape}` | "d00";
export const BUILT_IN_DICE: readonly BuiltInDie[] = [...DICE_SHAPES.map((shape) => `d${shape}` as const), "d00"];
export interface DicePresentationPolicy {
  shapes?: "standard" | DiceShape[];
  customDice?: boolean;
}
export type DiceVector = [number, number, number];
export interface DiceGeometry {
  vertices: DiceVector[];
  faces: number[][];
}
export interface CustomDie {
  id: string;
  name: string;
  shape?: DiceShape;
  geometry?: DiceGeometry;
  /** Face indices in geometry order; omitted for built-in shape templates. */
  resultFaces?: number[];
  values: number[];
}
export interface DiceAppearance {
  body: string;
  ink: string;
  accent: string;
  finish: "matte" | "satin" | "gloss";
  texture?:
    | `/api/theme-assets/${string}`
    | "play-v1"
    | "ciruela-v1"
    | "chinese-cigarettes-v1"
    | "roanapur-1995-v1"
    | "shinji-swirl-v1"
    | "production-blocks-v1"
    | "dungeon-stone-v1"
    | "christmas-wrap-v1"
    | "first-edition-v1";
}
export type DiceThemeId = string;
export interface DicePreferences {
  enabled: boolean;
  theme: DiceThemeId | "room" | "custom";
  custom: Omit<DiceAppearance, "texture">;
}
export const DICE_THEMES: Record<DiceThemeId, DiceAppearance & { name: string }> = {
  used: { name: "Used Universe", body: "#5e5340", ink: "#fff1d2", accent: "#c47751", finish: "matte" },
  grim: { name: "Grim Adventure", body: "#a9ada6", ink: "#202020", accent: "#9f2634", finish: "matte" },
  shinji: {
    name: "Get in the VTT Shinji",
    body: "#6335a4",
    ink: "#abf52f",
    accent: "#19181e",
    finish: "satin",
    texture: "shinji-swirl-v1"
  },
  "production-type": {
    name: "Production Type",
    body: "#af2428",
    ink: "#ffffff",
    accent: "#18181c",
    finish: "satin",
    texture: "production-blocks-v1"
  },
  "roanapur-1995": {
    name: "Roanapur, 1995",
    body: "#284944",
    ink: "#e8e0cc",
    accent: "#e79b48",
    finish: "satin",
    texture: "roanapur-1995-v1"
  },
  "classic-dungeons": {
    name: "Classic Dungeons",
    body: "#363635",
    ink: "#f4e9d0",
    accent: "#b9ae94",
    finish: "matte",
    texture: "dungeon-stone-v1"
  },
  "christmas-town": {
    name: "Christmas Town",
    body: "#aa2022",
    ink: "#fff1cd",
    accent: "#e9d9af",
    finish: "satin",
    texture: "christmas-wrap-v1"
  },
  jacaranda: {
    name: "Ciruela",
    body: "#731f50",
    ink: "#f9e5ff",
    accent: "#d7a2df",
    finish: "satin",
    texture: "ciruela-v1"
  },
  paper: {
    name: "Play",
    body: "#ac1264",
    ink: "#fff9f4",
    accent: "#89f1d4",
    finish: "satin",
    texture: "play-v1"
  },
  "chinese-cigarettes": {
    name: "Chinese Cigarettes",
    body: "#c8b46b",
    ink: "#302b22",
    accent: "#a13b30",
    finish: "matte",
    texture: "chinese-cigarettes-v1"
  },
  "first-edition": {
    name: "First Edition",
    body: "#f1ead5",
    ink: "#2b201b",
    accent: "#b4a583",
    finish: "gloss",
    texture: "first-edition-v1"
  }
};
export const DICE_THEME_IDS = Object.keys(DICE_THEMES) as DiceThemeId[];

export const DEFAULT_DICE_PREFERENCES: DicePreferences = {
  enabled: true,
  theme: "room",
  custom: { body: "#191914", ink: "#e7e3d7", accent: "#b63e2e", finish: "satin" }
};
export function diceAppearance(
  preferences: DicePreferences,
  theme: DiceThemeId,
  texturesSupported = true,
  themes = DICE_THEMES
): DiceAppearance {
  if (preferences.theme === "custom") return preferences.custom;
  const { body, ink, accent, finish, texture } =
    themes[preferences.theme === "room" ? theme : preferences.theme] ?? themes[theme] ?? DICE_THEMES.grim;
  return { body, ink, accent, finish, ...(texture && texturesSupported ? { texture } : {}) };
}
export function contrastingDiceInk(body: string) {
  const rgb = [1, 3, 5]
    .map((i) => parseInt(body.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179 ? "#171717" : "#f5f1e8";
}
export interface PresentedDie {
  definition: string;
  shape: DiceShape;
  face: number;
  value: number;
  kept: boolean;
  group: number;
  role?: "tens" | "units";
  labels?: number[];
  /** Validated snapshot: an in-flight throw survives system replacement. */
  custom?: CustomDie;
}

export function standardDie(die: PresentedDie): StandardDie | undefined {
  if (die.custom) return undefined;
  const id = die.shape === 10 && die.role === "tens" ? "d00" : `d${die.shape}`;
  return STANDARD_DICE.find((entry) => entry === id);
}

export function builtInDieShape(die: BuiltInDie): DiceShape {
  return die === "d00" ? 10 : (Number(die.slice(1)) as DiceShape);
}

export function builtInDiceForPresentation(policy?: DicePresentationPolicy): readonly BuiltInDie[] {
  const shapes = policy?.shapes;
  if (shapes === "standard") return STANDARD_DICE;
  return shapes ? BUILT_IN_DICE.filter((die) => shapes.includes(builtInDieShape(die))) : BUILT_IN_DICE;
}

export function supportsDiceTextures(policy?: DicePresentationPolicy): boolean {
  return builtInDiceForPresentation(policy).length > 0;
}
export interface DicePresentation {
  version: 1;
  id: string;
  roomId: number;
  accountId: number;
  createdAt: number;
  seed: number;
  label: string;
  outcomeLabel?: string;
  separateValues?: number[];
  total: number;
  modifier: number;
  appearance: DiceAppearance;
  dice: PresentedDie[];
  physics?: DicePhysicsReplay;
  continues?: string;
  overlapGroup?: string;
}

export type DicePose = [number, number, number, number, number, number, number];
export type FixedDice = Pick<DicePhysicsReplay, "width" | "height" | "radius"> & {
  dice: { die: PresentedDie; pose: DicePose }[];
};

/** Positions are in a single shared tray; clients only scale its recorded replay. */
export interface DicePhysicsReplay {
  width: number;
  height: number;
  radius: number;
  stepMs: number;
  /** Each frame contains [x, y, z, qx, qy, qz, qw] for each die. */
  frames: number[][];
}

export const vAdd = (a: DiceVector, b: DiceVector): DiceVector => a.map((v, i) => v + b[i]) as DiceVector;
export const vSub = (a: DiceVector, b: DiceVector): DiceVector => a.map((v, i) => v - b[i]) as DiceVector;
export const vScale = (a: DiceVector, n: number): DiceVector => a.map((v) => v * n) as DiceVector;
export const vDot = (a: DiceVector, b: DiceVector) => a.reduce((n, v, i) => n + v * b[i], 0);
export const vCross = (a: DiceVector, b: DiceVector): DiceVector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
export const vUnit = (a: DiceVector) => vScale(a, 1 / Math.hypot(...a));
export function faceCenter(geometry: DiceGeometry, face: number[]): DiceVector {
  return vScale(
    face.reduce<DiceVector>((sum, i) => vAdd(sum, geometry.vertices[i]), [0, 0, 0]),
    1 / face.length
  );
}
export function faceNormal(geometry: DiceGeometry, face: number[]): DiceVector {
  return vUnit(
    vCross(
      vSub(geometry.vertices[face[1]], geometry.vertices[face[0]]),
      vSub(geometry.vertices[face[2]], geometry.vertices[face[0]])
    )
  );
}

export function diceFaceBasis(die: PresentedDie, geometry: DiceGeometry, face: number[]) {
  const normal = faceNormal(geometry, face);
  if ((die.shape === 5 || die.shape === 10) && !die.custom?.geometry) {
    // The long diagonal of each kite points toward its polar vertex.
    const pole = face
      .map((index) => geometry.vertices[index])
      .reduce((furthest, vertex) => (Math.abs(vertex[2]) > Math.abs(furthest[2]) ? vertex : furthest));
    const up = vUnit(vSub(pole, faceCenter(geometry, face)));
    return { normal, right: vCross(up, normal), up };
  }
  if (die.shape === 24 && !die.custom?.geometry) {
    // Each group of four triangles reads toward the tip of its shallow pyramid.
    const tip = face
      .map((index) => geometry.vertices[index])
      .reduce((furthest, vertex) =>
        Math.max(...vertex.map(Math.abs)) > Math.max(...furthest.map(Math.abs)) ? vertex : furthest
      );
    const up = vUnit(vSub(tip, faceCenter(geometry, face)));
    return { normal, right: vCross(up, normal), up };
  }
  const right = vUnit(vSub(geometry.vertices[face[1]], geometry.vertices[face[0]]));
  return { normal, right, up: vCross(normal, right) };
}

/** Small convex solids only. Merge coplanar triangles into ordered polygon faces. */
export function convexDiceGeometry(vertices: DiceVector[]): DiceGeometry {
  const faces = new Map<string, number[]>();
  for (let a = 0; a < vertices.length; a++)
    for (let b = a + 1; b < vertices.length; b++)
      for (let c = b + 1; c < vertices.length; c++) {
        let cross = vCross(vSub(vertices[b], vertices[a]), vSub(vertices[c], vertices[a]));
        if (Math.hypot(...cross) < 1e-7) continue;
        let normal = vUnit(cross);
        const distances = vertices.map((p) => vDot(normal, vSub(p, vertices[a])));
        if (distances.some((d) => d > 1e-6) && distances.some((d) => d < -1e-6)) continue;
        if (distances.some((d) => d > 1e-6)) normal = vScale(normal, -1);
        const ids = distances.flatMap((d, i) => (Math.abs(d) < 1e-6 ? [i] : []));
        const key = ids.join(",");
        if (faces.has(key)) continue;
        const center = vScale(
          ids.reduce<DiceVector>((sum, i) => vAdd(sum, vertices[i]), [0, 0, 0]),
          1 / ids.length
        );
        const u = vUnit(vSub(vertices[ids[0]], center)),
          v = vCross(normal, u);
        ids.sort(
          (i, j) =>
            Math.atan2(vDot(vSub(vertices[i], center), v), vDot(vSub(vertices[i], center), u)) -
            Math.atan2(vDot(vSub(vertices[j], center), v), vDot(vSub(vertices[j], center), u))
        );
        faces.set(key, ids);
      }
  return { vertices, faces: [...faces.values()] };
}
function normalized(geometry: DiceGeometry): DiceGeometry {
  const radius = Math.max(...geometry.vertices.map((v) => Math.hypot(...v)));
  return { vertices: geometry.vertices.map((v) => vScale(v, 1 / radius)), faces: geometry.faces };
}
function dual(geometry: DiceGeometry) {
  return normalized(
    convexDiceGeometry(
      geometry.faces.map((face) => {
        const normal = faceNormal(geometry, face);
        return vScale(normal, 1 / vDot(normal, geometry.vertices[face[0]]));
      })
    )
  );
}
const cache = new Map<number, DiceGeometry>();
export function diceGeometry(sides: DiceShape): DiceGeometry {
  if (sides === 5) return diceGeometry(10);
  const cached = cache.get(sides);
  if (cached) return cached;
  let vertices: DiceVector[] = [];
  let result: DiceGeometry;
  const phi = (1 + Math.sqrt(5)) / 2;
  if (sides === 4)
    vertices = [
      [1, 1, 1],
      [1, -1, -1],
      [-1, 1, -1],
      [-1, -1, 1]
    ];
  else if (sides === 6)
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) vertices.push([x, y, z]);
  else if (sides === 8)
    vertices = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1]
    ];
  else if (sides === 20 || sides === 12 || sides === 30) {
    for (const a of [-1, 1]) for (const b of [-phi, phi]) vertices.push([0, a, b], [a, b, 0], [b, 0, a]);
  } else if (sides === 3) {
    // Twice as many barrel facets: opposite faces are parallel and values repeat.
    for (const z of [-0.8, 0.8])
      for (let i = 0; i < 6; i++) vertices.push([Math.cos((i * Math.PI) / 3), Math.sin((i * Math.PI) / 3), z]);
    vertices.push([0, 0, 1.8], [0, 0, -1.8]);
  } else if (sides === 7) {
    // Five parallelogram sides and two pentagonal ends form an oblique prism.
    // This height keeps the end and side landing rates close in the dice tray.
    for (const z of [-0.79, 0.79])
      for (let i = 0; i < 5; i++) {
        const angle = (i * Math.PI * 2) / 5;
        vertices.push([Math.cos(angle) + z * 0.16, Math.sin(angle) + z * 0.06, z]);
      }
  } else if (sides === 24) {
    // A tetrakis hexahedron puts a shallow square pyramid on each side of a cube.
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) vertices.push([x, y, z]);
    for (const tip of [-1.5, 1.5]) vertices.push([tip, 0, 0], [0, tip, 0], [0, 0, tip]);
  } else if (sides === 14) {
    // The dual uses six axial and eight diagonal landing planes.
    vertices = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1]
    ];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) vertices.push(vUnit([x, y, z]));
  } else if (sides === 16) {
    // Four staggered rings of face normals, paired across the center so
    // every landing plane has a matching face pointing straight up.
    for (const z of [-0.83, -0.394, 0.394, 0.83]) {
      const radius = Math.sqrt(1 - z * z);
      for (let i = 0; i < 4; i++) {
        const angle = ((i + (Math.abs(z) < 0.5 ? 0.5 : 0)) * Math.PI) / 2;
        vertices.push([radius * Math.cos(angle), radius * Math.sin(angle), z]);
      }
    }
  } else {
    // The dual of an antiprism gives a trapezohedron with kite-shaped faces.
    const n = sides / 2;
    const halfHeight = 0.84;
    for (let layer = 0; layer < 2; layer++)
      for (let i = 0; i < n; i++) {
        const angle = ((i * 2 + layer) * Math.PI) / n;
        vertices.push([Math.cos(angle), Math.sin(angle), layer ? halfHeight : -halfHeight]);
      }
  }
  result = normalized(convexDiceGeometry(vertices));
  if (sides === 12 || sides === 14 || sides === 16) result = dual(result);
  else if (sides === 30) {
    const edges = new Map<string, DiceVector>();
    for (const face of result.faces)
      for (let i = 0; i < face.length; i++) {
        const a = face[i],
          b = face[(i + 1) % face.length];
        edges.set([a, b].sort((x, y) => x - y).join(","), vScale(vAdd(result.vertices[a], result.vertices[b]), 0.5));
      }
    result = dual(convexDiceGeometry([...edges.values()]));
  } else if (sides === 10) result = dual(result);
  cache.set(sides, result);
  return result;
}
/** Returns geometric face indices in stable outcome order; d4 reads its upper tip. */
export function diceResultFaces(sides: DiceShape, geometry = diceGeometry(sides)) {
  if (sides === 7) {
    const sidesThenEnds = [4, 5];
    return sidesThenEnds.flatMap((length) => geometry.faces.flatMap((face, i) => (face.length === length ? [i] : [])));
  }
  return geometry.faces.flatMap((face, i) => (sides === 3 && face.length !== 4 ? [] : [i]));
}

/** Validate authored meshes as a closed convex solid, with outward wound faces. */
export function invalidDiceGeometry(geometry: DiceGeometry): string | undefined {
  const { vertices, faces } = geometry;
  if (vertices.length < 4 || vertices.length > 64 || faces.length < 4 || faces.length > 64)
    return "Dice geometry needs 4–64 vertices and faces.";
  if (vertices.some((v) => v.length !== 3 || v.some((n) => !Number.isFinite(n) || Math.abs(n) > 10)))
    return "Dice vertices must be finite coordinates between -10 and 10.";
  if (new Set(vertices.map((v) => v.join(","))).size !== vertices.length) return "Dice vertices must be distinct.";
  const edges = new Map<string, number>();
  const used = new Set<number>();
  for (const face of faces) {
    if (
      face.length < 3 ||
      face.length > 32 ||
      new Set(face).size !== face.length ||
      face.some((i) => !Number.isInteger(i) || i < 0 || i >= vertices.length)
    )
      return "Invalid dice face indices.";
    const cross = vCross(vSub(vertices[face[1]], vertices[face[0]]), vSub(vertices[face[2]], vertices[face[0]]));
    if (Math.hypot(...cross) < 1e-6) return "A dice face is degenerate.";
    const normal = vUnit(cross),
      origin = vertices[face[0]];
    if (face.some((i) => Math.abs(vDot(normal, vSub(vertices[i], origin))) > 1e-5)) return "Dice faces must be planar.";
    if (vertices.some((v) => vDot(normal, vSub(v, origin)) > 1e-5))
      return "Dice faces must point outward around a convex solid.";
    if (!vertices.some((v) => vDot(normal, vSub(v, origin)) < -1e-5)) return "Dice geometry must enclose a volume.";
    for (let i = 0; i < face.length; i++) {
      const a = face[i],
        b = face[(i + 1) % face.length],
        c = face[(i + 2) % face.length];
      if (vDot(vCross(vSub(vertices[b], vertices[a]), vSub(vertices[c], vertices[b])), normal) <= 1e-7)
        return "Dice faces must be convex polygons in winding order.";
      used.add(a);
      const key = `${a},${b}`;
      if (edges.has(key)) return "Dice geometry has duplicate directed edges.";
      edges.set(key, 1);
    }
  }
  if (
    used.size !== vertices.length ||
    [...edges.keys()].some((key) => !edges.has(key.split(",").reverse().join(","))) ||
    vertices.length - edges.size / 2 + faces.length !== 2
  )
    return "Dice geometry must be a closed connected solid.";
}
