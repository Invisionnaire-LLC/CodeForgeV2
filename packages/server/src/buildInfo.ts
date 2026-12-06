export type BuildKind = "dev" | "installed";

// Replaced by the release bundler. Running from source is always a dev build, so a checkout can
// never open an installed build's data directory by accident.
declare const __CODEFORGE_BUILD_KIND__: string | undefined;

export const buildKind: BuildKind =
  typeof __CODEFORGE_BUILD_KIND__ !== "undefined" && __CODEFORGE_BUILD_KIND__ === "installed"
    ? "installed"
    : "dev";
