// Whether this page was opened for testing: the address has ?dev=1. Read once,
// from the address and nowhere else, so a player cannot reach the tester's
// panel by anything they do inside the game.
export function readDevMode(search: string | undefined = globalThis.location?.search): boolean {
  try {
    return new URLSearchParams(search ?? "").get("dev") === "1";
  } catch {
    return false;
  }
}
