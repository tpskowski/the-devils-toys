import * as THREE from "three";
import { sampleDiceMotion } from "./dice-motion";
import { cigaretteFaceUvs, diceFaceTileUvs } from "./chinese-cigarettes-atlas";
import { DICE_BODY_TILE, DICE_DECAL_OFFSET, diceTileUv } from "./chinese-cigarettes-layout";
import {
  packagedTexture,
  usesFoil,
  diceAtlasUrls,
  DICE_SWATCH_TILE,
  firstEditionColors,
  usesProjectedTexture
} from "./dice-texture-assets";
import { physicalGeometry, simulateDice } from "@devils-toys/shared/dice-physics";
import {
  diceFaceBasis,
  diceResultFaces,
  faceCenter,
  faceNormal,
  type DiceAppearance,
  type DiceGeometry,
  type DicePresentation,
  type DiceVector,
  type PresentedDie
} from "@devils-toys/shared";

const vector = (v: DiceVector) => new THREE.Vector3(...v);
const geometryFor = physicalGeometry;
function labelTexture(value: number, ink: string, tens: boolean, outline?: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  context.fillStyle = ink;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const label = tens ? String(value).padStart(2, "0") : String(value);
  context.font = `600 ${label.length > 2 ? 94 : label.length > 1 ? 126 : 162}px Inter, sans-serif`;
  if (outline) {
    context.lineJoin = "round";
    context.strokeStyle = outline;
    context.lineWidth = 9;
    context.strokeText(label, 128, 132);
  }
  context.fillText(label, 128, 132);
  if (value === 6 || value === 9) {
    context.fillRect(98, 211, 60, 7);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
interface DieObject {
  object: THREE.Group;
  shadow: THREE.Mesh;
  geometry: DiceGeometry;
  size: number;
  kept: boolean;
}

function roundedDieSurface(planeLimits: THREE.Vector3[], extent: number) {
  const solid = new THREE.SphereGeometry(extent, 80, 48);
  const positions = solid.getAttribute("position");
  const point = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i);
    let projection = 0;
    for (const limit of planeLimits) projection = Math.max(projection, limit.dot(point));
    if (projection > 1) point.multiplyScalar(1 / projection);
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  solid.computeVertexNormals();
  return solid;
}

// Project in die space so a paisley curl flows across the edges as the die turns.
// A tetrahedron uses the larger repeat in the single swatch tile. All other
// shapes use the three tiles following the picker preview.
function ciruelaPigment(tetrahedron: boolean) {
  const [u0, v0] = diceTileUv(DICE_SWATCH_TILE + (tetrahedron ? 0 : 2), 0, 1, 3);
  const [u1, v1] = diceTileUv(DICE_SWATCH_TILE + (tetrahedron ? 0 : 4), 1, 0, 3);
  return `
    vec3 dir = normalize(p);
    vec3 axis = vec3(1., -1., 1.) / sqrt(3.);
    vec3 east = vec3(1., 0., -1.) / sqrt(2.);
    vec2 equator = vec2(dot(dir, east), dot(dir, cross(axis, east)));
    float lon = atan(equator.y, equator.x) / (2. * PI);
    float lat = asin(clamp(dot(dir, axis), -1., 1.)) / PI;
    vec2 wrapSize = vec2(${u1 - u0}, ${v1 - v0});
    vec2 wrapUV = vec2(${u0}, ${v0}) + vec2(0.5 + lon, 0.5 - lat) * wrapSize;
    // Ignore the longitude jump at the seam when selecting the mip level.
    vec2 dx = dFdx(wrapUV), dy = dFdy(wrapUV);
    dx.x -= round(dx.x / wrapSize.x) * wrapSize.x;
    dy.x -= round(dy.x / wrapSize.x) * wrapSize.x;
    vec3 pigment = textureGrad(map, wrapUV, dx, dy).rgb;`;
}

// Sample the same pigment field on both sides of every edge. Only the ink uses face UVs.
function applyProjectedTexture(
  material: THREE.MeshStandardMaterial,
  texture: DiceAppearance["texture"],
  isD4: boolean
) {
  const ciruela = texture === "ciruela-v1";
  const tetrahedron = ciruela && isD4;
  const foil = usesFoil(texture) && material.flatShading;
  material.customProgramCacheKey = () => (tetrahedron ? "ciruela-v1-d4" : (texture ?? "plain"));
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      (foil ? "attribute vec3 playEdges; varying vec3 vEdges;\n" : "") +
      "varying vec3 pigmentPosition;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n pigmentPosition = position;" + (foil ? "vEdges = playEdges;" : "")
      );
    const [left, top] = diceTileUv(DICE_SWATCH_TILE, 0, 1, 2);
    const [right, bottom] = diceTileUv(DICE_SWATCH_TILE, 1, 0, 2);
    // Flagstones need joints on vertical as well as horizontal surfaces. Blend
    // three object-space projections near their boundaries, keeping mortar sharp.
    const stone = texture === "dungeon-stone-v1";
    const stoneSample = (plane: string) =>
      `texture2D(map, mix(vec2(${left}, ${top}), vec2(${right}, ${bottom}), clamp(0.5 + p.${plane} * 0.48, 0.0, 1.0))).rgb`;
    // A narrow pearly rim separates adjacent faces at table scale. Measure it
    // in screen pixels so small dice keep their numbers clear.
    const rim = foil
      ? `
      vec3 edgePixels = vEdges / max(fwidth(vEdges), vec3(0.0001));
      float edge = min(min(edgePixels.x, edgePixels.y), edgePixels.z);
      pigment = mix(pigment, vec3(0.98, 0.73, 0.89), ${ciruela ? "0.34" : "0.54"} * (1.0 - smoothstep(0.0, 1.05, edge)));
    `
      : "";
    shader.fragmentShader =
      (foil ? "varying vec3 vEdges;\n" : "") +
      "varying vec3 pigmentPosition;\n" +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `vec3 p = pigmentPosition;
       vec2 flow = vec2(0.81*p.x + 0.55*p.z - 0.21*p.y, 0.91*p.y + 0.34*p.z - 0.12*p.x);
       ${texture === "shinji-swirl-v1" ? "flow += 0.14 * vec2(sin(2.4*p.y + p.z), cos(2.2*p.x - p.z));" : ""}
       ${texture === "play-v1" ? "flow = 1.42 * sin(2.9 * flow + vec2(1.4*p.y, -1.3*p.x));" : ""}
       vec2 swatchUv = mix(vec2(${left}, ${top}), vec2(${right}, ${bottom}), clamp(0.5 + flow*0.33, 0.0, 1.0));
       vec4 ink = texture2D(map, vMapUv);
       ${
         ciruela
           ? ciruelaPigment(tetrahedron)
           : stone
             ? `vec3 weight = pow(abs(normalize(p)), vec3(12.0));
       weight /= max(dot(weight, vec3(1.0)), 0.00001);
       vec3 pigment = ${stoneSample("yz")} * weight.x + ${stoneSample("xz")} * weight.y + ${stoneSample("xy")} * weight.z;`
             : "vec3 pigment = texture2D(map, swatchUv).rgb;"
       }
       ${rim}
       diffuseColor.rgb = mix(diffuseColor.rgb * pigment, ink.rgb, ink.a);`
      );
  };
}

