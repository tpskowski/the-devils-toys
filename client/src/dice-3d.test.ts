import { describe, expect, it, vi } from "vitest";
import { Mesh, MeshBasicMaterial, MeshStandardMaterial, Texture, Vector3, Quaternion } from "three";
import {
  BUILT_IN_DICE,
  DICE_SHAPES,
  DICE_THEMES,
  builtInDiceForPresentation,
  diceGeometry,
  diceResultFaces,
  faceNormal,
  invalidDiceGeometry,
  STANDARD_DICE,
  type DicePresentation,
  type DiceShape,
  type PresentedDie
} from "@devils-toys/shared";
import { physicalGeometry } from "@devils-toys/shared/dice-physics";

import { DiceInbox, takeNextDiceAnimation } from "./dice-events";
import { rollAppearanceDice } from "./appearance-dice-roll";
import { cigaretteFaceUvs } from "./chinese-cigarettes-atlas";
import { buildDie } from "./dice-renderer";
import { firstEditionColors } from "./dice-texture-assets";
import {
  CIGARETTE_COLUMNS,
  CIGARETTE_CORNERS,
  CIGARETTE_D10_NUMERALS,
  CIGARETTE_D10_OFFSET,
  CIGARETTE_NUMERALS,
  CIGARETTE_ROWS,
  CIGARETTE_TETRAHEDRON_FACES,
  DICE_BODY_TILE,
  DICE_DECAL_OFFSET,
  cigaretteTileUv
} from "./chinese-cigarettes-layout";

describe("Chinese Cigarettes face atlas", () => {
  const makeDie = (shape: DiceShape): PresentedDie => ({
    definition: `d${shape}`,
    shape,
    face: 0,
    value: 1,
    kept: true,
    group: 0
  });
  const tile = ([u, v]: [number, number]) =>
    Math.floor(v * CIGARETTE_ROWS) * CIGARETTE_COLUMNS + Math.floor(u * CIGARETTE_COLUMNS);
  it.each(STANDARD_DICE)("maps every %s face to its baked numbers with consistent winding", (id) => {
    const die = makeDie(id === "d00" ? 10 : (Number(id.slice(1)) as DiceShape));
    if (id === "d00") {
      die.role = "tens";
      die.labels = Array.from({ length: 10 }, (_, i) => i * 10);
    }
    const geometry = physicalGeometry(die);
    const mapped = cigaretteFaceUvs(die, geometry);
    expect(mapped).toHaveLength(geometry.faces.length);
    const resultFaces = diceResultFaces(die.shape, geometry);
    for (const [faceIndex, face] of geometry.faces.entries()) {
      const uv = mapped![faceIndex];
      const [[ax, ay], [bx, by], [cx, cy]] = uv;
      expect((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)).toBeLessThan(0);
      if (id === "d4") {
        const faceTile = tile(uv[0]) - CIGARETTE_NUMERALS.length;
        const numbers = CIGARETTE_TETRAHEDRON_FACES[faceTile];
        expect(numbers).toHaveLength(3);
        for (const [index, vertex] of face.entries()) {
          const [x, y] = CIGARETTE_CORNERS[numbers.indexOf(vertex)];
          expect(uv[index]).toEqual(cigaretteTileUv(faceTile + CIGARETTE_NUMERALS.length, x, y));
        }
      } else {
        const value = die.labels?.[resultFaces.indexOf(faceIndex)] ?? resultFaces.indexOf(faceIndex) + 1;
        const printed = id === "d00" ? String(value).padStart(2, "0") : String(value);
        const labels = die.shape === 10 ? CIGARETTE_D10_NUMERALS : CIGARETTE_NUMERALS;
        const offset = die.shape === 10 ? CIGARETTE_D10_OFFSET : 0;
        expect(uv.map((point) => labels[tile(point) - offset])).toEqual(face.map(() => printed));
        if (die.shape === 10) {
          const pole = face.findIndex((vertex) => Math.abs(geometry.vertices[vertex][2]) > 0.9);
          const [u, v] = uv[pole];
          expect(u * CIGARETTE_COLUMNS - Math.floor(u * CIGARETTE_COLUMNS)).toBeCloseTo(0.5);
          expect(v).toBe(Math.min(...uv.map((point) => point[1])));
        }
      }
    }
  });
  it("uses a baked zero for percentile units and skips baking for other meshes", () => {
    const die: PresentedDie = { ...makeDie(10), role: "units", labels: Array.from({ length: 10 }, (_, i) => i) };
    const geometry = physicalGeometry(die);
    expect(cigaretteFaceUvs(die, geometry)![diceResultFaces(10, geometry)[0]].map(tile)).toEqual(
      geometry.faces[0].map(() => CIGARETTE_D10_OFFSET)
    );
    expect(cigaretteFaceUvs(makeDie(7), physicalGeometry(makeDie(7)))).toBeUndefined();
    expect(
      cigaretteFaceUvs({ ...die, custom: { id: "my-die", name: "My die", shape: 10, values: die.labels! } }, geometry)
    ).toBeUndefined();
  });
});

