/**
 * In the order of the physics. Positions are px from the middle of the button, y down.
 * Each one pushes in the direction of its angle, clockwise from up.
 */
export const jets = [
  { label: "Bottom left vertical jet", x: -72, y: 24, angle: 0 },
  { label: "Bottom right vertical jet", x: 72, y: 24, angle: 0 },
  { label: "Top left vertical jet", x: -72, y: -24, angle: 180 },
  { label: "Top right vertical jet", x: 72, y: -24, angle: 180 },
  { label: "Bottom left side jet", x: -72, y: 24, angle: 120 },
  { label: "Bottom right side jet", x: 72, y: 24, angle: -120 },
  { label: "Top left side jet", x: -72, y: -24, angle: 60 },
  { label: "Top right side jet", x: 72, y: -24, angle: -60 },
];

export function isVertical(jet: number) {
  return jet < 4;
}
