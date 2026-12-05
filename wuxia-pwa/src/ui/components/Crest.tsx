import { robeStripe, type SectFace } from "../world/worldView";
import { Art } from "./Art";
import "../styles/world.css";

/** A sect's crest picture. `size` is one of the icon sizes of the stylesheet. */
export function Crest({ face, size = 48 }: { face: Pick<SectFace, "emblem" | "name">; size?: 22 | 28 | 32 | 48 }) {
  return <Art path={face.emblem} alt="" className={`icon icon-${size} crest`} />;
}

/** The robe and its trim as a visible stripe; the words of the robe are beside it, so colour is never alone. */
export function RobeSwatch({ colors }: { colors: SectFace["colors"] }) {
  return <span className="robe-swatch" aria-hidden="true" style={{ background: robeStripe(colors) }} />;
}
