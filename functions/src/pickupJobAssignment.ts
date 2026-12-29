/**
 * Same-day technician assignment lookup for dispatcher partial-pickup override.
 * Assignment SoT is technicianDayReleases.jobIds for today UTC.
 */

import type { Firestore, Transaction } from "firebase-admin/firestore";
import { todayReleaseDateUtc } from "./technicianSessionValidation";

export const PARTIAL_PICKUP_OVERRIDE_NEEDS_TECH =
  "Assign a technician to this pickup job before the override can work.";

export function jobIdsIncludeAssignedJob(
  jobIds: unknown,
  jobId: string,
): boolean {
  if (!Array.isArray(jobIds) || !jobId.trim()) return false;
  return jobIds.some(
    (id) => typeof id === "string" && id.trim() === jobId.trim(),
  );
}

/** True when any technician has this job on today's UTC day-release. */
export async function isJobAssignedToTechnicianToday(
  tx: Transaction,
  db: Firestore,
  jobId: string,
  releaseDate: string = todayReleaseDateUtc(),
): Promise<boolean> {
  const trimmedJobId = jobId.trim();
  if (!trimmedJobId) return false;
  const snap = await tx.get(
    db.collection("technicianDayReleases").where("releaseDate", "==", releaseDate),
  );
  return snap.docs.some((doc) =>
    jobIdsIncludeAssignedJob(doc.data()?.jobIds, trimmedJobId),
  );
}
