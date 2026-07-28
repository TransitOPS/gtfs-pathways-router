// @ts-check

import { deepCopyAndFreeze } from "./immutable.js";

/**
 * @typedef {"error" | "warning"} DiagnosticSeverity
 * @typedef {"blank_pathway_id" | "invalid_endpoint_location_type" | "missing_endpoint" | "unknown_pathway_mode" | "invalid_wheelchair_boarding" | "missing_coordinate" | "unresolvable_level" | "orphan_boarding_area" | "ill_formed_id" | "invalid_boarding_area_parent"} DiagnosticCode
 * @typedef {{
 *   readonly severity: DiagnosticSeverity;
 *   readonly code: DiagnosticCode;
 *   readonly entityType: string;
 *   readonly entityId: string | null;
 *   readonly message: string;
 *   readonly detail: Readonly<Record<string, unknown>> | null;
 * }} Diagnostic
 */

/**
 * @param {{
 *   severity: DiagnosticSeverity;
 *   code: DiagnosticCode;
 *   entityType: string;
 *   entityId: string | null;
 *   message: string;
 *   detail: Record<string, unknown> | null;
 * }} input
 * @returns {Diagnostic}
 */
export function createDiagnostic(input) {
  return /** @type {Diagnostic} */ (
    Object.freeze({
      severity: input.severity,
      code: input.code,
      entityType: input.entityType,
      entityId: input.entityId,
      message: input.message,
      detail:
        input.detail === null
          ? null
          : /** @type {Readonly<Record<string, unknown>>} */ (
              deepCopyAndFreeze(input.detail)
            ),
    })
  );
}
