import { Art } from "./Art";

/**
 * A picture of the hero doing what the page is about (art pack 15), heading the
 * page or a part of it. Nothing at all when there is no picture for it: the
 * page was complete without one.
 */
export function ActBanner({ art, caption, part }: { art: string | null; caption: string; part: string }) {
  if (!art) return null;
  return (
    <figure className="act-banner" data-part={part}>
      <Art path={art} alt={caption} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
