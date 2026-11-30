/** Stable identifier shared by Queen packs, motion banks, and Worker messages. */
export const QUEENS_MOTION_LAYOUT_ID = 0x51a7_c301 as const;

/** Full canonical yaw/pitch span corresponding to one normalized source-axis unit. */
export const QUEENS_NORMALIZED_AXIS_UNIT_SPAN = 80 as const;

export const QUEENS_HEAD_MOTION_CHANNEL_COUNT = 19 as const;

export const QUEENS_HEAD_MOTION_CHANNEL_0 = 0 as const; // eyeClose
export const QUEENS_HEAD_MOTION_CHANNEL_1 = 1 as const; // eyeHorizontal, final rig direction
export const QUEENS_HEAD_MOTION_CHANNEL_2 = 2 as const; // eyeVertical, final rig direction
export const QUEENS_HEAD_MOTION_CHANNEL_3 = 3 as const; // yaw, final rig-unit delta
export const QUEENS_HEAD_MOTION_CHANNEL_4 = 4 as const; // pitch, final rig-unit delta
export const QUEENS_HEAD_MOTION_CHANNEL_5 = 5 as const; // roll, final rig units
export const QUEENS_HEAD_MOTION_CHANNEL_6 = 6 as const; // signed brow
export const QUEENS_HEAD_MOTION_CHANNEL_7 = 7 as const; // mouthOpen
export const QUEENS_HEAD_MOTION_CHANNEL_8 = 8 as const; // mouthWiden
export const QUEENS_HEAD_MOTION_CHANNEL_9 = 9 as const; // mouthCornerVertical
export const QUEENS_HEAD_MOTION_CHANNEL_10 = 10 as const; // lipVerticalStretch
export const QUEENS_HEAD_MOTION_CHANNEL_11 = 11 as const; // translateX
export const QUEENS_HEAD_MOTION_CHANNEL_12 = 12 as const; // translateY
export const QUEENS_HEAD_MOTION_CHANNEL_13 = 13 as const; // scale delta
export const QUEENS_HEAD_MOTION_CHANNEL_14 = 14 as const; // bodyTilt, final radians
export const QUEENS_HEAD_MOTION_CHANNEL_15 = 15 as const; // left wink, anatomical side
export const QUEENS_HEAD_MOTION_CHANNEL_16 = 16 as const; // right wink, anatomical side
export const QUEENS_HEAD_MOTION_CHANNEL_17 = 17 as const; // left corner lift, signed
export const QUEENS_HEAD_MOTION_CHANNEL_18 = 18 as const; // right corner lift, signed

export type QueensHeadMotionChannel =
  | typeof QUEENS_HEAD_MOTION_CHANNEL_0
  | typeof QUEENS_HEAD_MOTION_CHANNEL_1
  | typeof QUEENS_HEAD_MOTION_CHANNEL_2
  | typeof QUEENS_HEAD_MOTION_CHANNEL_3
  | typeof QUEENS_HEAD_MOTION_CHANNEL_4
  | typeof QUEENS_HEAD_MOTION_CHANNEL_5
  | typeof QUEENS_HEAD_MOTION_CHANNEL_6
  | typeof QUEENS_HEAD_MOTION_CHANNEL_7
  | typeof QUEENS_HEAD_MOTION_CHANNEL_8
  | typeof QUEENS_HEAD_MOTION_CHANNEL_9
  | typeof QUEENS_HEAD_MOTION_CHANNEL_10
  | typeof QUEENS_HEAD_MOTION_CHANNEL_11
  | typeof QUEENS_HEAD_MOTION_CHANNEL_12
  | typeof QUEENS_HEAD_MOTION_CHANNEL_13
  | typeof QUEENS_HEAD_MOTION_CHANNEL_14
  | typeof QUEENS_HEAD_MOTION_CHANNEL_15
  | typeof QUEENS_HEAD_MOTION_CHANNEL_16
  | typeof QUEENS_HEAD_MOTION_CHANNEL_17
  | typeof QUEENS_HEAD_MOTION_CHANNEL_18;

/** The public pose layout is the common face-control prefix of head motion. */
export const QUEENS_POSE_CHANNEL_COUNT = 11 as const;
