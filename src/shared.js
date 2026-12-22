import * as THREE from 'three';

// ---------------------------------------------------------------- randomness
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent smoothing factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ------------------------------------------------------------ shared uniforms
export const SUN_DIR = new THREE.Vector3(-0.76, 0.56, 0.12).normalize();

export const U = {
  uTime: { value: 0 },
  uWind: { value: 0.5 },
  uPlayer: { value: new THREE.Vector3() },
  uFade: { value: 1 },
  uBrush: { value: null },
  uLeaf: { value: null },
};

export const lin = (hex) => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};
const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;

/** Cool haze that warms up when looking towards the sun. Shared by fog + sky. */
export const ATMOSPHERE_GLSL = /* glsl */ `
  const vec3 SUN_DIR = ${v3(SUN_DIR)};
  vec3 hazeColor(vec3 dir) {
    float s = max(dot(normalize(dir), SUN_DIR), 0.0);
    vec3 cool = mix(${lin('#93b6ec')}, ${lin('#a5aeea')}, smoothstep(-0.6, 0.7, dir.x));
    vec3 warm = ${lin('#ffd9ae')} * 1.08;
    return mix(cool, warm, 0.1 * s + 0.5 * pow(s, 5.0));
  }
`;

THREE.ShaderChunk.fog_pars_vertex = `
#ifdef USE_FOG
  varying vec3 vFogRay;
#endif`;
THREE.ShaderChunk.fog_vertex = `
#ifdef USE_FOG
  vFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`;
THREE.ShaderChunk.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vFogRay;
  ${ATMOSPHERE_GLSL}
#endif`;
THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  float fogDist = length(vFogRay);
  float fogY = cameraPosition.y + vFogRay.y;
  float fogD = fogDist * fogDensity * (1.0 + 0.55 * exp(-max(fogY, 0.0) * 0.28));
  float fogFactor = (1.0 - exp(-fogD * fogD)) * 0.97;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(vFogRay), fogFactor);
#endif`;

export const SWAY_PARS = /* glsl */ `
  attribute float sway;
  uniform float uTime;
  uniform float uWind;
`;
export const SWAY_BODY = /* glsl */ `
  #include <begin_vertex>
  {
    #ifdef USE_INSTANCING
      vec3 root = instanceMatrix[3].xyz;
    #else
      vec3 root = modelMatrix[3].xyz;
    #endif
    float ph = root.x * 0.13 + root.z * 0.17;
    float gust = 0.35 + uWind * 0.9;
    float a = sin(uTime * 0.9 + ph) + 0.5 * sin(uTime * 2.1 + ph * 2.7 + position.y);
    float b = cos(uTime * 0.75 + ph * 1.3) + 0.4 * sin(uTime * 2.6 + position.x * 1.7);
    transformed.xz += vec2(a, b) * sway * gust;
    transformed.y += sin(uTime * 1.7 + ph + position.x * 1.3 + position.z) * sway * 0.35 * gust;
  }
`;

// Soft, wrapped light terminator: forms turn gently instead of snapping to black.
THREE.ShaderChunk.lights_lambert_pars_fragment = THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
  'saturate( dot( geometryNormal, directLight.direction ) )',
  'smoothstep( -0.28, 0.78, dot( geometryNormal, directLight.direction ) )',
);

/** Brush strokes laid over a surface in world space; they run down steep faces. */
const PAINT_PARS = /* glsl */ `
  uniform sampler2D uBrush;
  vec2 brushAt(vec3 p, vec3 n, float s) {
    vec3 w = pow(abs(n), vec3(4.0));
    w /= w.x + w.y + w.z;
    return (texture2D(uBrush, p.yz * s).rg * w.x + texture2D(uBrush, p.xz * s).rg * w.y + texture2D(uBrush, p.yx * s).rg * w.z) * 2.0 - 1.0;
  }
`;

/** Dissolve whatever stands between camera and player. */
export const fadeGlsl = (width = 1, near = 1) => /* glsl */ `
  if (uFade > 0.5) {
    vec3 toP = uPlayer - cameraPosition;
    float len = length(toP);
    vec3 axis = toP / len;
    float along = dot(vFogRay, axis);
    float off = length(vFogRay - axis * along);
    float hide = (1.0 - smoothstep(${(0.55 * width).toFixed(2)}, ${(1.25 * width).toFixed(2)}, off)) * step(0.0, along) * (1.0 - smoothstep(len * 0.72, len * 0.86, along));
    hide = max(hide, 1.0 - smoothstep(${(0.9 * near).toFixed(2)}, ${(2.4 * near).toFixed(2)}, length(vFogRay)));
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (hide > ign) discard;
  }`;

/** Light glowing through and catching on leaves and petals. */
export const leafGlow = (amount) => /* glsl */ `
  {
    float through = pow(max(dot(normalize(vFogRay), SUN_DIR), 0.0), 3.0);
    float facing = 0.5 + 0.5 * dot(normal, normalize((viewMatrix * vec4(SUN_DIR, 0.0)).xyz));
    outgoingLight += diffuseColor.rgb * vec3(1.25, 1.08, 0.5) * through * (0.35 + facing) * ${amount.toFixed(3)};
    outgoingLight += diffuseColor.rgb * vec3(1.15, 0.98, 0.5) * facing * facing * ${(amount * 0.4).toFixed(3)};
  }`;

/**
 * Vertex-coloured storybook material used across the world.
 *  paint - strength of the brush-stroke texture
 *  sway  - vertices with a `sway` attribute move with the wind
 *  leaf  - fake light transmission when seen against the sun
 *  soft  - ignore face orientation (thin petals and leaves)
 *  fade  - dissolve when standing between the camera and the player
 */
export function worldMaterial({ paint = 0.5, sway = false, leaf = 0, soft = false, fade = false, ...params } = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, ...params });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    if (sway) {
      sh.vertexShader = SWAY_PARS + sh.vertexShader.replace('#include <begin_vertex>', SWAY_BODY);
    }
    let f = sh.fragmentShader;
    if (soft) f = f.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    if (paint > 0) {
      f = PAINT_PARS + f.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec3 wp = cameraPosition + vFogRay;
        vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        vec2 b1 = brushAt(wp, wn, 0.11);
        vec2 b2 = brushAt(wp + 3.7, wn, 0.42);
        diffuseColor.rgb *= 1.0 + (b1.r * 0.42 + b2.r * 0.34) * ${paint.toFixed(2)};
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 1.0, 0.78), clamp(b1.g * 0.9 + b2.g * 0.4, -0.8, 0.8) * ${paint.toFixed(2)});
        normal = normalize(normal + (viewMatrix * vec4(b2.r, b1.g * 0.5, b2.g, 0.0)).xyz * ${(paint * 0.55).toFixed(3)});`,
      );
    }
    const body = (leaf > 0 ? leafGlow(leaf) : '') + (fade ? fadeGlsl() : '');
    sh.fragmentShader = 'uniform vec3 uPlayer;\nuniform float uFade;\n' + f.replace('#include <opaque_fragment>', body + '\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => `world-${paint}-${sway}-${leaf}-${soft}-${fade}`;
  return mat;
}