function mapDiceTile(geometry: THREE.BufferGeometry, tile: number, padding: number) {
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ...diceTileUv(tile, uv.getX(i), uv.getY(i), padding));
  uv.needsUpdate = true;
}

function ridgeLabelGeometry(
  barrel: THREE.Vector3[],
  axis: THREE.Vector3,
  landingNormal: THREE.Vector3,
  halfSize: number
) {
  let ridge = 0;
  for (let i = 1; i < barrel.length; i++) {
    if (barrel[i].dot(landingNormal) < barrel[ridge].dot(landingNormal)) ridge = i;
  }
  const edge = barrel[ridge];
  const left = barrel[(ridge + barrel.length - 1) % barrel.length];
  const right = barrel[(ridge + 1) % barrel.length];
  const offset = landingNormal.clone().multiplyScalar(-0.003);
  const across = (neighbor: THREE.Vector3) => {
    const direction = neighbor.clone().sub(edge);
    return edge.clone().addScaledVector(direction.addScaledVector(axis, -direction.dot(axis)).normalize(), halfSize);
  };
  // Fold one numeral at the ridge so each half sits on its own side.
  const columns = [across(left), edge, across(right)];
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i < 2; i++) {
    for (const [column, y] of [
      [i, 0],
      [i + 1, 0],
      [i + 1, 1],
      [i, 0],
      [i + 1, 1],
      [i, 1]
    ]) {
      const point = columns[column]
        .clone()
        .add(offset)
        .addScaledVector(axis, (2 * y - 1) * halfSize);
      positions.push(point.x, point.y, point.z);
      uvs.push(column / 2, y);
    }
  }
  const label = new THREE.BufferGeometry();
  label.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  label.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return label;
}

