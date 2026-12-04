/** Shared GLSL chunks. */
export const NOISE = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),u.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }
`;

/**
 * Release order for a character's disintegration: 0 = first to go, 1 = last.
 * MUST be identical in the cutout fragment shader and the particle vertex shader so that
 * a pixel disappears exactly when its particle is released.
 */
export const RELEASE = /* glsl */ `
uniform vec2 uFace;
float releaseOrder(vec2 uv, float edge){
  float n = fbm(uv * 7.0);
  float toFace = 1.0 - clamp(length((uv - uFace) * vec2(1.0, 0.85)) * 1.25, 0.0, 1.0); // 1 at her face
  return clamp(0.62 * toFace + 0.13 * edge + 0.25 * n, 0.0, 1.0);
}
`;
