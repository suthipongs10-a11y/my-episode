// Where each place sits on ui/ui_map_village.webp, in percent of the picture's
// width and height (measured from the picture). Layout only: which places
// exist, whether they can be entered and why not all come from the engine's
// travelOptions(); a place with no entry here simply has no dot on the picture
// and still appears in the list under it.

export type LabelSide = "top" | "bottom" | "left" | "right";

export interface MapSpot {
  x: number;
  y: number;
  /** Which side of the dot its name is written on, chosen so names do not land on neighbouring dots. */
  label: LabelSide;
  /**
   * A few pixels the touch target is moved, not the dot's picture position.
   * Two targets 44px square must be 8px apart; at a 360px screen the market
   * and the apothecary are 6.4px apart without it.
   */
  nudge?: { x?: number; y?: number };
}

export const MAP_PICTURE = "ui/ui_map_village.webp";
/** Width : height of the picture. */
export const MAP_ASPECT = "3 / 2";

export const MAP_SPOTS: Readonly<Record<string, MapSpot>> = {
  village_square: { x: 48, y: 45, label: "bottom" },
  home: { x: 40, y: 75, label: "bottom" },
  inn: { x: 17, y: 47, label: "bottom" },
  market: { x: 80, y: 46, label: "right", nudge: { y: -2 } },
  apothecary: { x: 70, y: 67, label: "bottom", nudge: { y: 2 } },
  sect_yard: { x: 50, y: 14, label: "right" },
  forest: { x: 13, y: 18, label: "bottom" },
  tomb: { x: 85, y: 18, label: "bottom" },
};