export function buildDie(die: PresentedDie, appearance: DiceAppearance, atlas?: THREE.Texture): THREE.Group {
  const geometry = geometryFor(die),
    group = new THREE.Group();
  const pentagonalPrism = die.shape === 7 && !die.custom?.geometry;
  const spherical = !die.custom?.geometry && (die.shape === 14 || die.shape === 16);
  // Foil sets can project pigment onto arbitrary geometry. Custom values
  // (including repeated, negative and zero labels) always use live lettering.
  const foil = !!atlas && usesFoil(appearance.texture);
  const texture = die.custom && !foil ? undefined : atlas;
  // Use the actual prism when the print follows its five sharp ridges.
  const rounded = (pentagonalPrism && !foil) || spherical;
  const planes = rounded ? geometry.faces.map((face) => vector(faceNormal(geometry, face))) : [];
  const depths = planes.map((normal, index) => normal.dot(vector(geometry.vertices[geometry.faces[index][0]])));
  const radius = spherical ? depths[0] * 1.11 : 0;
  const vintage = !die.custom && appearance.texture === "first-edition-v1";
  const plastic =
    die.shape === 10 && die.role === "tens" ? firstEditionColors.d00 : firstEditionColors[`d${die.shape}`];
  const projected = (!die.custom || foil) && usesProjectedTexture(appearance.texture);
  const packaged = packagedTexture(appearance.texture);
  const faceUvs = texture && !packaged && !rounded ? cigaretteFaceUvs(die, geometry) : undefined;
  let solid: THREE.BufferGeometry;
  if (rounded) {
    // Keep the numbered flats on the same planes used by the convex collider.
    const extent = pentagonalPrism ? 0.94 : radius;
    const planeLimits = planes.map((plane, index) => plane.clone().divideScalar(depths[index]));
    solid = roundedDieSurface(planeLimits, extent);
    if (texture && !packaged) mapDiceTile(solid, DICE_BODY_TILE, 8);
  } else {
    const positions: number[] = [];
    const uvs: number[] = [];
    const normals: number[] = [];
    const edges: number[] = [];
    for (const [faceIndex, face] of geometry.faces.entries()) {
      const uv = texture && (faceUvs?.[faceIndex] ?? diceFaceTileUvs(die, geometry, face, DICE_BODY_TILE, 52));
      if (vintage) {
        // A narrow rolled lip catches the light without moving the numbered flat.
        const center = vector(faceCenter(geometry, face));
        const normal = vector(faceNormal(geometry, face));
        const midpoint =
          uv &&
          uv.reduce((sum, [u, v]) => sum.add(new THREE.Vector2(u, v)), new THREE.Vector2()).divideScalar(face.length);
        const vertex = (index: number, rim = false) => {
          const point = vector(geometry.vertices[face[index]]);
          const direction = rim ? point.clone().normalize() : normal;
          if (rim) point.multiplyScalar(0.987);
          else point.lerp(center, 0.09);
          positions.push(...point.toArray());
          normals.push(...direction.toArray());
          if (uv && midpoint) uvs.push(...new THREE.Vector2(...uv[index]).lerp(midpoint, rim ? 0 : 0.09).toArray());
        };
        for (let i = 0; i < face.length; i++) {
          const next = (i + 1) % face.length;
          if (i > 0 && next !== 0) {
            vertex(0);
            vertex(i);
            vertex(next);
          }
          vertex(i, true);
          vertex(next, true);
          vertex(next);
          vertex(i, true);
          vertex(next);
          vertex(i);
        }
        continue;
      }
      for (let i = 1; i < face.length - 1; i++) {
        for (const index of [0, i, i + 1]) {
          positions.push(...geometry.vertices[face[index]]);
          if (uv) uvs.push(...uv[index]);
          // Barycentric coordinates are zero along the opposite edge. Mask
          // the fan's interior diagonals to put foil only on the perimeter.
          if (foil) edges.push(+(index === 0), +(index === i || i < face.length - 2), +(index === i + 1 || i > 1));
        }
      }
    }
    solid = new THREE.BufferGeometry();
    solid.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    if (texture) solid.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    if (foil) solid.setAttribute("playEdges", new THREE.Float32BufferAttribute(edges, 3));
    if (vintage) solid.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    else solid.computeVertexNormals();
  }
  if (packaged && texture) {
    // Planar projections per triangle keep numerals independent of theme art.
    const coords = solid.getAttribute("position");
    const uvs = [];
    for (let i = 0; i < coords.count; i++) {
      const x = coords.getX(i),
        y = coords.getY(i),
        z = coords.getZ(i);
      uvs.push(0.5 + (x + z * 0.35) * 0.35, 0.5 + (y + z * 0.5) * 0.35);
    }
    solid.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  }
  const material = new THREE.MeshStandardMaterial({
    color: vintage ? plastic : texture ? 0xffffff : appearance.body,
    map: texture ?? null,
    roughness: appearance.finish === "matte" ? 0.82 : appearance.finish === "gloss" ? 0.22 : 0.48,
    metalness: vintage ? 0 : 0.08,
    flatShading: !rounded && !vintage
  });
  if (projected && texture) applyProjectedTexture(material, appearance.texture, die.shape === 4);
  group.add(new THREE.Mesh(solid, material));
  if (!rounded && !projected) {
    const edgeMaterial = new THREE.LineBasicMaterial({ color: appearance.accent, transparent: true, opacity: 0.48 });
    group.add(new THREE.LineSegments(new THREE.EdgesGeometry(solid, 8), edgeMaterial));
  }
  if (faceUvs) return group;
  const results = die.custom?.resultFaces ?? diceResultFaces(die.shape, geometry);
  const values = die.labels ?? Array.from({ length: die.shape }, (_, i) => i + 1);
  const labels = new Map<number, THREE.Texture>();
  const labelMesh = (plane: THREE.BufferGeometry, value: number) => {
    let ink = packaged || die.custom ? undefined : texture;
    if (ink) {
      mapDiceTile(plane, DICE_DECAL_OFFSET + value - 1, 3);
    } else {
      ink = labels.get(value);
      if (!ink) {
        ink = labelTexture(
          value,
          appearance.ink,
          die.role === "tens" && die.shape === 10,
          foil ? "#430c46" : undefined
        );
        labels.set(value, ink);
      }
    }
    return new THREE.Mesh(
      plane,
      new THREE.MeshBasicMaterial({
        map: ink,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2
      })
    );
  };
  const makeLabel = (face: number[], position: THREE.Vector3, value: number, size: number) => {
    const plane = labelMesh(new THREE.PlaneGeometry(size, size), value);
    const { normal, right, up } = diceFaceBasis(die, geometry, face);
    const faceDirection = vector(normal);
    plane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(vector(right), vector(up), faceDirection));
    plane.position.copy(position).addScaledVector(faceDirection, 0.007);
    group.add(plane);
  };
  if (pentagonalPrism) {
    const corners = 5;
    const lower = geometry.vertices.slice(0, corners).map(vector);
    const upper = geometry.vertices.slice(corners).map(vector);
    const axis = upper[0].clone().sub(lower[0]).normalize();
    const barrel = lower.map((vertex, index) => vertex.clone().lerp(upper[index], 0.5));
    for (const [outcome, faceIndex] of results.entries()) {
      const face = geometry.faces[faceIndex];
      const value = values[outcome];
      if (face.length === corners) {
        const otherEnd = geometry.faces.find((candidate) => candidate !== face && candidate.length === corners)!;
        makeLabel(otherEnd, vector(faceCenter(geometry, otherEnd)), value, foil ? 0.72 : 0.6);
      } else {
        // A ridge is seen foreshortened. Give the printed label room on both slopes.
        const label = ridgeLabelGeometry(barrel, axis, vector(faceNormal(geometry, face)), foil ? 0.35 : 0.24);
        group.add(labelMesh(label, value));
      }
    }
    return group;
  }
  geometry.faces.forEach((face, faceIndex) => {
    const center = vector(faceCenter(geometry, face));
    if (die.shape === 4 && !die.custom?.geometry) {
      for (const index of face)
        makeLabel(face, vector(geometry.vertices[index]).lerp(center, 0.48), values[index], 0.48);
    } else {
      const outcome = results.indexOf(faceIndex);
      if (outcome < 0) return;
      const value = values[outcome % values.length];
      if (spherical) {
        const depth = depths[faceIndex];
        const flatRadius = Math.sqrt(radius * radius - depth * depth);
        makeLabel(face, planes[faceIndex].clone().multiplyScalar(depth), value, flatRadius * 1.38);
        return;
      }
      const distances = face.map((id, i) => {
        const a = vector(geometry.vertices[id]),
          b = vector(geometry.vertices[face[(i + 1) % face.length]]);
        return new THREE.Vector3().crossVectors(center.clone().sub(a), b.clone().sub(a)).length() / a.distanceTo(b);
      });
      // The barrel and narrow triangular facets leave more room around compact decals.
      const scale = foil && !die.custom && (die.shape === 3 || die.shape === 24) ? 2.05 : 1.72;
      makeLabel(face, center, value, Math.min(...distances) * scale);
    }
  });
  return group;
}
function disposeObject(object: THREE.Object3D, atlas?: THREE.Texture) {
  const textures = new Set<THREE.Texture>();
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    if (mesh.material)
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const map = (material as THREE.MeshBasicMaterial).map;
        if (map && map !== atlas) textures.add(map);
        material.dispose();
      }
  });
  textures.forEach((texture) => texture.dispose());
}
function shadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d")!,
    gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "#0009");
  gradient.addColorStop(1, "#0000");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

