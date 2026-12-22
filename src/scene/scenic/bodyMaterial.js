// Surface material of a world in the scenic look (brief task 1.3): one ShaderMaterial per body.
//
// SPACES. The mesh is the unit sphere of geometry.js scaled to the body's radii and turned by its body frame, so
// the vertex `position` is the unit direction in BODY axes (z = north pole, x = longitude 0). Lighting is done in
// body axes: `uSunDirObj` and `uCamPosObj` are given in that frame, the latter in units of the equatorial radius.
// That keeps the numbers small and exact however far the body is from the scene origin.
//
// LIGHT. Only the Sun lights a world. Radiance units and tone mapping: see lighting.js.
//
// INPUTS set every frame by scenic/index.js through updateBodyMaterial():
//   sunDirObj   unit vector body -> Sun, body axes
//   sunIrr      sunlight strength, 1 / (distance from the Sun in AU)^2
//   camPosObj   camera position, body axes, in equatorial radii
//   colorMap    THREE.Texture or null (null = the light-edition look: plain colour, later a generated surface)
//   getMap(layer), mapInfo(layer)   other map layers of this body and their manifest records (null when absent)
//   sunAngRadius   the Sun's angular radius seen from the body, radians
//   occluders   neighbours that can shadow this body: [{ id, center: [x, y, z], radius, polarRadius }] in body axes,
//               in equatorial radii (the planet for a moon, the moons for a planet), nearest first, at most 8
//   body, surface, jd, level (map level in use), px (apparent radius in pixels), quality
import * as THREE from 'three';
import { sharedUniforms, TONEMAP_GLSL } from './lighting.js';
import { LONLAT_GLSL } from './geometry.js';

const VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
${LONLAT_GLSL}
varying vec3 vDir;
uniform vec3 uSunDirObj;
uniform float uSunIrr;
uniform vec3 uCamPosObj;
uniform vec3 uRadii;        // semi-axes relative to the equatorial radius: (1, b/a, c/a)
uniform vec3 uColor;        // plain colour (linear), used when there is no map
uniform sampler2D uColorMap;
uniform float uHasColorMap;
uniform float uAlbedo;      // brightness of the plain colour
uniform float uMapGain;     // brightness of the map (maps are stored roughly normalised)
uniform float uTerminator;  // softness of the day-night edge (sine of the Sun's altitude over which it fades)
uniform float uLunar;       // 0 = matte, 1 = lunar (even disc at full phase)
uniform float uLimbDarken;  // gas-giant / cloud-deck limb darkening

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  vec3 n = normalize(d / uRadii);                       // outward normal of the ellipsoid
  vec3 V = normalize(uCamPosObj - d * uRadii);
  float mu0 = dot(n, uSunDirObj);                       // cosine of the Sun's zenith angle
  float mu = max(dot(n, V), 0.0);                       // cosine of the viewing angle

  // day-night edge: light wraps a little past the geometric terminator, by an amount that suits the body
  float lit = clamp((mu0 + uTerminator) / (1.0 + uTerminator), 0.0, 1.0);
  float matte = lit;
  float lunar = 2.0 * lit / (lit + mu + 1e-3);          // Lommel-Seeliger, equal to 1 at full phase
  float shade = mix(matte, lunar, uLunar) * step(1e-5, lit);
  shade *= mix(1.0, pow(max(mu, 0.0), 0.5) * pow(max(lit, 0.0), 0.25), uLimbDarken);

  vec3 albedo = uColor * uAlbedo;
  if (uHasColorMap > 0.5) albedo = sampleLonLat(uColorMap, d).rgb * uMapGain;

  vec3 radiance = albedo * shade * uSunIrr;
  gl_FragColor = vec4(scenicTonemap(radiance), 1.0);
  #include <colorspace_fragment>
}
`;

/** A 1x1 white texture so samplers are always bound. */
let blank = null;
export function blankTexture() {
  if (!blank) { blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); blank.needsUpdate = true; }
  return blank;
}

/**
 * @param {Object} body catalog descriptor
 * @param {Object} surface record from src/data/surfaces.js (surfaceOf)
 * @param {number[]} radiiRel semi-axes relative to the equatorial radius, [1, b/a, c/a]
 */
export function createBodyMaterial(body, surface, radiiRel = [1, 1, 1]) {
  return new THREE.ShaderMaterial({
    name: `scenic-${body.id}`,
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      ...sharedUniforms(),
      uSunDirObj: { value: new THREE.Vector3(1, 0, 0) },
      uSunIrr: { value: 1 },
      uCamPosObj: { value: new THREE.Vector3(0, 0, 10) },
      uRadii: { value: new THREE.Vector3(...radiiRel) },
      uColor: { value: new THREE.Color(body.color) },
      uColorMap: { value: blankTexture() },
      uHasColorMap: { value: 0 },
      // a matte white disc at full phase has geometric albedo 2/3, so scale the plain colour to the body's albedo
      uAlbedo: { value: Math.min(1.6, surface.albedo / 0.3) },
      uMapGain: { value: 1.25 },
      uTerminator: { value: surface.terminator },
      uLunar: { value: surface.lunar },
      uLimbDarken: { value: surface.limbDarken },
    },
  });
}

/**
 * Per-frame inputs (see the header).
 * @param {THREE.ShaderMaterial} material
 * @param {{sunDirObj:number[], sunIrr:number, camPosObj:number[], colorMap:THREE.Texture|null}} p
 */
export function updateBodyMaterial(material, p) {
  const u = material.uniforms;
  u.uSunDirObj.value.fromArray(p.sunDirObj);
  u.uSunIrr.value = p.sunIrr;
  u.uCamPosObj.value.fromArray(p.camPosObj);
  u.uColorMap.value = p.colorMap ?? blankTexture();
  u.uHasColorMap.value = p.colorMap ? 1 : 0;
}