describe.each([
  "chinese-cigarettes",
  "roanapur-1995",
  "shinji",
  "paper",
  "jacaranda",
  "production-type",
  "classic-dungeons",
  "christmas-town",
  "first-edition"
] as const)("%s rendered textures", (theme) => {
  it.each(DICE_SHAPES)("textures the complete d%s mesh and numbers", (shape) => {
    const die: PresentedDie = { definition: `d${shape}`, shape, face: 0, value: 1, kept: true, group: 0 };
    const atlas = new Texture();
    const group = buildDie(die, DICE_THEMES[theme], atlas);
    const surfaces = group.children.filter((child) => child instanceof Mesh);
    const [body, ...labels] = surfaces;
    const tiles = (mesh: Mesh) => {
      const uv = mesh.geometry.getAttribute("uv");
      return new Set(
        Array.from(
          { length: uv.count },
          (_, i) =>
            Math.floor(uv.getY(i) * CIGARETTE_ROWS) * CIGARETTE_COLUMNS + Math.floor(uv.getX(i) * CIGARETTE_COLUMNS)
        )
      );
    };
    expect(body.material).toBeInstanceOf(MeshStandardMaterial);
    expect((body.material as MeshStandardMaterial).map).toBe(atlas);
    if (theme === "first-edition") {
      expect(body.material.color.getHexString()).toBe(firstEditionColors[`d${shape}`].slice(1));
      expect(body.material.roughness).toBeLessThan(0.3);
      expect(body.material.metalness).toBe(0);
      expect(body.geometry.getAttribute("normal").count).toBe(body.geometry.getAttribute("position").count);
    } else if (shape === 24) {
      expect(body.geometry.getAttribute("position").count).toBe(24 * 3);
      expect((body.material as MeshStandardMaterial).flatShading).toBe(true);
    }
    if (
      theme === "shinji" ||
      theme === "paper" ||
      theme === "jacaranda" ||
      theme === "production-type" ||
      theme === "classic-dungeons" ||
      theme === "christmas-town" ||
      theme === "first-edition"
    ) {
      expect((body.material as MeshStandardMaterial).customProgramCacheKey()).toBe(
        theme === "jacaranda" && shape === 4 ? "ciruela-v1-d4" : DICE_THEMES[theme].texture
      );
      expect(group.children.some((child) => child.type === "LineSegments")).toBe(false);
      expect(body.geometry.hasAttribute("color")).toBe(false);
    }
    if (cigaretteFaceUvs(die, physicalGeometry(die))) {
      expect(labels).toHaveLength(0);
      expect(tiles(body).has(DICE_BODY_TILE)).toBe(false);
    } else {
      expect(tiles(body)).toEqual(new Set([DICE_BODY_TILE]));
      expect(labels).toHaveLength(diceResultFaces(shape).length);
      labels.forEach((label, outcome) => {
        expect(label.material).toBeInstanceOf(MeshBasicMaterial);
        expect((label.material as MeshBasicMaterial).map).toBe(atlas);
        expect(tiles(label)).toEqual(new Set([DICE_DECAL_OFFSET + (outcome % shape)]));
      });
    }
  });
});

