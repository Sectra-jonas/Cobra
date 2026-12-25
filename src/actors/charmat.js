// Character materials: every character surface gets the shared character light and a per-material
// hit-flash uniform. Skin adds a cheap subsurface terminator tint, hair a Kajiya-Kay
// strand highlight (two shifted lobes along the strand direction taken from the UV frame).
//
// The character light separates actors from the set the way a film crew would, without a single
// extra scene light (every real light costs every lit pixel): a soft wrapped key from the camera
// side, colour bounced off the ground, and a kicker from behind that draws a crisp bright edge
// down one side. It is evaluated in the character shader only, from uniforms shared by every
// character, and fades out in close-ups, where the real lights of a cinematic do the work.
import * as THREE from 'three';

export const rimUniforms = {
  uRimColor: { value: new THREE.Color('#7fb6ff') },
  uRimStrength: { value: 0.22 },
  uRimPower: { value: 3.4 },
  uRimDir: { value: new THREE.Vector3(0.62, 0.55, -0.56).normalize() }, // world, toward the kicker
  uKeyDir: { value: new THREE.Vector3(-0.35, 0.45, 0.82).normalize() }, // world, toward the key
  uKeyColor: { value: new THREE.Color(0, 0, 0) },
  uBounceColor: { value: new THREE.Color(0, 0, 0) },
};

// Who is who at a glance: the heroes keep the level's own rim colour, every enemy type carries a
// hue of its own in its edge light (hot for most of the gang, so the hero is the one cool shape
// in a night scene). [edge hue, how far it replaces the level's rim colour, light gain]
const ROLES = {
  cobra: ['#ffffff', 0, 1.3], ingrid: ['#ffe9cf', 0.6, 0.95], slasher: ['#ff3a1c', 0.8, 1.0],
  thug: ['#ff9a2e', 0.8, 0.8], knifer: ['#ff3b30', 0.8, 0.85], gunner: ['#ff6a3a', 0.75, 0.75],
  bazooka: ['#ff4fb4', 0.85, 0.85], granny: ['#b277ff', 0.85, 0.8], axeman: ['#ff5524', 0.85, 0.95],
  biker: ['#ffd04a', 0.8, 0.85], grabber: ['#55f08a', 0.75, 0.8], bomber: ['#dbe25a', 0.8, 0.85],
};
const NEUTRAL = ['#ffffff', 0, 0.85];
let role = NEUTRAL;

/** Materials made after this belong to a character of that kind (called by the Rig constructor). */
export function beginRole(kind) { role = ROLES[kind] || NEUTRAL; }

/**
 * Sets the character light for a level. def.rim: { color, strength, dir?, }, def.charLight:
 * { key, keyDir?, bounce } (colours are multiplied by the *Amt fields; see the level headers).
 */
export function setCharacterLight(def = {}) {
  const U = rimUniforms, rim = def.rim || {}, cl = def.charLight || {};
  U.uRimColor.value.set(rim.color || '#7fb6ff');
  U.uRimStrength.value = rim.strength ?? 0.5;
  U.uRimDir.value.set(...(rim.dir || [0.62, 0.55, -0.56])).normalize();
  U.uKeyDir.value.set(...(cl.keyDir || [-0.35, 0.45, 0.82])).normalize();
  U.uKeyColor.value.set(cl.key || '#a9b8d8').multiplyScalar(cl.keyAmt ?? 1);
  U.uBounceColor.value.set(cl.bounce || '#50586a').multiplyScalar(cl.bounceAmt ?? 1);
}

const SKIN_DIFFUSE = `
	#ifdef CHAR_SKIN
	{
		float ndlRaw = dot( geometryNormal, directLight.direction );
		// light bleeding through the terminator, red-shifted like skin
		float band = smoothstep( -0.3, 0.05, ndlRaw ) * ( 1.0 - smoothstep( 0.0, 0.45, ndlRaw ) );
		vec3 sss = vec3( 0.55, 0.16, 0.08 ) * band * 0.55;
		reflectedLight.directDiffuse += ( irradiance + sss * directLight.color ) * BRDF_Lambert( material.diffuseColor );
	}
	#else
		reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	#endif`;

const HAIR_SPEC = `
	#ifdef CHAR_HAIR
	{
		vec3 H = normalize( directLight.direction + geometryViewDir );
		vec3 T1 = normalize( gHairT + geometryNormal * 0.12 );
		vec3 T2 = normalize( gHairT - geometryNormal * 0.22 );
		float d1 = dot( T1, H ), d2 = dot( T2, H );
		float s1 = pow( max( 0.0, sqrt( max( 0.0, 1.0 - d1 * d1 ) ) ), 90.0 );
		float s2 = pow( max( 0.0, sqrt( max( 0.0, 1.0 - d2 * d2 ) ) ), 34.0 );
		float wrapL = smoothstep( -0.15, 0.35, dot( geometryNormal, directLight.direction ) );
		vec3 tint = normalize( material.diffuseColor + 0.02 ) * 1.2;
		reflectedLight.directSpecular += directLight.color * wrapL * ( vec3( 0.03 ) * s1 + tint * 0.032 * s2 ) * gHairSpec;
	}
	#else
		reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
	#endif`;

