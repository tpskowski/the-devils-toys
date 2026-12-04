import { Vector3 } from "three";
import {
  diceFaceBasis,
  diceResultFaces,
  faceCenter,
  standardDie,
  type DiceGeometry,
  type PresentedDie
} from "@devils-toys/shared";
import {
  CIGARETTE_CORNERS,
  CIGARETTE_D10_NUMERALS,
  CIGARETTE_D10_OFFSET,
  CIGARETTE_NUMERALS,
  CIGARETTE_TETRAHEDRON_FACES,
  cigaretteTileUv
} from "./chinese-cigarettes-layout";

/** Map a face in its actual winding order so baked numbers keep their outcome and orientation. */
export function cigaretteFaceUvs(die: PresentedDie, geometry: DiceGeometry): [number, number][][] | undefined {
  if (!standardDie(die)) return undefined;
  const results = diceResultFaces(die.shape, geometry);
  const values = die.labels ?? Array.from({ length: die.shape }, (_, index) => index + 1);
  const mapped: [number, number][][] = [];
  for (const [faceIndex, face] of geometry.faces.entries()) {
    if (die.shape === 4) {
      const tile = CIGARETTE_TETRAHEDRON_FACES.findIndex(
        (vertices) => vertices.length === face.length && vertices.every((vertex) => face.includes(vertex))
      );
      if (tile < 0) return undefined;
      const vertices = CIGARETTE_TETRAHEDRON_FACES[tile];
      mapped.push(
        face.map((vertex) => {
          const [x, y] = CIGARETTE_CORNERS[vertices.indexOf(vertex)];
          return cigaretteTileUv(CIGARETTE_NUMERALS.length + tile, x, y);
        })
      );
      continue;
    }
    const result = results.indexOf(faceIndex);
    if (result < 0) return undefined;
    const value = values[result % values.length];
    const label = die.shape === 10 && die.role === "tens" ? String(value).padStart(2, "0") : String(value);
    const compact = die.shape === 10;
    const index = (compact ? CIGARETTE_D10_NUMERALS : CIGARETTE_NUMERALS).indexOf(label);
    if (index < 0) return undefined;
    const tile = index + (compact ? CIGARETTE_D10_OFFSET : 0);
    mapped.push(diceFaceTileUvs(die, geometry, face, tile, compact ? 51 : 58));
  }
  return mapped;
}

export function diceFaceTileUvs(
  die: PresentedDie,
  geometry: DiceGeometry,
  face: number[],
  tile: number,
  radius: number
) {
  const center = new Vector3(...faceCenter(geometry, face));
  const basis = diceFaceBasis(die, geometry, face);
  const right = new Vector3(...basis.right);
  const up = new Vector3(...basis.up);
  const offsets = face.map((vertex) => new Vector3(...geometry.vertices[vertex]).sub(center));
  const scale = radius / Math.max(...offsets.map((offset) => offset.length()));
  return offsets.map((offset) => cigaretteTileUv(tile, 64 + scale * offset.dot(right), 64 - scale * offset.dot(up)));
}
