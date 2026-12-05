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

// ---------------------------------------------------------------------------
// Where each name is written. The dots are fixed (above); the names are not:
// another city's place names are longer than the home city's, so each name
// tries its preferred side first and then the others, and takes the first
// place where it stays on the picture and touches neither another name nor
// another dot. Pure, so it can be tested with any widths.

/** The width of the touch target around a dot (CSS --tap). */
export const MAP_TAP = 44;
/** The space a dot's picture takes (pin and glow), centred on the spot. */
export const MAP_PIN = 30;
/** Space kept between names, and between a name and the edge of the picture. */
export const MAP_LABEL_GAP = 3;
/** Widest a name may be before it wraps to a second line (CSS .hotspot-label max-width). */
export const MAP_LABEL_MAX_WIDTH = 104;

export interface LabelBox {
  id: string;
  /** Centre of the dot, in px from the picture's top-left. */
  cx: number;
  cy: number;
  /** Size of the written name. */
  w: number;
  h: number;
  prefer: LabelSide;
}

export interface LabelPlace {
  side: LabelSide;
  /** Horizontal shift (px) that keeps a name above or below its dot inside the picture. */
  dx: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const OTHER_SIDES: Readonly<Record<LabelSide, readonly LabelSide[]>> = {
  bottom: ["top", "right", "left"],
  top: ["bottom", "right", "left"],
  right: ["left", "bottom", "top"],
  left: ["right", "bottom", "top"],
};

/** Where a name of this size sits on a side of its dot, as CSS places it (see .label-* in screens.css). */
function boxFor(b: LabelBox, side: LabelSide, dx: number): Rect {
  const reach = MAP_TAP / 2 - 6;
  const side8 = MAP_TAP / 2 - 8;
  let left: number;
  let top: number;
  if (side === "bottom") {
    left = b.cx - b.w / 2 + dx;
    top = b.cy + reach;
  } else if (side === "top") {
    left = b.cx - b.w / 2 + dx;
    top = b.cy - reach - b.h;
  } else if (side === "right") {
    left = b.cx + side8;
    top = b.cy - b.h / 2;
  } else {
    left = b.cx - side8 - b.w;
    top = b.cy - b.h / 2;
  }
  return { left, top, right: left + b.w, bottom: top + b.h };
}

/** The box a placed name covers, px from the picture's top-left. */
export const labelRect = (b: LabelBox, place: LabelPlace): Rect => boxFor(b, place.side, place.dx);

const apart = (a: Rect, b: Rect, gap: number): boolean =>
  a.right + gap <= b.left || b.right + gap <= a.left || a.bottom + gap <= b.top || b.bottom + gap <= a.top;

const overlapArea = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

const pinBox = (b: LabelBox): Rect => ({ left: b.cx - MAP_PIN / 2, top: b.cy - MAP_PIN / 2, right: b.cx + MAP_PIN / 2, bottom: b.cy + MAP_PIN / 2 });

/** The sides and shifts for these names on a picture `width` x `height` px. */
export function placeLabels(boxes: readonly LabelBox[], width: number, height: number): Record<string, LabelPlace> {
  const pins = boxes.map(pinBox);
  const inside = (r: Rect) => r.left >= MAP_LABEL_GAP - 0.01 && r.top >= MAP_LABEL_GAP - 0.01 && r.right <= width - MAP_LABEL_GAP + 0.01 && r.bottom <= height - MAP_LABEL_GAP + 0.01;
  /** The best side for box `i` against what is already written (`rects`; null for a name not placed yet). */
  const choose = (i: number, rects: readonly (Rect | null)[]) => {
    const b = boxes[i]!;
    let best: { place: LabelPlace; rect: Rect; cost: number } | null = null;
    for (const side of [b.prefer, ...OTHER_SIDES[b.prefer]]) {
      let dx = 0;
      let rect = boxFor(b, side, 0);
      if (side === "top" || side === "bottom") {
        // slide along the edge it overflows, keeping the dot under the name
        if (rect.left < MAP_LABEL_GAP) dx = MAP_LABEL_GAP - rect.left;
        else if (rect.right > width - MAP_LABEL_GAP) dx = width - MAP_LABEL_GAP - rect.right;
        rect = boxFor(b, side, dx);
      }
      const others = [...rects.filter((r, k): r is Rect => r !== null && k !== i), ...pins.filter((_, k) => k !== i)];
      const hits = others.reduce((sum, o) => sum + overlapArea(rect, o) + (apart(rect, o, MAP_LABEL_GAP) ? 0 : 1), 0);
      const cost = hits + (inside(rect) ? 0 : 1000);
      if (best === null || cost < best.cost) best = { place: { side, dx: Math.round(dx * 10) / 10 }, rect, cost };
      if (cost === 0) break;
    }
    return best!;
  };
  const rects: (Rect | null)[] = boxes.map(() => null);
  const places: LabelPlace[] = [];
  boxes.forEach((_, i) => {
    const c = choose(i, rects);
    places[i] = c.place;
    rects[i] = c.rect;
  });
  // A name placed early may have taken the room a later one needed: settle each again against all the others until nothing moves.
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    boxes.forEach((_, i) => {
      const c = choose(i, rects);
      if (c.place.side !== places[i]!.side || c.place.dx !== places[i]!.dx) moved = true;
      places[i] = c.place;
      rects[i] = c.rect;
    });
    if (!moved) break;
  }
  return Object.fromEntries(boxes.map((b, i) => [b.id, places[i]!]));
}
