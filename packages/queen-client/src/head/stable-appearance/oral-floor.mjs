/** The photographed oral floor follows the lower plane at its native height.
 * Opening uncovers/crops soft tissue instead of scaling it between tooth rows.
 * This is a material attachment, not a phonetic tongue or jaw reconstruction. */
export const ORAL_FLOOR_GLSL=`
uniform bool oralFloor;
float oralFloorCoordinate(float y,float bottom,vec2 band){return band.y-(bottom-y);}
`;
