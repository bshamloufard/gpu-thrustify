// Indices follow the native physics model. Angles are clockwise from up.
export const jets = [
  { name: "Lift left", corner: "Bottom left", x: -72, y: 24, angle: 0 },
  { name: "Lift right", corner: "Bottom right", x: 72, y: 24, angle: 0 },
  { name: "Down left", corner: "Top left", x: -72, y: -24, angle: 180 },
  { name: "Down right", corner: "Top right", x: 72, y: -24, angle: 180 },
  { name: "Lower left", corner: "Bottom left", x: -72, y: 24, angle: 120 },
  { name: "Lower right", corner: "Bottom right", x: 72, y: 24, angle: -120 },
  { name: "Upper left", corner: "Top left", x: -72, y: -24, angle: 60 },
  { name: "Upper right", corner: "Top right", x: 72, y: -24, angle: -60 },
];
