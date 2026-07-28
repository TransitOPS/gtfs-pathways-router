/**
 * @typedef {"reading-directory" | "validating" | "decompressing" | "parsing"
 *   | "loading" | "building"} PipelineStage
 *
 * @typedef {Readonly<{
 *   name: string,
 *   role: "stops" | "pathways" | "levels",
 *   compressedBytes: number,
 *   uncompressedBytes: number,
 *   method: 0 | 8,
 *   depth: number,
 * }>} MemberInfo
 *
 * @typedef {Readonly<{
 *   severity: "error" | "warning",
 *   code: string,
 *   entityType: string,
 *   entityId: string | null,
 *   message: string,
 *   detail: Readonly<Record<string, unknown>> | null,
 * }>} Diagnostic
 *
 * @typedef {Readonly<{
 *   id: string,
 *   name: string,
 *   pathwayCount: number,
 * }>} StationInfo
 *
 * @typedef {Readonly<{
 *   arrivalStopId: string,
 *   durationSeconds: number,
 *   distanceMeters: number,
 *   generalizedCost: number,
 *   steps: ReadonlyArray<Readonly<{
 *     relativeDirection: string,
 *     streetName: string,
 *     distanceMeters: number,
 *     nameDerived: boolean,
 *   }>>,
 * }>} StationItinerary
 *
 * @typedef {Readonly<{
 *   platform: Readonly<{ id: string, name: string }>,
 *   status: "reachable" | "no_path",
 *   itinerary: StationItinerary | null,
 *   stepFreeItinerary: StationItinerary | null,
 * }>} PlatformRoute
 *
 * @typedef {Readonly<{
 *   id: string,
 *   name: string,
 *   platformRoutes: ReadonlyArray<PlatformRoute>,
 * }>} EntranceReport
 *
 * @typedef {Readonly<{
 *   station: Readonly<{ id: string, name: string }>,
 *   entrances: ReadonlyArray<EntranceReport>,
 *   entranceCount: number,
 *   platformCount: number,
 *   routeCount: number,
 *   reachableRouteCount: number,
 *   stepFreeRouteCount: number,
 * }>} StationReport
 *
 * @typedef {Readonly<StationInfo & {
 *   errorCount: number,
 *   warningCount: number,
 *   diagnostics: ReadonlyArray<Diagnostic>,
 * }>} StationDiagnosticSummary
 *
 * @typedef {Readonly<{
 *   stationCount: number,
 *   cleanStationCount: number,
 *   warningStationCount: number,
 *   errorStationCount: number,
 *   unassignedErrorCount: number,
 *   unassignedWarningCount: number,
 *   stations: ReadonlyArray<StationDiagnosticSummary>,
 *   unassignedDiagnostics: ReadonlyArray<Diagnostic>,
 * }>} DiagnosticSummary
 *
 * @typedef {Readonly<{
 *   sessionId: string,
 *   archiveBytes: number,
 *   members: ReadonlyArray<MemberInfo>,
 *   rowCounts: Readonly<{ stops: number, pathways: number, levels: number }>,
 *   stations: ReadonlyArray<StationInfo>,
 *   diagnosticSummary: DiagnosticSummary,
 *   diagnostics: ReadonlyArray<Diagnostic>,
 *   timings: Readonly<Record<PipelineStage | "total", number>>,
 *   bytes: Readonly<{
 *     sliced: number,
 *     decompressed: number,
 *     nestedInflated: number,
 *   }>,
 * }>} PipelineSummary
 *
 * @typedef {Readonly<{
 *   code: string,
 *   message: string,
 *   detail: Readonly<Record<string, unknown>> | null,
 * }>} PipelineErrorPayload
 */

/**
 * @typedef {Readonly<{ id: number, type: "load", file: File }>
 *   | Readonly<{ id: number, type: "cancel", sessionId: string }>
 *   | Readonly<{ id: number, type: "release", sessionId: string }>
 *   | Readonly<{ id: number, type: "station-report", sessionId: string,
 *                stationId: string }>
 *   | Readonly<{ id: number, type: "capabilities" }>} WorkerRequest
 *
 * @typedef {Readonly<{ id: number, ok: true, result: unknown }>
 *   | Readonly<{ id: number, ok: false, error: PipelineErrorPayload }>
 *   | Readonly<{ id: number, event: "progress",
 *                stage: PipelineStage, done: number, total: number | null }>} WorkerResponse
 */

export class PipelineError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [detail]
   */
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    this.detail = detail ?? null;
  }

  /** @returns {PipelineErrorPayload} */
  toPayload() {
    return { code: this.code, message: this.message, detail: this.detail };
  }
}
