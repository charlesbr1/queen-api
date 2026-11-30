// Runtime deformation mirrors deformPhotoBody, which also serves as the CPU
// reference for calibrating the photographic lighting maps.
export const photoBodyVertexShader = `#version 300 es
  precision highp float;
  layout(location=0) in vec2 point;
  layout(location=1) in vec2 texcoord;
  layout(location=2) in vec2 texcoordBack;
  layout(location=3) in vec2 texcoordFront;
  layout(location=4) in vec4 armAndRibWeights;
  layout(location=5) in vec4 supportAndLiftWeights;
  layout(location=6) in vec4 trunkAndElbowWeights;
  layout(location=7) in vec3 surface;
  layout(location=8) in vec3 joints;
  layout(location=9) in float chestWeight;
  uniform vec2 viewportSize;
  uniform vec2 canvasInset;
  uniform vec3 camera;
  uniform float bodyCenter;
  uniform vec4 motion[5];
  uniform vec4 armRows[24];
  uniform vec4 hands[4];
  out vec2 uv;
  out vec2 uvBack;
  out vec2 uvFront;

  vec3 rotatePoint(vec3 p, int offset, float weight) {
    vec4 homogeneous = vec4(p, 1.0);
    vec3 rotated = vec3(dot(armRows[offset], homogeneous), dot(armRows[offset+1], homogeneous),
      dot(armRows[offset+2], homogeneous));
    return p + weight * (rotated - p);
  }

  vec2 armPosition(int side) {
    float blend = joints.z;
    vec2 arm = point;
    if (blend < 1.0) {
      int first = 12 * side;
      vec3 p = surface;
      if (blend > 0.0) p = rotatePoint(p, first, blend);
      if (joints.y > 0.0) p = rotatePoint(p, first+3, joints.y);
      if (joints.x > 0.0) p = rotatePoint(p, first+6, joints.x);
      p = rotatePoint(p, first+9, 1.0);
      arm = camera.xy + (p.xy - camera.xy) * (camera.z / (camera.z - p.z));
    }
    if (blend > 0.0) {
      vec4 hand = hands[2*side];
      vec4 axes = hands[2*side+1];
      vec2 fromWrist = point - hand.xy;
      vec2 projected = hand.zw + vec2(dot(axes.xy, fromWrist), dot(axes.zw, fromWrist));
      arm += blend * (projected - arm);
    }
    return arm;
  }

  void main() {
    uv = texcoord; uvBack = texcoordBack; uvFront = texcoordFront;
    int side = armAndRibWeights.x > armAndRibWeights.y ? 0 : 1;
    float weight = armAndRibWeights[side];
    float elbow = trunkAndElbowWeights.z * motion[1][side+2];
    vec2 deformed = point + vec2(side == 0 ? -elbow : elbow, -.19 * elbow);
    float mobility = supportAndLiftWeights.y;
    if (mobility != 0.0) {
      float towardLeg = side == 0 ? max(0.0, motion[0].z) : min(0.0, motion[0].z);
      vec2 displacement = vec2(1.65 * armAndRibWeights.z * motion[0].x
          + supportAndLiftWeights.x * motion[0].y - trunkAndElbowWeights.w * towardLeg,
        (1.65 * armAndRibWeights.w - 2.2 * weight) * motion[0].x + trunkAndElbowWeights.y * motion[2].w);
      displacement += trunkAndElbowWeights.x * motion[0].zw;
      float liftBlend = smoothstep(-132.0, 132.0, point.x - bodyCenter);
      float shrug = mix(motion[1].x, motion[1].y, liftBlend);
      displacement += supportAndLiftWeights.zw * shrug;
      displacement.y -= chestWeight * mix(motion[4].x, motion[4].y, liftBlend);
      if (weight != 0.0 && (int(motion[3].w) & (1 << side)) != 0) {
        displacement += weight * (armPosition(side) - point);
      }
      if (point.y < 145.0) {
        float across = point.x - bodyCenter;
        float neckWeight = (1.0 - smoothstep(49.0, 145.0, point.y))
          * (1.0 - smoothstep(126.0, 208.0, abs(across)));
        vec3 neck = vec3(1.0, across, point.y);
        displacement = displacement * (1.0 - motion[4].z * neckWeight)
          + neckWeight * vec2(dot(motion[2].xyz, neck), dot(motion[3].xyz, neck));
      }
      deformed += mobility * displacement;
    }
    vec2 p = (deformed + canvasInset) / viewportSize;
    gl_Position = vec4(2.0*p.x-1.0, 1.0-2.0*p.y, 0.0, 1.0);
  }
`;
