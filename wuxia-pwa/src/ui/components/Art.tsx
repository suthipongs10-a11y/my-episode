import { useState } from "react";
import registryJson from "../../data/art-manifest.json";
import { resolveArt, type ArtRegistry } from "../art";

const registry: ArtRegistry = registryJson;

interface ArtProps {
  /** Path under public/assets, e.g. "monster/m01_rat_ironfang.webp". */
  path: string;
  alt: string;
  className?: string;
}

// The one way any screen shows a picture. A picture that is not registered, or
// that fails to load, becomes a coloured box with its code on it, so a missing
// image never breaks the game (CLAUDE.md rule 6).
export function Art({ path, alt, className }: ArtProps) {
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const info = resolveArt(path, registry);
  const extra = className ? ` ${className}` : "";

  if (info.kind === "image" && failedPath !== path) {
    return (
      <img
        className={`art art-image${extra}`}
        src={info.url}
        width={info.width}
        height={info.height}
        alt={alt}
        onError={() => setFailedPath(path)}
      />
    );
  }

  const placeholder = resolveArt(path, { version: 1, files: {} });
  if (placeholder.kind !== "placeholder") throw new Error("unreachable");
  return (
    <div
      className={`art art-placeholder${extra}`}
      role="img"
      aria-label={alt}
      style={{ aspectRatio: placeholder.aspectRatio, background: placeholder.color }}
    >
      <span className="art-label">{placeholder.label}</span>
    </div>
  );
}

/** Whether a picture is in the art registry. The effect layer draws nothing for one that is not. */
export function isRegisteredArt(path: string): boolean {
  return resolveArt(path, registry).kind === "image";
}
