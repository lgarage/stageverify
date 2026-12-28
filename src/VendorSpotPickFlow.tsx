import { useCallback, useEffect, useMemo, useState } from "react";
import {
  firestoreDataService,
  listGloballyAssignedStagingLocationIdsForDelivery,
  mapOccupancyByLocationId,
  type StagingLocationOccupant,
} from "./dispatcher/firestoreService";
import {
  getAllStagingLocationIds,
  isLocationActive,
  type DeliveryOrder,
  type StagingLocation,
} from "./dispatcher/models";
import { sortStagingLocationsForList } from "./dispatcher/stagingMapSync";
import { isStagingLocationOccupiedError } from "./dispatcher/stagingOccupancy";
import { isVendorSessionError } from "./vendorSessionErrors";

interface VendorSpotPickFlowProps {
  delivery: DeliveryOrder;
  scannedLocationCode?: string | null;
  onRecorded: (delivery: DeliveryOrder, location: StagingLocation) => void;
  onClose: () => void;
}

function plannedIds(delivery: DeliveryOrder): Set<string> {
  const ids = new Set<string>();
  for (const id of delivery.plannedStagingLocationIds ?? []) {
    if (typeof id === "string" && id.trim()) ids.add(id.trim());
  }
  return ids;
}

export function VendorSpotPickFlow({
  delivery,
  scannedLocationCode,
  onRecorded,
  onClose,
}: VendorSpotPickFlowProps) {
  const [locations, setLocations] = useState<StagingLocation[]>([]);
  const [occupancy, setOccupancy] = useState<
    Record<string, StagingLocationOccupant>
  >({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ownIds = useMemo(
    () => new Set(getAllStagingLocationIds(delivery)),
    [delivery],
  );
  const planned = useMemo(() => plannedIds(delivery), [delivery]);

  const loadSpots = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [all, occ, assigned] = await Promise.all([
        firestoreDataService.listStagingLocations(),
        mapOccupancyByLocationId(delivery.id),
        listGloballyAssignedStagingLocationIdsForDelivery(delivery.id),
      ]);
      setOccupancy(occ);
      const eligible = all.filter((loc) => {
        if (!isLocationActive(loc)) return false;
        if (ownIds.has(loc.id) || planned.has(loc.id)) return true;
        if (occ[loc.id]) return false;
        if (assigned.has(loc.id)) return false;
        return true;
      });
      const sorted = sortStagingLocationsForList(eligible);
      setLocations(sorted);
      const scanned = scannedLocationCode?.trim().toUpperCase();
      const scannedMatch = scanned
        ? sorted.find((loc) => loc.code.trim().toUpperCase() === scanned)
        : undefined;
      const plannedMatch = sorted.find((loc) => planned.has(loc.id));
      setSelectedId(scannedMatch?.id ?? plannedMatch?.id ?? null);
    } catch {
      setError("Could not load staging spots. Try again.");
    } finally {
      setLoading(false);
    }
  }, [delivery.id, ownIds, planned, scannedLocationCode]);

  useEffect(() => {
    void loadSpots();
    // Load once when the sheet opens for this delivery.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delivery.id]);

  const handleConfirm = async () => {
    if (!selectedId) return;
    const location = locations.find((loc) => loc.id === selectedId);
    if (!location) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await firestoreDataService.updateStagingLocation(
        delivery.id,
        location.id,
      );
      onRecorded(
        updated?.delivery ?? { ...delivery, stagingLocationId: location.id },
        location,
      );
      onClose();
    } catch (err: unknown) {
      if (isStagingLocationOccupiedError(err) || isVendorSessionError(err)) {
        setError(err.message);
      } else {
        setError("Could not save that spot. Try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60"
      onClick={onClose}
    >
      <div
        className="rounded-t-2xl border-t border-border bg-bg-primary px-4 pt-5 pb-[calc(env(safe-area-inset-bottom,16px)+20px)] max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        data-testid="vendor-spot-pick-flow"
      >
        <h2 className="text-lg font-bold text-text-primary text-center">
          Where did you put it?
        </h2>
        <p className="text-sm text-text-secondary text-center mt-1 mb-5">
          Tap the spot you used for this job.
        </p>
        {error && (
          <p
            className="text-sm text-accent-red text-center mb-3"
            role="alert"
            data-testid="vendor-spot-pick-error"
          >
            {error}
          </p>
        )}
        {loading ? (
          <p className="text-sm text-text-secondary text-center py-8">
            Loading spots…
          </p>
        ) : locations.length === 0 ? (
          <p className="text-sm text-text-secondary text-center py-8">
            No empty spots are available right now.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {locations.map((loc) => {
              const selected = selectedId === loc.id;
              const occupant = occupancy[loc.id];
              const occupiedByOther = Boolean(
                occupant && occupant.deliveryId !== delivery.id,
              );
              const plannedForJob = planned.has(loc.id) || ownIds.has(loc.id);
              return (
                <button
                  key={loc.id}
                  type="button"
                  disabled={occupiedByOther || saving}
                  onClick={() => setSelectedId(loc.id)}
                  data-testid={`vendor-spot-pick-${loc.code}`}
                  className={`min-h-[44px] rounded-xl border px-4 py-4 text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                    selected
                      ? "border-accent bg-accent/10 text-accent"
                      : occupiedByOther
                        ? "border-accent-red/40 bg-accent-red/5 text-text-secondary"
                        : "border-border bg-bg-surface text-text-primary"
                  }`}
                >
                  <span className="text-2xl font-bold font-mono">{loc.code}</span>
                  {loc.label && (
                    <span className="block text-xs text-text-secondary mt-1">
                      {loc.label}
                    </span>
                  )}
                  {plannedForJob && (
                    <span className="block text-xs text-accent mt-1">
                      Planned for this job
                    </span>
                  )}
                  {occupiedByOther && occupant && (
                    <span className="block text-xs text-accent-red mt-1">
                      In use — {occupant.orderNumber}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        <button
          type="button"
          disabled={!selectedId || saving || loading}
          onClick={() => void handleConfirm()}
          data-testid="vendor-spot-pick-confirm"
          className="mt-5 w-full rounded-xl bg-[#047857] py-4 text-base font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-50 active:scale-[0.98]"
        >
          {saving ? "Saving…" : "Use this spot"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="mt-2.5 w-full rounded-xl bg-bg-secondary py-4 text-base font-semibold text-text-primary hover:bg-bg-surface transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
