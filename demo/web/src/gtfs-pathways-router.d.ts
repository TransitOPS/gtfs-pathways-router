declare module "gtfs-pathways-router" {
  export function load(rows: {
    stops: Array<Record<string, string>>;
    pathways: Array<Record<string, string>>;
    levels: Array<Record<string, string>>;
  }): {
    feed: unknown;
    diagnostics: Array<import("./contracts.js").Diagnostic>;
  };

  export function build(feed: unknown): {
    graph: unknown;
    diagnostics: Array<import("./contracts.js").Diagnostic>;
  };

  export function plan(
    graph: unknown,
    request: { from: string; to: string; wheelchair?: boolean },
  ): {
    durationSeconds: number;
    distanceMeters: number;
    generalizedCost: number;
    steps: Array<{
      relativeDirection: string;
      streetName: string;
      distanceMeters: number;
      nameDerived: boolean;
    }>;
  };
}
