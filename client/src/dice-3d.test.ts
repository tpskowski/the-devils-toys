import { describe, expect, it } from "vitest";
import { Vector3, Quaternion } from "three";
import {
  DICE_SHAPES,
  diceGeometry,
  diceResultFaces,
  faceNormal,
  invalidDiceGeometry,
  STANDARD_DICE,
  standardDiceForPresentation,
  type DicePresentation,
  type DiceShape,
  type PresentedDie
} from "@devils-toys/shared";
import { physicalGeometry } from "@devils-toys/shared/dice-physics";

import { DiceInbox } from "./dice-events";
import { rollAppearanceDice } from "./appearance-dice-roll";
import { cigaretteFaceUvs } from "./chinese-cigarettes-atlas";
import {
  CIGARETTE_COLUMNS,
  CIGARETTE_CORNERS,
  CIGARETTE_D10_NUMERALS,
  CIGARETTE_D10_OFFSET,
  CIGARETTE_NUMERALS,
  CIGARETTE_ROWS,
  CIGARETTE_TETRAHEDRON_FACES,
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
      }
    }
  });
  it("uses a baked zero for percentile units and leaves unsupported dice solid", () => {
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

describe("numeric dice geometry and landing", () => {
  for (const sides of DICE_SHAPES)
    it(`d${sides} has a closed solid and every result lands correctly`, () => {
      const geometry = diceGeometry(sides);
      expect(invalidDiceGeometry(geometry)).toBeUndefined();
      const results = diceResultFaces(sides);
      expect(results.length).toBe([3, 5, 7].includes(sides) ? sides * 2 : sides);
      for (let face = 0; face < sides; face++) {
        const normal = new Vector3(
          ...(sides === 4 ? geometry.vertices[face] : faceNormal(geometry, geometry.faces[results[face]]))
        ).normalize();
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
it("rolls one of every standard die for the local appearance preview", () => {
  let seed = 19;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const result = rollAppearanceDice(random);
  expect(result.dice.map((die) => die.definition)).toEqual(STANDARD_DICE);
  expect(result.dice.at(-1)).toMatchObject({ shape: 10, role: "tens" });
  for (const die of result.dice) {
    expect(die.value).toBe(die.role === "tens" ? die.face * 10 : die.face + 1);
  }
  expect(result.physics?.frames[0]).toHaveLength(STANDARD_DICE.length * 7);
});

it("limits preview rolls to permitted standard shapes, including both d10-based dice", () => {
  const allowed = standardDiceForPresentation({ shapes: [10, 16], customDice: false });
  const result = rollAppearanceDice(Math.random, allowed);
  expect(result.dice.map((die) => die.definition)).toEqual(["d10", "d00"]);
  expect(rollAppearanceDice(Math.random, standardDiceForPresentation({ shapes: [] }))).toEqual({ dice: [] });
});
