"use strict";
/**
 * Same-day technician assignment lookup for dispatcher partial-pickup override.
 * Assignment SoT is technicianDayReleases.jobIds for today UTC.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PARTIAL_PICKUP_OVERRIDE_NEEDS_TECH = void 0;
exports.jobIdsIncludeAssignedJob = jobIdsIncludeAssignedJob;
exports.isJobAssignedToTechnicianToday = isJobAssignedToTechnicianToday;
const technicianSessionValidation_1 = require("./technicianSessionValidation");
exports.PARTIAL_PICKUP_OVERRIDE_NEEDS_TECH = "Assign a technician to this pickup job before the override can work.";
function jobIdsIncludeAssignedJob(jobIds, jobId) {
    if (!Array.isArray(jobIds) || !jobId.trim())
        return false;
    return jobIds.some((id) => typeof id === "string" && id.trim() === jobId.trim());
}
/** True when any technician has this job on today's UTC day-release. */
async function isJobAssignedToTechnicianToday(tx, db, jobId, releaseDate = (0, technicianSessionValidation_1.todayReleaseDateUtc)()) {
    const trimmedJobId = jobId.trim();
    if (!trimmedJobId)
        return false;
    const snap = await tx.get(db.collection("technicianDayReleases").where("releaseDate", "==", releaseDate));
    return snap.docs.some((doc) => jobIdsIncludeAssignedJob(doc.data()?.jobIds, trimmedJobId));
}
//# sourceMappingURL=pickupJobAssignment.js.map