/** One renderer per visible tray. No persistent animation loop; rolls replay server physics. */
export class DiceRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  private plays = new Set<{ clear: () => void; redraw: () => void }>();
  private width = 1;
  private height = 1;
  private disposed = false;
  private playId = 0;
  private atlasLoads = new Map<string, Promise<THREE.Texture | undefined>>();
  private atlases = new Set<THREE.Texture>();

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setClearColor(0, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    host.appendChild(this.renderer.domElement);
    this.camera.position.set(0, -280, 1500);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.3));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(-300, 400, 650);
    this.scene.add(light);
    const fill = new THREE.DirectionalLight(0xb3caff, 0.7);
    fill.position.set(300, -100, 400);
    this.scene.add(fill);
    this.resize(host.clientWidth, host.clientHeight);
  }
  resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height);
    this.camera.left = -this.width / 2;
    this.camera.right = this.width / 2;
    this.camera.top = this.height / 2;
    this.camera.bottom = -this.height / 2;
    this.camera.updateProjectionMatrix();
    for (const play of this.plays) play.redraw();
  }
  private async loadAtlas(url: string) {
    let load = this.atlasLoads.get(url);
    if (!load) {
      load = new THREE.TextureLoader().loadAsync(url).then(
        (map) => {
          if (this.disposed) {
            map.dispose();
            return undefined;
          }
          map.flipY = false;
          map.colorSpace = THREE.SRGBColorSpace;
          map.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
          this.atlases.add(map);
          return map;
        },
        () => {
          this.atlasLoads.delete(url);
          return undefined;
        }
      );
      this.atlasLoads.set(url, load);
    }
    // The result is already in chat. Start the animation in solid colors if the image is slow.
    let timer: number | undefined;
    try {
      return await Promise.race([
        load,
        new Promise<undefined>((resolve) => {
          timer = window.setTimeout(resolve, 750);
        })
      ]);
    } finally {
      window.clearTimeout(timer);
    }
  }
  async play(
    presentation: DicePresentation,
    onDone: () => void,
    staticOnly = false,
    hold: boolean | (() => boolean) = false,
    overlap = false
  ) {
    if (!overlap) this.clear();
    const playId = this.playId;
    const dice = presentation.dice;
    // Only the appearance preview runs local physics. Real rolls always replay
    // the authoritative server trajectory, even when this device is a phone.
    const motion = presentation.physics ?? (hold === true ? simulateDice(dice, Math.random).replay : undefined);
    if (!motion) {
      onDone();
      return;
    }
    const texture = presentation.appearance.texture;
    const atlasUrl = packagedTexture(texture) ?? (texture && diceAtlasUrls[texture]);
    const atlas =
      atlasUrl && (usesFoil(texture) || dice.some((die) => !die.custom)) ? await this.loadAtlas(atlasUrl) : undefined;
    if (this.disposed || this.playId !== playId) return;
    const objects: DieObject[] = dice.map((die) => {
      const object = buildDie(die, presentation.appearance, atlas),
        geometry = geometryFor(die);
      const shadow = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false })
      );
      this.scene.add(shadow, object);
      return {
        object,
        shadow,
        geometry,
        size: motion.radius,
        kept: die.kept
      };
    });
    const cleanup = () =>
      objects.forEach(({ object, shadow }) => {
        this.scene.remove(object, shadow);
        disposeObject(object, atlas);
        disposeObject(shadow);
      });
    const started = performance.now(),
      replayDuration = (motion.frames.length - 1) * motion.stepMs,
      duration = staticOnly ? 0 : replayDuration;
    const shouldHold = () => (typeof hold === "function" ? hold() : hold);
    let lastElapsed = 0;
    const draw = (elapsed: number) => {
      const settled = elapsed >= duration;
      const fade = shouldHold() ? 1 : Math.max(0, Math.min(1, (duration + 3650 - elapsed) / 350));

      for (const [index, die] of objects.entries()) {
        const scale = Math.max(0.01, Math.min((this.width - 24) / motion.width, (this.height - 24) / motion.height));
        const size = die.size * scale;
        die.object.scale.setScalar(size);
        const pose = sampleDiceMotion(motion, index, staticOnly ? replayDuration : elapsed);
        const x = pose.x * scale,
          y = pose.y * scale;
        die.object.quaternion.copy(pose.rotation);
        const support =
          -Math.min(...die.geometry.vertices.map((v) => vector(v).applyQuaternion(die.object.quaternion).z)) * size;
        const bounce = Math.max(0, pose.z * scale - support);
        die.object.position.set(x, y, pose.z * scale);
        die.shadow.position.set(x + size * 0.18, y - size * 0.18, 0);
        die.shadow.scale.setScalar(size * (2.5 + (bounce / size) * 0.25));
        (die.shadow.material as THREE.MeshBasicMaterial).opacity = fade * Math.max(0.15, 1 - bounce / (size * 6));
        die.object.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.material.transparent = true;
            child.material.opacity = fade * (settled && !die.kept ? 0.38 : 1);
          }
        });
      }
      this.renderer.render(this.scene, this.camera);
    };
    let frame = 0;
    const play = {
      redraw: () => draw(lastElapsed),
      clear: () => {
        cancelAnimationFrame(frame);
        cleanup();
      }
    };
    this.plays.add(play);
    const update = (now: number) => {
      if (this.disposed) return;
      lastElapsed = now - started;
      draw(lastElapsed);
      if (lastElapsed < (shouldHold() ? duration : duration + 3650)) frame = requestAnimationFrame(update);
      else {
        if (!shouldHold()) {
          play.clear();
          this.plays.delete(play);
          this.renderer.render(this.scene, this.camera);
        }
        onDone();
      }
    };
    draw(0);
    frame = requestAnimationFrame(update);
  }
  clear() {
    this.playId++;
    for (const play of this.plays) play.clear();
    this.plays.clear();
    this.renderer.clear();
    this.host.style.opacity = "1";
  }
  dispose() {
    this.disposed = true;
    this.clear();
    this.atlases.forEach((atlas) => atlas.dispose());
    this.atlases.clear();
    this.atlasLoads.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