it("gives First Edition percentile tens their own plastic and double-digit markings", () => {
  expect(new Set(Object.values(firstEditionColors)).size).toBe(BUILT_IN_DICE.length);
  const die: PresentedDie = {
    definition: "d00",
    shape: 10,
    role: "tens",
    labels: Array.from({ length: 10 }, (_, i) => i * 10),
    face: 0,
    value: 0,
    kept: true,
    group: 0
  };
  const [body] = buildDie(die, DICE_THEMES["first-edition"], new Texture()).children as Mesh[];
  expect((body.material as MeshStandardMaterial).color.getHexString()).toBe(firstEditionColors.d00.slice(1));
  const uv = body.geometry.getAttribute("uv");
  const tiles = new Set(
    Array.from(
      { length: uv.count },
      (_, i) => Math.floor(uv.getY(i) * CIGARETTE_ROWS) * CIGARETTE_COLUMNS + Math.floor(uv.getX(i) * CIGARETTE_COLUMNS)
    )
  );
  for (const value of die.labels!)
    expect(tiles).toContain(CIGARETTE_D10_OFFSET + CIGARETTE_D10_NUMERALS.indexOf(String(value).padStart(2, "0")));
});
describe.each(["paper", "jacaranda"] as const)("%s textured dice", (theme) => {
  const appearance = DICE_THEMES[theme];
  const die: PresentedDie = { definition: "d6", shape: 6, face: 0, value: 1, kept: true, group: 0 };

  it("prints the percentile pair including distinct 00 and 0 faces", () => {
    for (const role of ["tens", "units"] as const) {
      const labels = Array.from({ length: 10 }, (_, i) => (role === "tens" ? i * 10 : i));
      const group = buildDie(
        { ...die, shape: 10, definition: role === "tens" ? "d00" : "d10", labels, role },
        appearance,
        new Texture()
      );
      const uv = (group.children[0] as Mesh).geometry.getAttribute("uv");
      const printed = Array.from({ length: uv.count }, (_, index) => {
        const column = Math.floor(uv.getX(index) * CIGARETTE_COLUMNS);
        const row = Math.floor(uv.getY(index) * CIGARETTE_ROWS);
        return CIGARETTE_D10_NUMERALS[row * CIGARETTE_COLUMNS + column - CIGARETTE_D10_OFFSET];
      });
      expect(printed).toEqual(
        labels.flatMap((value) => Array(6).fill(String(value).padStart(role === "tens" ? 2 : 1, "0")))
      );
    }
  });

  it("outlines each cube face without drawing across its diagonal", () => {
    const group = buildDie(die, appearance, new Texture());
    const geometry = (group.children[0] as Mesh).geometry;
    const edges = geometry.getAttribute("playEdges");
    expect(edges.count).toBe(36);
    for (let face = 0; face < 6; face++) {
      for (let i = face * 6; i < face * 6 + 3; i++) {
        expect(edges.getY(i)).toBe(1);
        expect(edges.getZ(i + 3)).toBe(1);
      }
    }
  });

  it("uses pigment but preserves custom labels on a system-defined solid", () => {
    const labels = [-1, -1, 0, 0, 1, 1];
    const fillText = vi.fn();
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => ({ fillText, strokeText: vi.fn() }) })
    });
    try {
      const atlas = new Texture();
      const custom = { id: "fate", name: "Fate", geometry: diceGeometry(6), values: labels };
      const group = buildDie({ ...die, labels, custom }, appearance, atlas);
      const [body, ...numbers] = group.children.map((mesh) => (mesh as Mesh).material as MeshBasicMaterial);
      expect(body.map).toBe(atlas);
      expect(numbers).toHaveLength(6);
      expect(numbers.every((number) => number.map && number.map !== atlas)).toBe(true);
      expect(fillText.mock.calls.map(([label]) => label)).toEqual(["-1", "0", "1"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("numeric dice geometry and landing", () => {
  it("gives the d7 five sides and two playable ends", () => {
    const geometry = diceGeometry(7);
    expect(geometry.faces).toHaveLength(7);
    expect(diceResultFaces(7).map((index) => geometry.faces[index].length)).toEqual([4, 4, 4, 4, 4, 5, 5]);
  });
  it("gives the d10 a broad waist and ten kite faces", () => {
    const geometry = diceGeometry(10);
    const radius = Math.max(...geometry.vertices.map(([x, y]) => Math.hypot(x, y)));
    const halfHeight = Math.max(...geometry.vertices.map(([, , z]) => Math.abs(z)));
    expect(radius / halfHeight).toBeGreaterThan(0.9);
    expect(geometry.faces.map((face) => face.length)).toEqual(Array(10).fill(4));
  });
  it("gives the d24 four numbered triangles around each of six pyramid tips", () => {
    const geometry = diceGeometry(24);
    expect(geometry.faces.map((face) => face.length)).toEqual(Array(24).fill(3));
    const tips = geometry.vertices.flatMap((vertex, index) =>
      vertex.filter((coordinate) => coordinate !== 0).length === 1 ? [index] : []
    );
    expect(tips).toHaveLength(6);
    expect(tips.map((tip) => geometry.faces.filter((face) => face.includes(tip)).length)).toEqual(Array(6).fill(4));
  });
  for (const sides of DICE_SHAPES)
    it(`d${sides} has a closed solid and every result lands correctly`, () => {
      const geometry = diceGeometry(sides);
      expect(invalidDiceGeometry(geometry)).toBeUndefined();
      const results = diceResultFaces(sides);
      expect(results.length).toBe(sides === 3 || sides === 5 ? sides * 2 : sides);
      for (let face = 0; face < sides; face++) {
        const normal = new Vector3(
          ...(sides === 4 ? geometry.vertices[face] : faceNormal(geometry, geometry.faces[results[face]]))
        ).normalize();
        if (sides === 7) normal.negate();
        const orientation = new Quaternion().setFromUnitVectors(normal, new Vector3(0, 0, 1));
        expect(normal.applyQuaternion(orientation).z).toBeCloseTo(1, 8);
        // A stable floor has at least three coplanar lowest vertices.
        const heights = geometry.vertices.map((v) => new Vector3(...v).applyQuaternion(orientation).z);
        expect(heights.filter((z) => Math.abs(z - Math.min(...heights)) < 1e-5).length).toBeGreaterThanOrEqual(3);
      }
    });
  it("rejects open, inverted, duplicate and nonplanar custom meshes", () => {
    const geometry = diceGeometry(6);
    expect(invalidDiceGeometry({ ...geometry, faces: geometry.faces.slice(1) })).toBeTruthy();
    expect(invalidDiceGeometry({ ...geometry, faces: geometry.faces.map((f) => [...f].reverse()) })).toBeTruthy();
    expect(invalidDiceGeometry({ ...geometry, faces: [...geometry.faces, geometry.faces[0]] })).toBeTruthy();
    const moved = structuredClone(geometry);
    moved.vertices[0][0] += 0.2;
    expect(invalidDiceGeometry(moved)).toBeTruthy();
  });
});
it("deduplicates live HTTP/socket delivery across rooms without relying on synchronized device clocks", () => {
  const inbox = new DiceInbox(8),
    now = Date.now();
  const roll = { version: 1, id: "one", roomId: 8, createdAt: now } as DicePresentation;
  expect(inbox.accept(roll)).toBe(true);
  expect(inbox.accept(roll)).toBe(false);
  expect(inbox.accept({ ...roll, id: "two", roomId: 9 })).toBe(false);
  expect(inbox.accept({ ...roll, id: "three", createdAt: now - 3600000 })).toBe(true);
});

it("leaves other players' rolls queued while a local result is held", () => {
  const roll = (id: string, continues?: string) => ({ id, continues }) as DicePresentation;
  const queue = [
    { animation: roll("old"), receivedAt: 0 },
    { animation: roll("other-player"), receivedAt: 20_000 },
    { animation: roll("re-roll", "held"), receivedAt: 20_001 }
  ];
  expect(takeNextDiceAnimation(queue, 20_002, "held")?.animation.id).toBe("re-roll");
  expect(takeNextDiceAnimation(queue, 20_003, "re-roll")).toBeUndefined();
  expect(takeNextDiceAnimation(queue, 20_004)?.animation.id).toBe("other-player");
  expect(queue).toEqual([]);
});
it("rolls one of every built-in die for the local appearance preview", () => {
  let seed = 19;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const result = rollAppearanceDice(random);
  expect(result.dice.map((die) => die.definition)).toEqual(BUILT_IN_DICE);
  expect(result.dice.at(-1)).toMatchObject({ shape: 10, role: "tens" });
  for (const die of result.dice) {
    expect(die.value).toBe(die.role === "tens" ? die.face * 10 : die.face + 1);
  }
  expect(result.physics?.frames[0]).toHaveLength(BUILT_IN_DICE.length * 7);
});

it("limits preview rolls to permitted shapes, including both d10-based dice", () => {
  const allowed = builtInDiceForPresentation({ shapes: [10, 16], customDice: false });
  const result = rollAppearanceDice(Math.random, allowed);
  expect(result.dice.map((die) => die.definition)).toEqual(["d10", "d16", "d00"]);
  expect(builtInDiceForPresentation({ shapes: "standard" })).toEqual(STANDARD_DICE);
  expect(rollAppearanceDice(Math.random, builtInDiceForPresentation({ shapes: [] }))).toEqual({ dice: [] });
});

it("starts the next hit die for the same promotion while the previous die is still visible", () => {
  const group = "promotion-hp:1";
  const entry = (id: string, overlapGroup?: string) => ({
    animation: { id, overlapGroup, physics: {} } as DicePresentation,
    receivedAt: 100
  });
  const queue = [entry("ordinary"), entry("other", "promotion-hp:2"), entry("d12", group)];
  expect(takeNextDiceAnimation(queue, 101, undefined, group)?.animation.id).toBe("d12");
  expect(takeNextDiceAnimation(queue, 102, undefined, group)).toBeUndefined();
  expect(queue.map(({ animation }) => animation.id)).toEqual(["ordinary", "other"]);
});