let litChunk = null;
function lightsChunk() {
  if (!litChunk) {
    const src = THREE.ShaderChunk.lights_physical_pars_fragment;
    litChunk = 'vec3 gHairT = vec3( 0.0, 1.0, 0.0 );\nfloat gHairSpec = 1.0;\n' + src
      .replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );\n}', SKIN_DIFFUSE + '\n}')
      .replace('reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );', HAIR_SPEC);
  }
  return litChunk;
}

// World-space normal comes back out of view space by transposing the view rotation. The albedo
// gets a small floor: near-black cloth and leather still scatter a few percent of what hits
// them, and without it a black outfit stays a hole in the picture however hard it is lit.
const CHARACTER_LIGHT = /* glsl */`
        {
          vec3 cN = normalize( normal ), cV = normalize( vViewPosition );
          vec3 cW = ( vec4( cN, 0.0 ) * viewMatrix ).xyz;
          float edge = 1.0 - clamp( dot( cN, cV ), 0.0, 1.0 );
          float afar = 0.25 + 0.75 * smoothstep( 5.0, 15.0, length( vViewPosition ) );
          vec3 cAlb = diffuseColor.rgb * 0.85 + 0.02;
          float key = clamp( ( dot( cW, uKeyDir ) + 0.35 ) / 1.35, 0.0, 1.0 );
          float under = clamp( 0.35 - cW.y * 0.65, 0.0, 1.0 );
          outgoingLight += cAlb * ( uKeyColor * key * key + uBounceColor * under ) * uRole.w * afar;
          // the kicker: a lit band down the side that faces it (wide enough to survive a limb
          // that is ten pixels across), sharpened toward the outline, plus a thin all-round edge
          float kick = smoothstep( 0.12, 0.62, dot( cW, uRimDir ) ) * smoothstep( 0.1, 0.5, edge );
          float rim = kick * 1.15 * afar + pow( edge, uRimPower ) * 0.55;
          #ifdef CHAR_HAIR
            rim *= 0.5;
          #endif
          float cLum = dot( diffuseColor.rgb, vec3( 0.3, 0.55, 0.15 ) );
          vec3 rimCol = mix( uRimColor, uRole.rgb, uRoleMix ) * ( 0.55 + 1.3 * min( cLum, 0.6 ) );
          outgoingLight += rimCol * rim * uRimStrength * uRole.w;
          // a flash of light from the front, not a coat of white: skin, cloth and hair stay apart
          outgoingLight += uHitFlash * ( outgoingLight * 10.0 + diffuseColor.rgb * 16.0 + vec3( 0.9, 0.8, 0.7 ) );
        }
        #include <opaque_fragment>`;

/**
 * Injects the character light + hit flash (and optional skin / hair shading) into a standard
 * material. kind: '' | 'skin' | 'hair'
 */
export function addRim(material, kind = '') {
  material.userData.hit = material.userData.hit || { value: 0 };
  const hue = new THREE.Color(role[0]);
  const uRole = { value: new THREE.Vector4(hue.r, hue.g, hue.b, role[2]) }, uRoleMix = { value: role[1] };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, rimUniforms, { uRole, uRoleMix });
    shader.uniforms.uHitFlash = material.userData.hit;
    let fs = shader.fragmentShader;
    if (kind) {
      fs = (kind === 'skin' ? '#define CHAR_SKIN\n' : '#define CHAR_HAIR\n') + fs;
      fs = fs.replace('#include <lights_physical_pars_fragment>', lightsChunk());
      if (kind === 'hair') {
        // hair cards are double sided but shade with their authored (outward) normals on both faces
        fs = fs.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin
          .replace('normal *= faceDirection;', '')
          .replace('tbn[0] *= faceDirection;', '').replace('tbn[1] *= faceDirection;', ''));
        // strand direction = UV v-axis of the tangent frame built for the normal map
        fs = fs.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n\tgHairT = tbn[ 1 ] / max( length( tbn[ 1 ] ), 1e-4 );');
        // highlights break up along individual strands (strand texture luminance)
        fs = fs.replace('#include <map_fragment>', '#include <map_fragment>\n\t#ifdef USE_MAP\n\tgHairSpec = sampledDiffuseColor.r * sampledDiffuseColor.r * 1.8;\n\t#endif');
        // hair is a porous volume: damp environment sheen at grazing angles (keeps dark hair dark)
        fs = fs.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n\treflectedLight.indirectSpecular *= 0.12;');
      }
    }
    fs = fs
      .replace('#include <common>', `#include <common>
        uniform vec3 uRimColor, uRimDir, uKeyDir, uKeyColor, uBounceColor;
        uniform float uRimStrength, uRimPower, uHitFlash, uRoleMix;
        uniform vec4 uRole;`)
      .replace('#include <opaque_fragment>', CHARACTER_LIGHT);
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => 'rim3' + kind;
  return material;
}

export function charMat(color, roughness = 0.6, metalness = 0, extra = {}, kind = '') {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  return addRim(m, kind);
}

export function physMat(params, kind = '') {
  const m = new THREE.MeshPhysicalMaterial(params);
  return addRim(m, kind);
}
