import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
} from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  normalizeLocationScanHash,
  readLocationScanParams,
} from "./receiveQrUrls";
import {
  getJobVendorDeliveriesClient,
  getLocationPublicBrandingClient,
  getVendorReceiveDetailsClient,
  getVendorRunDeliveriesClient,
  markVendorDeliveriesBulkClient,
  recordTechnicianJobOpenClient,
  recordVendorLocationScanClient,
} from "./phase2CallableClients";
import type {
  DeliveryDetails,
  DeliveryOrder,
  JobVendorDeliverySummary,
  StagingLocation,
  VendorRunDeliverySummary,
} from "./dispatcher/models";
import { VendorSpotPickFlow } from "./VendorSpotPickFlow";
import {
  LocationScanPinGate,
  type LocationScanPinVerifiedPayload,
} from "./LocationScanPinGate";
import { ManagementCatchAllHub } from "./ManagementCatchAllHub";
import {
  bindTechnicianSessionToJob,
  clearTechnicianPinSession,
  getActiveTechnicianSession,
  getTechnicianSessionToken,
  isTechnicianPinSessionValid,
} from "./technicianPinSession";
import {
  clearManagementPinSession,
  getManagementSessionPermissions,
  isManagementPinSessionValid,
} from "./managementPinSession";
import { getTechnicianReleasedJobsClient } from "./phase2CallableClients";
import type { TechnicianReleasedJobSummary } from "./dispatcher/models";
import {
  readReleasedJobsCache,
  writeReleasedJobsCache,
} from "./technicianReleasedJobsCache";
import {
  clearVendorRunDeliveriesCache,
  fingerprintVendorRunPin,
  linkVendorRunDeliveriesCachePin,
  readLastVendorRunDeliveriesCache,
  readVendorRunDeliveriesCache,
  readVendorRunDeliveriesCacheForSubmit,
  writeVendorRunDeliveriesCache,
} from "./vendorRunDeliveriesCache";
import { stashTechnicianJobShell } from "./technicianJobShell";
import type { VendorIssueTarget } from "./VendorIssueModal";
import { VendorItemDisplayLines } from "./VendorItemDisplayLines";
import type { VendorUnplannedCompletePayload } from "./VendorUnplannedDeliveryFlow";
import { deliveryDetailsFromVendorPinBootstrap } from "./dispatcher/vendorPinBootstrap";
import {
  bridgeJobSessionToDelivery,
  bridgeVendorRunSessionToDelivery,
  clearJobPinSession,
  clearVendorRunPinSession,
  clearVendorUnplannedPinSession,
  getJobPinSession,
  getJobSessionToken,
  getActiveJobPinSession,
  getActiveVendorRunSession,
  getActiveVendorUnplannedSession,
  getVendorRunPinSession,
  getVendorRunSessionToken,
  getVendorUnplannedPinSession,
  getVendorUnplannedSessionToken,
  isJobPinSessionValid,
  isVendorRunPinSessionValid,
  isVendorUnplannedPinSessionValid,
  setVendorRunPinSession,
  setVendorUnplannedPinSession,
} from "./vendorPinSession";
import {
  locationScanHistoryPath,
  readLocationScanHistoryView,
  type LocationScanHistoryView,
} from "./locationScanHistory";
import { requestLeftoverReceiveCollapse } from "./locationScanHistoryCollapse";
import { isVendorSessionError } from "./vendorSessionErrors";
import { PublicNetworkErrorPanel } from "./PublicNetworkErrorPanel";
import { isOutsideShopGeofence } from "./geofence";
import { VendorDeliveriesLanding } from "./VendorDeliveriesLanding";
import { VendorRunSearchField } from "./VendorRunSearchField";
import { VendorCompactDeliveryCard } from "./VendorCompactDeliveryCard";
import {
  deriveVendorItemLineStatus,
  deriveVendorOrderFulfillmentLabel,
  vendorFulfillmentTone,
} from "./dispatcher/vendorJobCardStatus";
import {
  mergeVendorVisibleCompletedRows,
  orderVendorJobsDeliveredLast,
  partitionVendorRunDeliveries,
  patchVendorRunCompleteRows,
} from "./dispatcher/vendorJobListOrder";
import { filterVendorRunDeliveriesBySearch } from "./dispatcher/vendorRunListSearch";
import { reduceVendorCompleteConfirm } from "./dispatcher/vendorCompleteConfirm";
import {
  createVendorRunDetailsCache,
  enrichVendorRunFulfillment,
  invalidateVendorRunDetailsCache,
  vendorRunFulfillmentUsesPhysicalFallback,
  yieldToNextPaint,
} from "./dispatcher/vendorRunFulfillmentHydration";
import { startVendorLoginCfKeepalive } from "./vendorCfWarmupShared";
import { warmupGetVendorRunDeliveries } from "./warmupGetVendorRunDeliveries";
import { warmupResolveLocationScanPin } from "./warmupResolveLocationScanPin";
import { VendorPinDebugOverlay } from "./VendorPinDebugOverlay";
import {
  initVendorPinDebug,
  isVendorPinDebugEnabled,
  markVendorPinDebug,
} from "./vendorPinDebugTimeline";

function warmupVendorLoginCloudFunctions(): void {
  warmupResolveLocationScanPin();
  warmupGetVendorRunDeliveries();
}

const LazyVendorIssueModal = lazy(() =>
  import("./VendorIssueModal").then((m) => ({ default: m.VendorIssueModal })),
);
const LazyVendorUnplannedDeliveryFlow = lazy(() =>
  import("./VendorUnplannedDeliveryFlow").then((m) => ({
    default: m.VendorUnplannedDeliveryFlow,
  })),
);
const LazyVendorDeliveredHub = lazy(() =>
  import("./VendorDeliveredHub").then((m) => ({ default: m.VendorDeliveredHub })),
);

type Step =
  | "loading"
  | "missing"
  | "pin"
  | "list"
  | "vendor-list"
  | "unplanned"
  | "tech-list"
  | "mgmt-landing"
  | "mgmt-hub"
  | "hub"
  | "done";
type SessionScope = "job" | "vendor" | "vendor_unplanned" | null;
type VendorPinLoadingPhase =
  | "idle"
  | "checking-pin"
  | "loading-deliveries"
  | "still-loading";

const VENDOR_PIN_SLOW_THRESHOLD_MS = 9_000;

interface LocationBranding {
  code: string;
  label: string;
  type: string;
}

interface VendorRunExpansionUpdate {
  preserveExpandedIds: Set<string>;
  collapseDeliveryIds: Set<string>;
  mergePreviousRows?: VendorRunDeliverySummary[];
}

type VendorScanFirestoreModule = typeof import("./dispatcher/firestoreService");

let vendorScanFirestorePromise: Promise<VendorScanFirestoreModule> | null = null;

function loadVendorScanFirestore(): Promise<VendorScanFirestoreModule> {
  vendorScanFirestorePromise ??= import("./dispatcher/firestoreService");
  return vendorScanFirestorePromise;
}

function isPostPinStep(step: Step): boolean {
  return (
    step === "list" ||
    step === "vendor-list" ||
    step === "hub" ||
    step === "done" ||
    step === "tech-list" ||
    step === "unplanned" ||
    step === "mgmt-landing" ||
    step === "mgmt-hub"
  );
}

export function LocationScanPage() {
  useEffect(() => {
    if (isVendorPinDebugEnabled()) {
      initVendorPinDebug();
    }
  }, []);

  return (
    <>
      <VendorPinDebugOverlay />
      <LocationScanPageInner />
    </>
  );
}

function LocationScanPageInner() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  normalizeLocationScanHash();

  const { loc: locationCode } = readLocationScanParams(searchParams);
  const [hashSearch, setHashSearch] = useState(() =>
    typeof window === "undefined" ? "" : window.location.hash,
  );
  const historyView = useMemo(() => {
    const raw = hashSearch.includes("?")
      ? hashSearch.slice(hashSearch.indexOf("?") + 1)
      : location.search.startsWith("?")
        ? location.search.slice(1)
        : location.search;
    return readLocationScanHistoryView(new URLSearchParams(raw));
  }, [hashSearch, location.search]);
  const appliedDeliveryIdRef = useRef<string | null>(null);
  const vendorRunDetailsCacheRef = useRef(createVendorRunDetailsCache());
  const vendorRunInFlightRef = useRef<string | null>(null);
  const vendorRunPaintedRef = useRef<string | null>(null);
  const vendorRunLoadGenerationRef = useRef(0);
  const firstCardRenderMarkedRef = useRef(false);
  const pendingPinFingerprintRef = useRef<string | null>(null);
  const vendorIdRef = useRef<string | null>(null);
  const vendorRunDeliveriesRef = useRef<VendorRunDeliverySummary[]>([]);
  const lastUiScreenRef = useRef<string | null>(null);
  const stopKeepaliveRef = useRef<(() => void) | null>(null);
  const vendorPinSlowTimerRef = useRef<number | null>(null);

  const [step, setStep] = useState<Step>("loading");
  const [branding, setBranding] = useState<LocationBranding | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [vendorId, setVendorId] = useState<string | null>(null);
  useEffect(() => {
    vendorIdRef.current = vendorId;
  }, [vendorId]);
  const [sessionScope, setSessionScope] = useState<SessionScope>(null);
  const [deliveries, setDeliveries] = useState<JobVendorDeliverySummary[]>([]);
  const [vendorRunDeliveries, setVendorRunDeliveries] = useState<
    VendorRunDeliverySummary[]
  >([]);
  useEffect(() => {
    vendorRunDeliveriesRef.current = vendorRunDeliveries;
  }, [vendorRunDeliveries]);
  const [vendorCompleteConfirmId, setVendorCompleteConfirmId] = useState<
    string | null
  >(null);
  const [expandedDeliveryIds, setExpandedDeliveryIds] = useState<Set<string>>(
    new Set(),
  );
  const [scannedCode, setScannedCode] = useState<string | null>(null);
  const [deliveryDetails, setDeliveryDetails] =
    useState<DeliveryDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinSubmitError, setPinSubmitError] = useState<string | null>(null);
  const [outsideGeofence, setOutsideGeofence] = useState<boolean | null>(null);
  const [vendorGeofenceEnforce, setVendorGeofenceEnforce] = useState(false);
  const [revertWindowMinutes, setRevertWindowMinutes] = useState(60);
  const [reverting, setReverting] = useState(false);
  const [vendorRunRevertingId, setVendorRunRevertingId] = useState<string | null>(
    null,
  );
  const [vendorRunIssueTarget, setVendorRunIssueTarget] =
    useState<VendorIssueTarget | null>(null);
  const [vendorRunIssueReportedIds, setVendorRunIssueReportedIds] = useState<
    Set<string>
  >(new Set());
  const [vendorRunSpotPickDetails, setVendorRunSpotPickDetails] =
    useState<DeliveryDetails | null>(null);
  const [vendorRunCompletedExpanded, setVendorRunCompletedExpanded] =
    useState(false);
  const [vendorRunSearchQuery, setVendorRunSearchQuery] = useState("");
  const [jobDeliverySearchQuery, setJobDeliverySearchQuery] = useState("");
  const [technicianId, setTechnicianId] = useState<string | null>(null);
  const [technicianName, setTechnicianName] = useState<string | null>(null);
  const [releasedJobs, setReleasedJobs] = useState<TechnicianReleasedJobSummary[]>(
    [],
  );
  const [jobsRevalidating, setJobsRevalidating] = useState(false);
  const [isCatchAllParcelIntake, setIsCatchAllParcelIntake] = useState(false);
  const [pinOpeningList, setPinOpeningList] = useState(false);
  const [vendorPinLoadingPhase, setVendorPinLoadingPhase] =
    useState<VendorPinLoadingPhase>("idle");
  const [vendorRunLoadError, setVendorRunLoadError] = useState<string | null>(
    null,
  );
  const [openingVendorName, setOpeningVendorName] = useState<string | null>(
    null,
  );

  const clearVendorPinSlowTimer = useCallback(() => {
    if (vendorPinSlowTimerRef.current !== null) {
      window.clearTimeout(vendorPinSlowTimerRef.current);
      vendorPinSlowTimerRef.current = null;
    }
  }, []);

  const finishVendorPinLoading = useCallback(() => {
    clearVendorPinSlowTimer();
    setVendorPinLoadingPhase("idle");
  }, [clearVendorPinSlowTimer]);

  const beginVendorPinLoading = useCallback(() => {
    clearVendorPinSlowTimer();
    setVendorPinLoadingPhase("checking-pin");
    vendorPinSlowTimerRef.current = window.setTimeout(() => {
      vendorPinSlowTimerRef.current = null;
      setVendorPinLoadingPhase((current) =>
        current === "checking-pin" || current === "loading-deliveries"
          ? "still-loading"
          : current,
      );
    }, VENDOR_PIN_SLOW_THRESHOLD_MS);
  }, [clearVendorPinSlowTimer]);

  useEffect(
    () => () => {
      clearVendorPinSlowTimer();
    },
    [clearVendorPinSlowTimer],
  );

  const jobDeliveriesForList = useMemo(
    () =>
      orderVendorJobsDeliveredLast(
        filterVendorRunDeliveriesBySearch(deliveries, jobDeliverySearchQuery),
      ),
    [deliveries, jobDeliverySearchQuery],
  );
  const vendorRunSearchFiltered = useMemo(
    () =>
      filterVendorRunDeliveriesBySearch(
        vendorRunDeliveries,
        vendorRunSearchQuery,
      ),
    [vendorRunDeliveries, vendorRunSearchQuery],
  );
  const vendorRunListPartition = useMemo(
    () => partitionVendorRunDeliveries(vendorRunSearchFiltered),
    [vendorRunSearchFiltered],
  );

  const historyViewKey =
    historyView.kind === "delivery"
      ? `delivery:${historyView.deliveryId}`
      : historyView.kind;

  useEffect(() => {
    const syncHash = () => setHashSearch(window.location.hash);
    window.addEventListener("hashchange", syncHash);
    window.addEventListener("popstate", syncHash);
    return () => {
      window.removeEventListener("hashchange", syncHash);
      window.removeEventListener("popstate", syncHash);
    };
  }, []);

  const goToHistoryView = useCallback(
    (view: LocationScanHistoryView, options?: { replace?: boolean }) => {
      if (!locationCode) return;
      const hashQueryStart = hashSearch.indexOf("?");
      const preserveFrom =
        hashQueryStart >= 0
          ? new URLSearchParams(hashSearch.slice(hashQueryStart + 1))
          : location.search.startsWith("?")
            ? new URLSearchParams(location.search.slice(1))
            : undefined;
      const path = locationScanHistoryPath(locationCode, view, preserveFrom);
      const current = `${location.pathname}${location.search}`;
      if (current === path && historyViewKey === (
        view.kind === "delivery" ? `delivery:${view.deliveryId}` : view.kind
      )) {
        return;
      }
      navigate(path, { replace: options?.replace === true });
      setHashSearch(
        path.startsWith("#") ? path : `#${path.startsWith("/") ? path : `/${path}`}`,
      );
    },
    [historyViewKey, hashSearch, location.pathname, location.search, locationCode, navigate],
  );

  const loadBranding = useCallback(async () => {
    if (!locationCode) {
      setStep("missing");
      return;
    }
    warmupVendorLoginCloudFunctions();
    setStep("loading");
    markVendorPinDebug("BRANDING_START");
    try {
      const result = await getLocationPublicBrandingClient(locationCode);
      markVendorPinDebug("BRANDING_DONE", result.found ? "found" : "not found");
      if (!result.found) {
        setStep("missing");
        return;
      }
      setBranding({
        code: result.code,
        label: result.label,
        type: result.type,
      });
      const intakeFromBranding = result.parcelIntakeEnabled === true;
      setIsCatchAllParcelIntake(result.isCatchAllParcelIntake === true);
      if (intakeFromBranding && isManagementPinSessionValid()) {
        setStep("mgmt-landing");
      } else {
        // PIN step: same-shop tech resume handled by effect when session exists.
        setStep("pin");
      }
      if (isManagementPinSessionValid()) {
        markVendorPinDebug("APP_SETTINGS_START");
        void loadVendorScanFirestore()
          .then(({ getAppSettings }) => getAppSettings())
          .then((settings) => {
            markVendorPinDebug("APP_SETTINGS_DONE");
            const intakeEnabled =
              intakeFromBranding || settings.parcelIntakeEnabled === true;
            if (intakeEnabled) {
              setStep((current) =>
                current === "pin" || current === "loading"
                  ? "mgmt-landing"
                  : current,
              );
            }
          })
          .catch(() => {
            markVendorPinDebug("APP_SETTINGS_DONE", "mgmt branding settings failed");
          });
      }
    } catch {
      markVendorPinDebug("ERROR:BRANDING", "branding load failed");
      setError("Could not load location. Check your connection.");
      setStep("missing");
    }
  }, [locationCode]);

  useEffect(() => {
    void loadBranding();
  }, [loadBranding]);

  useEffect(() => {
    const shouldRunKeepalive =
      (step === "pin" || step === "loading") && !pinOpeningList;

    if (!shouldRunKeepalive) {
      stopKeepaliveRef.current?.();
      stopKeepaliveRef.current = null;
      return;
    }

    const stopKeepalive = startVendorLoginCfKeepalive();
    stopKeepaliveRef.current = stopKeepalive;
    const rewarm = () => {
      warmupVendorLoginCloudFunctions();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") rewarm();
    };

    window.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", rewarm);
    return () => {
      stopKeepalive();
      if (stopKeepaliveRef.current === stopKeepalive) {
        stopKeepaliveRef.current = null;
      }
      window.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", rewarm);
    };
  }, [step, pinOpeningList]);

  useLayoutEffect(() => {
    requestLeftoverReceiveCollapse();
  }, [locationCode]);

  useEffect(() => {
    if (!isPostPinStep(step)) return;

    let cancelled = false;
    markVendorPinDebug("APP_SETTINGS_START");
    void loadVendorScanFirestore()
      .then(({ getAppSettings }) => getAppSettings())
      .then((settings) => {
        if (cancelled) return;
        markVendorPinDebug("APP_SETTINGS_DONE");
        setVendorGeofenceEnforce(settings.vendorGeofenceEnforce === true);
        setRevertWindowMinutes(settings.vendorRevertWindowMinutes);
        const lat = settings.shopLatitude;
        const lng = settings.shopLongitude;
        const radius = settings.shopGeofenceRadiusMeters;
        if (
          typeof lat !== "number" ||
          typeof lng !== "number" ||
          typeof radius !== "number" ||
          radius <= 0 ||
          !navigator.geolocation
        ) {
          setOutsideGeofence(null);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            setOutsideGeofence(
              isOutsideShopGeofence(
                pos.coords.latitude,
                pos.coords.longitude,
                lat,
                lng,
                radius,
              ),
            );
          },
          () => {
            if (!cancelled) setOutsideGeofence(null);
          },
          { enableHighAccuracy: false, timeout: 12_000, maximumAge: 60_000 },
        );
      })
      .catch(() => {
        if (!cancelled) {
          markVendorPinDebug("APP_SETTINGS_DONE", "post-pin settings failed");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [step]);

  const openDelivery = useCallback(
    async (resolvedJobId: string, deliveryId: string) => {
      setLoading(true);
      setError(null);
      try {
        bridgeJobSessionToDelivery(resolvedJobId, deliveryId);
        const token = getJobSessionToken(resolvedJobId);
        if (token) {
          await recordVendorLocationScanClient({
            deliveryId,
            sessionToken: token,
          });
        }
        const { getDeliveryDetailsPublicForVendorReceive } =
          await loadVendorScanFirestore();
        const details = await getDeliveryDetailsPublicForVendorReceive(deliveryId);
        if (!details) {
          setError("Could not open delivery.");
          goToHistoryView({ kind: "deliveries" }, { replace: true });
          return;
        }
        setDeliveryDetails(details);
        setJobId(resolvedJobId);
        if (details.delivery.submittedAt) {
          setStep("done");
        } else {
          setStep("hub");
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not open delivery.",
        );
      } finally {
        setLoading(false);
      }
    },
    [goToHistoryView],
  );

  const loadJobDeliveries = useCallback(
    async (resolvedJobId: string) => {
      const token = getJobSessionToken(resolvedJobId);
      if (!token) {
        goToHistoryView({ kind: "pin" }, { replace: true });
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const result = await getJobVendorDeliveriesClient({
          jobId: resolvedJobId,
          sessionToken: token,
        });
        setJobId(resolvedJobId);
        setSessionScope("job");
        setDeliveries(result.deliveries);
        setScannedCode(result.scannedStagingLocationCode);
        if (result.deliveries.length === 1) {
          goToHistoryView(
            {
              kind: "delivery",
              deliveryId: result.deliveries[0].deliveryId,
            },
            { replace: true },
          );
          return;
        }
        setStep("list");
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not load job deliveries.",
        );
        clearJobPinSession(resolvedJobId);
        goToHistoryView({ kind: "pin" }, { replace: true });
      } finally {
        setLoading(false);
      }
    },
    [goToHistoryView],
  );

  const openVendorRunDelivery = useCallback(
    async (resolvedVendorId: string, deliveryId: string) => {
      setLoading(true);
      setError(null);
      try {
        if (!bridgeVendorRunSessionToDelivery(resolvedVendorId, deliveryId)) {
          goToHistoryView({ kind: "pin" }, { replace: true });
          return;
        }
        const { getDeliveryDetailsPublicForVendorReceive } =
          await loadVendorScanFirestore();
        const details =
          await getDeliveryDetailsPublicForVendorReceive(deliveryId);
        if (!details) {
          setError("Could not open delivery.");
          goToHistoryView({ kind: "deliveries" }, { replace: true });
          return;
        }
        setDeliveryDetails(details);
        setVendorId(resolvedVendorId);
        setSessionScope("vendor");
        if (details.delivery.submittedAt) {
          setStep("done");
        } else {
          setStep("hub");
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not open delivery.",
        );
      } finally {
        setLoading(false);
      }
    },
    [goToHistoryView],
  );

  const loadVendorRunDeliveries = useCallback(async (
    resolvedVendorId: string,
    expansionUpdate?: VendorRunExpansionUpdate,
  ) => {
    const token = getVendorRunSessionToken(resolvedVendorId);
    if (!token) {
      markVendorPinDebug("ERROR:NO_SESSION");
      finishVendorPinLoading();
      goToHistoryView({ kind: "pin" }, { replace: true });
      return;
    }
    const isRefresh = Boolean(expansionUpdate);
    setVendorRunLoadError(null);

    const cached = !isRefresh
      ? readVendorRunDeliveriesCache(resolvedVendorId)
      : null;
    const cacheHasRows = cached !== null && cached.deliveries.length > 0;

    if (cacheHasRows && cached && !isRefresh) {
      flushSync(() => {
        setVendorId(resolvedVendorId);
        setSessionScope("vendor");
        setVendorRunDeliveries(cached.deliveries);
        setScannedCode(cached.scannedStagingLocationCode);
        if (cached.vendorName) {
          setOpeningVendorName(cached.vendorName);
        }
        setStep("vendor-list");
        setLoading(false);
        finishVendorPinLoading();
      });
    }

    if (!isRefresh && vendorRunInFlightRef.current === resolvedVendorId) {
      return;
    }

    if (
      !isRefresh &&
      !cacheHasRows &&
      vendorRunPaintedRef.current === resolvedVendorId
    ) {
      return;
    }

    if (!isRefresh) {
      vendorRunInFlightRef.current = resolvedVendorId;
    }

    if (!cacheHasRows && !isRefresh) {
      setLoading(true);
    }
    setError(null);
    const generation = ++vendorRunLoadGenerationRef.current;
    try {
      const result = await getVendorRunDeliveriesClient({ sessionToken: token });
      if (generation !== vendorRunLoadGenerationRef.current) return;
      const runSession = getVendorRunPinSession(resolvedVendorId);
      const resolveExpandedDeliveryIds = (): Set<string> => {
        if (expansionUpdate) {
          const next = new Set(expansionUpdate.preserveExpandedIds);
          for (const deliveryId of expansionUpdate.collapseDeliveryIds) {
            next.delete(deliveryId);
          }
          return next;
        }
        return new Set();
      };
      const collectMergePreviousRows = (): VendorRunDeliverySummary[] => {
        if (expansionUpdate?.mergePreviousRows) {
          return expansionUpdate.mergePreviousRows;
        }
        const merged: VendorRunDeliverySummary[] = [
          ...vendorRunDeliveriesRef.current,
        ];
        const cacheRows = readVendorRunDeliveriesCache(resolvedVendorId)?.deliveries;
        if (cacheRows) {
          merged.push(...cacheRows);
        }
        return merged;
      };
      const mergeServerDeliveries = (
        serverRows: VendorRunDeliverySummary[],
      ): VendorRunDeliverySummary[] =>
        mergeVendorVisibleCompletedRows(
          serverRows,
          collectMergePreviousRows(),
        );
      const applyVendorRunListState = (deliveries: VendorRunDeliverySummary[]) => {
        setVendorId(resolvedVendorId);
        setSessionScope("vendor");
        setVendorRunDeliveries(deliveries);
        setScannedCode(result.scannedStagingLocationCode);
        setExpandedDeliveryIds(resolveExpandedDeliveryIds);
        setStep("vendor-list");
        vendorRunPaintedRef.current = resolvedVendorId;
        setLoading(false);
        finishVendorPinLoading();
      };

      flushSync(() => {
        applyVendorRunListState(mergeServerDeliveries(result.deliveries));
      });
      markVendorPinDebug(
        "LIST_STATE_COMMIT",
        `${result.deliveries.length} rows`,
      );
      await yieldToNextPaint();

      writeVendorRunDeliveriesCache(resolvedVendorId, {
        deliveries: mergeServerDeliveries(result.deliveries),
        scannedStagingLocationCode:
          result.scannedStagingLocationCode ?? scannedCode ?? "",
        vendorName:
          runSession?.vendorName ?? cached?.vendorName ?? undefined,
      });

      const deliveries = await enrichVendorRunFulfillment(
        mergeServerDeliveries(result.deliveries),
        token,
        getVendorReceiveDetailsClient,
        vendorRunDetailsCacheRef.current,
      );
      if (generation !== vendorRunLoadGenerationRef.current) return;
      setVendorRunDeliveries(deliveries);
      writeVendorRunDeliveriesCache(resolvedVendorId, {
        deliveries,
        scannedStagingLocationCode:
          result.scannedStagingLocationCode ?? scannedCode ?? "",
        vendorName:
          runSession?.vendorName ?? cached?.vendorName ?? undefined,
      });
    } catch (err) {
      if (generation !== vendorRunLoadGenerationRef.current) return;
      if (cacheHasRows) {
        setError(
          err instanceof Error
            ? err.message
            : "Could not refresh vendor deliveries — showing cached list.",
        );
      } else {
        setVendorRunLoadError(
          err instanceof Error
            ? err.message
            : "Could not load vendor deliveries.",
        );
        vendorRunPaintedRef.current = null;
        finishVendorPinLoading();
      }
    } finally {
      if (vendorRunInFlightRef.current === resolvedVendorId) {
        vendorRunInFlightRef.current = null;
      }
      if (generation === vendorRunLoadGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [finishVendorPinLoading, goToHistoryView]);

  const clearOptimisticVendorRunPaint = useCallback(
    (options?: { keepStep?: boolean }) => {
      setVendorRunDeliveries([]);
      setOpeningVendorName(null);
      setPinOpeningList(false);
      setVendorRunLoadError(null);
      finishVendorPinLoading();
      pendingPinFingerprintRef.current = null;
      firstCardRenderMarkedRef.current = false;

      const currentVendorId = vendorIdRef.current;
      const hasVendorRunSession = currentVendorId
        ? getVendorRunPinSession(currentVendorId) !== null
        : false;
      if (!hasVendorRunSession) {
        setVendorId(null);
        if (!options?.keepStep) {
          setStep("pin");
        }
      }
    },
    [finishVendorPinLoading],
  );

  const handlePinVerified = useCallback(
    (payload: {
      jobId?: string;
      vendorId?: string;
      vendorName?: string;
      sessionScope?: "job" | "delivery" | "vendor" | "vendor_unplanned";
      noExpectedDelivery?: boolean;
      sessionToken?: string;
      expiresAt?: string;
      scannedStagingLocationCode?: string;
    }) => {
      setVendorRunSearchQuery("");
      setJobDeliverySearchQuery("");
      if (
        payload.sessionScope === "vendor_unplanned" ||
        payload.noExpectedDelivery
      ) {
        if (!payload.vendorId || !payload.vendorName) {
          setError("Invalid session.");
          return;
        }
        clearOptimisticVendorRunPaint({ keepStep: true });
        setVendorId(payload.vendorId);
        setJobId(null);
        setSessionScope("vendor_unplanned");
        if (payload.sessionToken && payload.expiresAt) {
          setVendorUnplannedPinSession(payload.vendorId, payload.vendorName, {
            sessionToken: payload.sessionToken,
            expiresAt: payload.expiresAt,
            scannedStagingLocationCode: payload.scannedStagingLocationCode,
          });
        }
        goToHistoryView({ kind: "unplanned" });
        return;
      }
      if (payload.sessionScope === "vendor" && payload.vendorId) {
        if (vendorRunDeliveries.length > 0) {
          finishVendorPinLoading();
        } else {
          setVendorPinLoadingPhase((current) =>
            current === "still-loading" ? current : "loading-deliveries",
          );
        }
        if (pendingPinFingerprintRef.current) {
          linkVendorRunDeliveriesCachePin(
            pendingPinFingerprintRef.current,
            payload.vendorId,
          );
          pendingPinFingerprintRef.current = null;
        }
        if (payload.vendorName) {
          setOpeningVendorName(payload.vendorName);
        }
        setVendorId(payload.vendorId);
        setJobId(null);
        setSessionScope("vendor");
        const pinCache = readVendorRunDeliveriesCache(payload.vendorId);
        if (pinCache && pinCache.deliveries.length > 0) {
          flushSync(() => {
            setVendorRunDeliveries(pinCache.deliveries);
            setScannedCode(pinCache.scannedStagingLocationCode);
            if (pinCache.vendorName) {
              setOpeningVendorName(pinCache.vendorName);
            }
            setStep("vendor-list");
            setLoading(false);
          });
        } else {
          setStep("vendor-list");
        }
        void loadVendorRunDeliveries(payload.vendorId);
        goToHistoryView({ kind: "deliveries" });
        return;
      }
      if (!payload.jobId) {
        setError("Invalid session.");
        return;
      }
      clearOptimisticVendorRunPaint({ keepStep: true });
      setJobId(payload.jobId);
      setVendorId(null);
      goToHistoryView({ kind: "deliveries" });
    },
    [
      clearOptimisticVendorRunPaint,
      finishVendorPinLoading,
      goToHistoryView,
      loadVendorRunDeliveries,
      vendorRunDeliveries.length,
    ],
  );

  const resolveUnplannedSessionToken = useCallback(
    (resolvedVendorId: string): string | null => {
      return (
        getVendorUnplannedSessionToken(resolvedVendorId) ??
        getVendorRunSessionToken(resolvedVendorId)
      );
    },
    [],
  );

  const openUnplannedFromVendorList = useCallback(() => {
    if (!vendorId) return;
    const runSession = getVendorRunPinSession(vendorId);
    const unplannedSession = getVendorUnplannedPinSession(vendorId);
    if (!runSession && !unplannedSession) {
      goToHistoryView({ kind: "pin" }, { replace: true });
      return;
    }
    setSessionScope(
      unplannedSession ? "vendor_unplanned" : "vendor",
    );
    goToHistoryView({ kind: "unplanned" });
  }, [goToHistoryView, vendorId]);

  const handleUnplannedComplete = useCallback(
    async (payload: VendorUnplannedCompletePayload) => {
      setVendorRunPinSession(
        payload.vendorId,
        payload.vendorName,
        payload.deliveryId,
        {
          sessionToken: payload.sessionToken,
          expiresAt: payload.expiresAt,
          scannedStagingLocationCode: scannedCode ?? undefined,
        },
      );
      clearVendorUnplannedPinSession(payload.vendorId);
      bridgeVendorRunSessionToDelivery(payload.vendorId, payload.deliveryId);
      setVendorId(payload.vendorId);
      setSessionScope("vendor");
      setLoading(true);
      setError(null);
      try {
        if (payload.bootstrap) {
          setDeliveryDetails(
            deliveryDetailsFromVendorPinBootstrap(payload.bootstrap),
          );
          goToHistoryView({
            kind: "delivery",
            deliveryId: payload.deliveryId,
          });
          void loadVendorScanFirestore()
            .then(({ getDeliveryDetailsPublicForVendorReceive }) =>
              getDeliveryDetailsPublicForVendorReceive(payload.deliveryId),
            )
            .then((full) => {
              if (full) setDeliveryDetails(full);
            });
          return;
        }
        const { getDeliveryDetailsPublicForVendorReceive } =
          await loadVendorScanFirestore();
        const details = await getDeliveryDetailsPublicForVendorReceive(
          payload.deliveryId,
        );
        if (!details) {
          setError("Could not open delivery.");
          goToHistoryView({ kind: "deliveries" }, { replace: true });
          return;
        }
        setDeliveryDetails(details);
        goToHistoryView({
          kind: "delivery",
          deliveryId: payload.deliveryId,
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not open delivery.",
        );
        await loadVendorRunDeliveries(payload.vendorId);
      } finally {
        setLoading(false);
      }
    },
    [goToHistoryView, loadVendorRunDeliveries, scannedCode],
  );

  const loadTechnicianReleasedJobs = useCallback(
    async (resolvedTechnicianId: string) => {
      const token = getTechnicianSessionToken(resolvedTechnicianId);
      if (!token) {
        goToHistoryView({ kind: "pin" }, { replace: true });
        return;
      }
      setTechnicianId(resolvedTechnicianId);
      setStep("tech-list");
      setError(null);

      const cached = readReleasedJobsCache(resolvedTechnicianId, token);
      if (cached) {
        setTechnicianName(cached.technicianName);
        setReleasedJobs(cached.jobs);
        setLoading(false);
        setJobsRevalidating(true);
      } else {
        setLoading(true);
      }

      try {
        const result = await getTechnicianReleasedJobsClient({
          sessionToken: token,
        });
        setTechnicianId(resolvedTechnicianId);
        setTechnicianName(result.technicianName);
        setReleasedJobs(result.jobs);
        writeReleasedJobsCache(resolvedTechnicianId, token, {
          jobs: result.jobs,
          technicianName: result.technicianName,
          releaseDate: result.releaseDate,
        });
        setStep("tech-list");
      } catch (err) {
        if (!cached) {
          setError(
            err instanceof Error ? err.message : "Could not load released jobs.",
          );
          clearTechnicianPinSession(resolvedTechnicianId);
          goToHistoryView({ kind: "pin" }, { replace: true });
        } else {
          setError(
            err instanceof Error
              ? err.message
              : "Could not refresh job list — showing cached list.",
          );
        }
      } finally {
        setLoading(false);
        setJobsRevalidating(false);
      }
    },
    [goToHistoryView],
  );

  const handleTechnicianPinVerified = useCallback(
    (payload: { technicianId: string; technicianName: string }) => {
      setTechnicianId(payload.technicianId);
      setTechnicianName(payload.technicianName);
      goToHistoryView({ kind: "tech" });
    },
    [goToHistoryView],
  );

  const openTechnicianJobPickup = useCallback(
    (job: TechnicianReleasedJobSummary) => {
      if (!technicianId) return;
      stashTechnicianJobShell({
        jobId: job.jobId,
        jobName: job.jobName,
        stagingLocationCodes: job.stagingLocationCodes,
        deliveryCount: job.deliveryCount,
        readyForPickupCount: job.readyForPickupCount,
      });
      const clientOpenId = crypto.randomUUID();
      sessionStorage.setItem(
        `stageverify_tech_job_opened_${job.jobId}`,
        clientOpenId,
      );
      const sessionToken = getTechnicianSessionToken(technicianId);
      if (sessionToken) {
        void recordTechnicianJobOpenClient(
          sessionToken,
          job.jobId,
          clientOpenId,
          "location_scan",
        ).catch(() => {});
      }
      bindTechnicianSessionToJob(job.jobId);
      // SPA navigate (HashRouter) — avoid full remount so job shell paints immediately.
      navigate(
        `/pickup?job=${encodeURIComponent(job.jobId)}&door=tech`,
      );
    },
    [technicianId, navigate],
  );

  useEffect(() => {
    if (!locationCode) return;

    if (historyView.kind === "pin") {
      appliedDeliveryIdRef.current = null;
      if (!pinOpeningList) {
        setStep("pin");
      }
      return;
    }

    if (historyView.kind === "deliveries") {
      appliedDeliveryIdRef.current = null;
      const runId = vendorId ?? getActiveVendorRunSession()?.vendorId ?? null;
      const job = jobId ?? getActiveJobPinSession()?.jobId ?? null;
      if (runId && isVendorRunPinSessionValid(runId)) {
        if (vendorId !== runId) setVendorId(runId);
        void loadVendorRunDeliveries(runId);
        return;
      }
      if (job && isJobPinSessionValid(job)) {
        if (jobId !== job) setJobId(job);
        void loadJobDeliveries(job);
        return;
      }
      goToHistoryView({ kind: "pin" }, { replace: true });
      return;
    }

    if (historyView.kind === "delivery") {
      if (appliedDeliveryIdRef.current === historyView.deliveryId) {
        return;
      }
      appliedDeliveryIdRef.current = historyView.deliveryId;
      const runId = vendorId ?? getActiveVendorRunSession()?.vendorId ?? null;
      const job = jobId ?? getActiveJobPinSession()?.jobId ?? null;
      if (job && isJobPinSessionValid(job)) {
        if (jobId !== job) setJobId(job);
        void openDelivery(job, historyView.deliveryId);
        return;
      }
      if (runId && isVendorRunPinSessionValid(runId)) {
        if (vendorId !== runId) setVendorId(runId);
        void openVendorRunDelivery(runId, historyView.deliveryId);
        return;
      }
      goToHistoryView({ kind: "pin" }, { replace: true });
      return;
    }

    if (historyView.kind === "unplanned") {
      const runId =
        vendorId ??
        getActiveVendorUnplannedSession()?.vendorId ??
        getActiveVendorRunSession()?.vendorId ??
        null;
      if (!runId) {
        goToHistoryView({ kind: "pin" }, { replace: true });
        return;
      }
      if (vendorId !== runId) setVendorId(runId);
      setStep("unplanned");
      return;
    }

    if (historyView.kind === "tech") {
      const active = technicianId
        ? { technicianId }
        : getActiveTechnicianSession();
      if (!active || !isTechnicianPinSessionValid(active.technicianId)) {
        goToHistoryView({ kind: "pin" }, { replace: true });
        return;
      }
      void loadTechnicianReleasedJobs(active.technicianId);
      return;
    }

    if (historyView.kind === "mgmt") {
      if (!isManagementPinSessionValid()) {
        goToHistoryView({ kind: "pin" }, { replace: true });
        return;
      }
      setStep("mgmt-landing");
      return;
    }

    if (historyView.kind === "mgmt-hub") {
      if (!isManagementPinSessionValid()) {
        goToHistoryView({ kind: "pin" }, { replace: true });
        return;
      }
      setStep("mgmt-hub");
    }
  }, [
    goToHistoryView,
    historyViewKey,
    jobId,
    loadJobDeliveries,
    loadTechnicianReleasedJobs,
    loadVendorRunDeliveries,
    locationCode,
    openDelivery,
    openVendorRunDelivery,
    technicianId,
    vendorId,
    pinOpeningList,
  ]);

  useEffect(() => {
    if (historyView.kind === "deliveries" && step === "vendor-list") {
      setPinOpeningList(false);
    }
  }, [historyView.kind, step]);

  const handlePinSubmitStart = useCallback(
    (pin: string) => {
      stopKeepaliveRef.current?.();
      stopKeepaliveRef.current = null;
      markVendorPinDebug("UI_LANDING_OPEN");
      firstCardRenderMarkedRef.current = false;
      setPinOpeningList(true);
      setLoading(true);
      setPinSubmitError(null);
      setVendorRunLoadError(null);
      setVendorRunSearchQuery("");
      setJobDeliverySearchQuery("");
      beginVendorPinLoading();

      const syncCache = readLastVendorRunDeliveriesCache();
      const syncPainted =
        syncCache !== null && syncCache.deliveries.length > 0;
      if (syncPainted) {
        firstCardRenderMarkedRef.current = true;
        flushSync(() => {
          setVendorId(syncCache.vendorId);
          if (syncCache.vendorName) {
            setOpeningVendorName(syncCache.vendorName);
          }
          setScannedCode(syncCache.scannedStagingLocationCode);
          setVendorRunDeliveries(syncCache.deliveries);
          setStep("vendor-list");
        });
        markVendorPinDebug("FIRST_CARD_RENDER");
      }

      void (async () => {
        if (!locationCode) return;

        pendingPinFingerprintRef.current = await fingerprintVendorRunPin(
          pin,
          locationCode,
        );

        const submitCache = await readVendorRunDeliveriesCacheForSubmit({
          pin,
          stagingLocationCode: locationCode,
        });
        if (!submitCache || submitCache.deliveries.length === 0) return;

        if (syncPainted && submitCache.vendorId === syncCache.vendorId) {
          return;
        }

        flushSync(() => {
          setVendorId(submitCache.vendorId);
          if (submitCache.vendorName) {
            setOpeningVendorName(submitCache.vendorName);
          }
          setScannedCode(submitCache.scannedStagingLocationCode);
          setVendorRunDeliveries(submitCache.deliveries);
          setStep("vendor-list");
        });
      })();
    },
    [beginVendorPinLoading, locationCode],
  );

  useEffect(() => {
    if (!isVendorPinDebugEnabled()) return;

    let screen: string | null = null;
    if (step === "loading") {
      screen = "loading-location";
    } else if (step === "missing") {
      screen = error ? "error" : "missing";
    } else if (
      pinOpeningList &&
      vendorRunDeliveries.length === 0
    ) {
      screen = "landing-skeleton";
    } else if (step === "vendor-list" && vendorRunDeliveries.length > 0) {
      screen = "cards";
    } else if (
      step === "vendor-list" &&
      vendorRunDeliveries.length === 0 &&
      loading
    ) {
      screen = "landing-skeleton";
    } else if (historyView.kind === "pin" || step === "pin") {
      screen = "keypad";
    } else if (error) {
      screen = "error";
    }

    if (!screen) return;
    const uiStage = `UI_SCREEN:${screen}`;
    if (lastUiScreenRef.current === uiStage) return;
    lastUiScreenRef.current = uiStage;
    markVendorPinDebug(uiStage);
  }, [
    step,
    historyView.kind,
    pinOpeningList,
    vendorRunDeliveries.length,
    loading,
    error,
  ]);

  useEffect(() => {
    if (vendorRunDeliveries.length > 0 && !firstCardRenderMarkedRef.current) {
      firstCardRenderMarkedRef.current = true;
      markVendorPinDebug("FIRST_CARD_RENDER");
    }
  }, [vendorRunDeliveries.length]);

  const handlePinSubmitError = useCallback((message?: string) => {
    setLoading(false);
    setPinSubmitError(message ?? "Invalid code.");
    clearOptimisticVendorRunPaint();
  }, [clearOptimisticVendorRunPaint]);

  const handleLocationScanPinVerified = useCallback(
    (payload: LocationScanPinVerifiedPayload) => {
      if (payload.accessType === "technician") {
        clearOptimisticVendorRunPaint({ keepStep: true });
        handleTechnicianPinVerified({
          technicianId: payload.technicianId,
          technicianName: payload.technicianName,
        });
        return;
      }
      if (payload.accessType === "management") {
        clearOptimisticVendorRunPaint({ keepStep: true });
        goToHistoryView({ kind: "mgmt" });
        return;
      }
      if (
        payload.sessionScope === "vendor" &&
        payload.vendorName
      ) {
        setOpeningVendorName(payload.vendorName);
      }
      handlePinVerified({
        jobId: payload.jobId,
        vendorId: payload.vendorId,
        vendorName: payload.vendorName,
        sessionScope: payload.sessionScope,
        noExpectedDelivery: payload.noExpectedDelivery,
        sessionToken: payload.sessionToken,
        expiresAt: payload.expiresAt,
        scannedStagingLocationCode: payload.scannedStagingLocationCode,
      });
    },
    [clearOptimisticVendorRunPaint, goToHistoryView, handlePinVerified, handleTechnicianPinVerified],
  );

  const handlePinSessionExpired = useCallback(() => {
    setDeliveryDetails(null);
    setVendorRunSpotPickDetails(null);
    setDeliveries([]);
    setVendorRunDeliveries([]);
    vendorRunDetailsCacheRef.current = createVendorRunDetailsCache();
    vendorRunInFlightRef.current = null;
    vendorRunPaintedRef.current = null;
    vendorRunLoadGenerationRef.current += 1;
    if (jobId) clearJobPinSession(jobId);
    if (vendorId) clearVendorRunPinSession(vendorId);
    if (vendorId) clearVendorRunDeliveriesCache(vendorId);
    if (vendorId) clearVendorUnplannedPinSession(vendorId);
    if (technicianId) clearTechnicianPinSession(technicianId);
    clearManagementPinSession();
    setJobId(null);
    setVendorId(null);
    setTechnicianId(null);
    setTechnicianName(null);
    setReleasedJobs([]);
    setSessionScope(null);
    setOpeningVendorName(null);
    setVendorRunLoadError(null);
    setVendorRunSearchQuery("");
    setJobDeliverySearchQuery("");
    finishVendorPinLoading();
    goToHistoryView({ kind: "pin" }, { replace: true });
  }, [
    finishVendorPinLoading,
    goToHistoryView,
    jobId,
    technicianId,
    vendorId,
  ]);

  const handleManagementSessionExpired = useCallback(() => {
    clearManagementPinSession();
    goToHistoryView({ kind: "pin" }, { replace: true });
  }, [goToHistoryView]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (jobId && !isJobPinSessionValid(jobId)) {
        handlePinSessionExpired();
        return;
      }
      if (vendorId && !isVendorRunPinSessionValid(vendorId)) {
        const unplannedOk = isVendorUnplannedPinSessionValid(vendorId);
        if (!unplannedOk) {
          handlePinSessionExpired();
          return;
        }
      }
      if (technicianId && !isTechnicianPinSessionValid(technicianId)) {
        handlePinSessionExpired();
      }
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [jobId, vendorId, technicianId, handlePinSessionExpired]);

  const toggleExpanded = (deliveryId: string) => {
    setExpandedDeliveryIds((prev) =>
      prev.has(deliveryId) ? new Set() : new Set([deliveryId]),
    );
  };

  const patchVendorRunRowSpotRecorded = useCallback(
    (deliveryId: string, locationCode: string) => {
      const normalizedCode = locationCode.trim();
      setVendorRunDeliveries((previous) => {
        const next = previous.map((row) => {
          if (row.deliveryId !== deliveryId) return row;
          const codes = normalizedCode
            ? [
                normalizedCode,
                ...row.stagingLocationCodes.filter(
                  (code) => code.trim().toUpperCase() !== normalizedCode.toUpperCase(),
                ),
              ]
            : row.stagingLocationCodes;
          return {
            ...row,
            hasRecordedSpot: true,
            stagingLocationCodes: codes,
          };
        });
        if (vendorId) {
          const runSession = getVendorRunPinSession(vendorId);
          writeVendorRunDeliveriesCache(vendorId, {
            deliveries: next,
            scannedStagingLocationCode: scannedCode ?? "",
            vendorName: runSession?.vendorName,
          });
        }
        return next;
      });
      setExpandedDeliveryIds((previous) => {
        const next = new Set(previous);
        next.add(deliveryId);
        return next;
      });
    },
    [scannedCode, vendorId],
  );

  const openVendorRunSpotPickOnList = useCallback(
    async (deliveryId: string) => {
      if (!vendorId) return;
      if (!bridgeVendorRunSessionToDelivery(vendorId, deliveryId)) {
        handlePinSessionExpired();
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const { getDeliveryDetailsPublicForVendorReceive } =
          await loadVendorScanFirestore();
        const details =
          await getDeliveryDetailsPublicForVendorReceive(deliveryId);
        if (!details) {
          setError("Could not load delivery.");
          return;
        }
        setVendorRunSpotPickDetails(details);
        setExpandedDeliveryIds((previous) => {
          const next = new Set(previous);
          next.add(deliveryId);
          return next;
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not open spot picker.",
        );
      } finally {
        setLoading(false);
      }
    },
    [handlePinSessionExpired, vendorId],
  );

  const handleVendorRunSpotPickRecorded = useCallback(
    (updated: DeliveryOrder, location: StagingLocation) => {
      patchVendorRunRowSpotRecorded(updated.id, location.code);
      if (vendorId) {
        const token = getVendorRunSessionToken(vendorId);
        if (token) {
          invalidateVendorRunDetailsCache(
            vendorRunDetailsCacheRef.current,
            token,
            updated.id,
          );
        }
      }
      setVendorRunSpotPickDetails(null);
    },
    [patchVendorRunRowSpotRecorded, vendorId],
  );

  const handleVendorRunComplete = async (deliveryId: string) => {
    if (!vendorId) return;
    if (vendorGeofenceEnforce && outsideGeofence) {
      setError("You must be at the shop to confirm delivery.");
      return;
    }
    const token = getVendorRunSessionToken(vendorId);
    if (!token) {
      handlePinSessionExpired();
      return;
    }
    setVendorCompleteConfirmId(null);
    setLoading(true);
    setError(null);
    try {
      const result = await markVendorDeliveriesBulkClient({
        sessionToken: token,
        deliveryIds: [deliveryId],
      });
      const failed = result.results.filter((r) => !r.success);
      const deliveredIds = new Set(
        result.results
          .filter((row) => row.success)
          .map((row) => row.deliveryId),
      );
      if (failed.length > 0) {
        setError(
          failed.map((f) => `${f.deliveryId}: ${f.error ?? "failed"}`).join("; "),
        );
      }
      for (const id of deliveredIds) {
        invalidateVendorRunDetailsCache(
          vendorRunDetailsCacheRef.current,
          token,
          id,
        );
      }
      const patchedRows = patchVendorRunCompleteRows(
        vendorRunDeliveriesRef.current,
        deliveredIds,
      );
      await loadVendorRunDeliveries(vendorId, {
        preserveExpandedIds: new Set(expandedDeliveryIds),
        collapseDeliveryIds: deliveredIds,
        mergePreviousRows: patchedRows,
      });
    } catch (err) {
      if (isVendorSessionError(err)) {
        handlePinSessionExpired();
        return;
      }
      setError(err instanceof Error ? err.message : "Delivery could not be completed.");
    } finally {
      setLoading(false);
    }
  };

  const handleVendorCompleteTap = (deliveryId: string) => {
    const result = reduceVendorCompleteConfirm(
      vendorCompleteConfirmId,
      "tap-complete",
      deliveryId,
      { locked: loading },
    );
    setVendorCompleteConfirmId(result.next);
  };

  const handleVendorCompleteConfirmCancel = () => {
    setVendorCompleteConfirmId(
      reduceVendorCompleteConfirm(vendorCompleteConfirmId, "cancel").next,
    );
  };

  const handleVendorCompleteConfirmYes = (deliveryId: string) => {
    setVendorCompleteConfirmId(null);
    void handleVendorRunComplete(deliveryId);
  };

  const handleVendorRunUndo = async (deliveryId: string) => {
    if (!vendorId || vendorRunRevertingId) return;
    if (!bridgeVendorRunSessionToDelivery(vendorId, deliveryId)) {
      handlePinSessionExpired();
      return;
    }
    setVendorRunRevertingId(deliveryId);
    setError(null);
    try {
      const { firestoreDataService } = await loadVendorScanFirestore();
      const updated = await firestoreDataService.revertDeliveryStatus(
        deliveryId,
        "vendor",
        revertWindowMinutes,
      );
      if (!updated || updated.delivery.vendorPhysicalDropoffConfirmed) {
        setError("This delivery can no longer be undone.");
        return;
      }
      const undoToken = getVendorRunSessionToken(vendorId);
      if (undoToken) {
        invalidateVendorRunDetailsCache(
          vendorRunDetailsCacheRef.current,
          undoToken,
          deliveryId,
        );
      }
      const preserveExpandedIds = new Set(expandedDeliveryIds);
      preserveExpandedIds.add(deliveryId);
      await loadVendorRunDeliveries(vendorId, {
        preserveExpandedIds,
        collapseDeliveryIds: new Set(),
      });
    } catch (err) {
      if (isVendorSessionError(err)) {
        handlePinSessionExpired();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to undo delivery.");
    } finally {
      setVendorRunRevertingId(null);
    }
  };

  const handleMarkDelivered = async (
    lineExceptions?: Array<{
      itemId: string;
      qtyReceived: number;
      qtyBackordered: number;
      qtyDamaged: number;
    }>,
  ): Promise<boolean> => {
    if (!deliveryDetails) return false;
    if (vendorGeofenceEnforce && outsideGeofence) {
      setError("You must be at the shop to confirm delivery.");
      return false;
    }
    setLoading(true);
    setError(null);
    try {
      const { firestoreDataService } = await loadVendorScanFirestore();
      const updated = await firestoreDataService.markVendorDelivered(
        deliveryDetails.delivery.id,
        "Vendor Driver",
        lineExceptions,
      );
      if (updated) {
        setDeliveryDetails(updated);
        return true;
      }
      return false;
    } catch (err) {
      if (isVendorSessionError(err)) {
        handlePinSessionExpired();
        return false;
      }
      setError(
        err instanceof Error ? err.message : "Failed to confirm delivery",
      );
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleRevertDelivered = async (): Promise<boolean> => {
    if (!deliveryDetails) return false;
    setReverting(true);
    setError(null);
    try {
      const { firestoreDataService } = await loadVendorScanFirestore();
      const updated = await firestoreDataService.revertDeliveryStatus(
        deliveryDetails.delivery.id,
        "vendor",
        revertWindowMinutes,
      );
      if (updated) {
        setDeliveryDetails(updated);
        return true;
      }
      return false;
    } catch (err) {
      if (isVendorSessionError(err)) {
        handlePinSessionExpired();
        return false;
      }
      setError("Failed to undo delivery");
      return false;
    } finally {
      setReverting(false);
    }
  };

  const resetFlow = () => {
    if (jobId) clearJobPinSession(jobId);
    if (vendorId) clearVendorRunPinSession(vendorId);
    if (vendorId) clearVendorUnplannedPinSession(vendorId);
    if (technicianId) clearTechnicianPinSession(technicianId);
    clearManagementPinSession();
    setJobId(null);
    setVendorId(null);
    setTechnicianId(null);
    setTechnicianName(null);
    setReleasedJobs([]);
    setSessionScope(null);
    setDeliveries([]);
    setVendorRunDeliveries([]);
    vendorRunDetailsCacheRef.current = createVendorRunDetailsCache();
    vendorRunInFlightRef.current = null;
    vendorRunPaintedRef.current = null;
    vendorRunLoadGenerationRef.current += 1;
    setExpandedDeliveryIds(new Set());
    setVendorRunIssueTarget(null);
    setVendorRunIssueReportedIds(new Set());
    setVendorRunSpotPickDetails(null);
    setDeliveryDetails(null);
    setError(null);
    setPinSubmitError(null);
    setOpeningVendorName(null);
    setVendorRunLoadError(null);
    setVendorRunSearchQuery("");
    setJobDeliverySearchQuery("");
    finishVendorPinLoading();
    goToHistoryView({ kind: "pin" }, { replace: true });
  };

  if (step === "loading") {
    return (
      <div className="app-container flex flex-col h-screen h-dvh bg-bg-primary items-center justify-center px-6">
        <p className="text-sm text-text-secondary">Loading location…</p>
      </div>
    );
  }

  if (step === "missing") {
    return (
      <div className="app-container flex flex-col h-screen h-dvh bg-bg-primary px-6 py-8">
        <h1 className="text-xl font-bold text-text-primary mb-2">
          Location not found
        </h1>
        <p className="text-sm text-text-secondary mb-6">
          {locationCode
            ? `No staging location matches “${locationCode}”.`
            : "Scan a valid location QR code."}
        </p>
        {error && (
          <PublicNetworkErrorPanel message={error} onRetry={() => void loadBranding()} />
        )}
      </div>
    );
  }

  // Single company-run landing tree — no remount pin → deliveries.
  const showCompanyRunLanding = Boolean(
    branding &&
      locationCode &&
      (pinOpeningList ||
        (step === "vendor-list" && historyView.kind === "deliveries")),
  );

  // URL is SoT: Safari Back to `#/s?loc=` must paint PIN immediately.
  // Do not wait for step===pin — list/hub step stays stale across popstate.
  if (historyView.kind === "pin" && branding && locationCode && !showCompanyRunLanding) {
    return (
      <div className="app-container flex h-[100svh] max-h-[100dvh] min-h-[100svh] flex-col bg-bg-primary">
        <div
          className="shrink-0 border-b border-border bg-bg-surface px-3 text-center"
          style={{ paddingBlock: "clamp(0.25rem, 0.9svh, 0.5rem)" }}
          data-testid="location-scan-pin-header"
        >
          <p className="text-[10px] font-semibold uppercase leading-3 tracking-[0.18em] text-text-secondary [@media(max-height:600px)]:hidden">
            Staging location
          </p>
          <p
            className="font-mono text-2xl font-bold leading-none text-text-primary"
            style={{ marginTop: "clamp(2px, 0.4svh, 4px)" }}
          >
            {branding.code}
          </p>
          <p
            className="text-xs leading-4 text-text-secondary"
            style={{ marginTop: "clamp(2px, 0.4svh, 4px)" }}
          >
            {branding.label}
          </p>
        </div>
        <LocationScanPinGate
          stagingLocationCode={locationCode}
          onVerified={handleLocationScanPinVerified}
          onSubmitStart={handlePinSubmitStart}
          onSubmitError={handlePinSubmitError}
          errorMessage={pinSubmitError}
        />
      </div>
    );
  }

  if (step === "mgmt-landing" && branding && locationCode) {
    const mgmtCaps = getManagementSessionPermissions();
    const canCatchAllCheckIn = mgmtCaps?.catchAllCheckIn === true;
    return (
      <div className="flex flex-col h-screen h-dvh">
        <div className="shrink-0 px-6 py-5 border-b border-border bg-bg-surface text-center">
          <p className="text-xs uppercase tracking-widest text-text-secondary mb-1">
            {isCatchAllParcelIntake ? "Catch-all intake" : "Staging location"}
          </p>
          <p className="text-3xl font-bold font-mono text-text-primary">
            {branding.code}
          </p>
          <p className="text-sm text-text-secondary mt-1">{branding.label}</p>
        </div>
        <div className="flex flex-1 flex-col px-6 py-8">
          {canCatchAllCheckIn ? (
            <>
              <button
                type="button"
                data-testid="mgmt-catch-all-checkin-cta"
                onClick={() => goToHistoryView({ kind: "mgmt-hub" })}
                className="action-btn action-btn-delivered w-full text-lg py-5 mb-4"
              >
                Catch-all check-in
              </button>
              <p className="text-sm text-text-secondary text-center mb-8">
                Match packing slips to jobs waiting for parts. Walk parcels to the
                assigned spots after check-in.
              </p>
            </>
          ) : (
            <p
              className="text-sm text-text-secondary text-center mb-8"
              data-testid="mgmt-no-catch-all-capability"
            >
              This PIN can open the office door but does not include catch-all
              check-in. Ask dispatch to update PIN capabilities in Settings.
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              clearManagementPinSession();
              goToHistoryView({ kind: "pin" }, { replace: true });
            }}
            className="action-btn action-btn-secondary w-full mt-auto"
          >
            ← Back
          </button>
        </div>
      </div>
    );
  }

  if (step === "mgmt-hub" && branding && locationCode) {
    return (
      <ManagementCatchAllHub
        locationCode={branding.code}
        locationLabel={branding.label}
        onSessionExpired={handleManagementSessionExpired}
        onBack={() => goToHistoryView({ kind: "mgmt" }, { replace: true })}
      />
    );
  }

  if (step === "tech-list" && branding && historyView.kind === "tech") {
    const techContextParts = [branding.code, technicianName].filter(
      (part): part is string => Boolean(part),
    );
    const techContextLabel = techContextParts.join(" · ");

    return (
      <div
        className="app-container vendor-mobile-shell tech-released-jobs bg-bg-primary"
        data-testid="technician-released-jobs"
      >
        <div className="vendor-hub-layout h-full min-h-0">
          <header
            className="vendor-hub-header px-4 pb-4"
            style={{
              paddingTop: "max(env(safe-area-inset-top, 0px), 16px)",
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={resetFlow}
                className="tap-target -ml-2 flex min-h-11 min-w-11 shrink-0 items-center px-2 text-sm font-semibold text-[#cbd5e1]"
              >
                ← Back
              </button>
              {techContextLabel ? (
                <p className="min-w-0 truncate text-right text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
                  {techContextLabel}
                </p>
              ) : null}
            </div>
            <h1 className="tech-released-jobs-title mt-3 text-2xl leading-7 font-bold tracking-tight text-text-primary">
              Pick up today
            </h1>
            <p className="mt-1 text-sm leading-5 text-[#cbd5e1]">
              Tap a released job to open its pickup.
            </p>
          </header>

          <main
            className="vendor-hub-scroll px-4 pt-4"
            style={{
              paddingBottom: "max(env(safe-area-inset-bottom, 0px), 24px)",
            }}
          >
            {error && (
              <div
                className="mb-4 rounded-xl border border-accent-red/30 bg-accent-red/10 px-3 py-2 text-sm text-accent-red"
                role="alert"
              >
                {error}
              </div>
            )}

            <div className="tech-released-jobs-section-label mb-4 flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">
                Released jobs
              </p>
              {jobsRevalidating && releasedJobs.length > 0 && (
                <span
                  className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-secondary"
                  data-testid="technician-jobs-revalidating"
                >
                  Updating…
                </span>
              )}
            </div>

            <div className="tech-released-jobs-card-list flex flex-col gap-4">
              {loading && releasedJobs.length === 0 && (
                <div data-testid="technician-jobs-loading">
                  <div
                    className="min-h-[136px] w-full animate-pulse rounded-2xl border border-white/10 bg-bg-secondary"
                    aria-hidden
                  />
                  <p className="mt-3 text-center text-sm text-text-secondary">
                    Loading your pickups…
                  </p>
                </div>
              )}

              {releasedJobs.map((row) => (
                <button
                  key={row.jobId}
                  type="button"
                  disabled={loading && releasedJobs.length === 0}
                  onClick={() => openTechnicianJobPickup(row)}
                  className="min-h-[136px] w-full rounded-2xl border border-white/10 bg-bg-secondary p-4 text-left shadow-lg shadow-black/20 touch-manipulation transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  data-testid={`tech-released-job-${row.jobId}`}
                >
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-secondary">
                        Pickup job
                      </p>
                      <p className="tech-released-jobs-job-name mt-1 text-lg leading-6 font-bold text-text-primary">
                        {row.jobName}
                      </p>
                    </div>
                    <span
                      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent"
                      aria-hidden
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m9 18 6-6-6-6" />
                      </svg>
                    </span>
                  </div>

                  <div className="tech-released-jobs-go-to mt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-secondary">
                      Go to
                    </p>
                    <div className="tech-released-jobs-chip-row mt-1.5 flex flex-wrap gap-1.5">
                      {row.stagingLocationCodes.length > 0 ? (
                        row.stagingLocationCodes.map((code) => (
                          <span
                            key={code}
                            className="rounded-lg bg-accent/15 px-2.5 py-1 font-mono text-sm font-semibold text-accent"
                          >
                            {code}
                          </span>
                        ))
                      ) : (
                        <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-sm text-[#cbd5e1]">
                          Awaiting staging spot
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="tech-released-jobs-card-footer mt-4 flex items-center justify-between gap-3 border-t border-white/10 pt-3">
                    <p
                      className={`text-sm font-semibold ${
                        row.readyForPickupCount > 0
                          ? "text-[#6ee7b7]"
                          : "text-text-secondary"
                      }`}
                    >
                      {row.readyForPickupCount > 0
                        ? `${row.readyForPickupCount} ready for pickup`
                        : "No deliveries ready yet"}
                    </p>
                    <p className="shrink-0 text-sm font-semibold text-text-primary">
                      {row.deliveryCount}{" "}
                      {row.deliveryCount === 1 ? "delivery" : "deliveries"}
                    </p>
                  </div>
                </button>
              ))}

              {releasedJobs.length === 0 && !loading && (
                <div
                  className="rounded-2xl border border-white/10 bg-bg-secondary px-5 py-7 text-center"
                  data-testid="technician-empty-released"
                >
                  <h2 className="text-lg font-bold text-text-primary">
                    Nothing released yet
                  </h2>
                  <p className="mt-2 text-sm leading-5 text-text-secondary">
                    When dispatch releases a pickup job, it&apos;ll appear here.
                  </p>
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (step === "unplanned" && branding && vendorId) {
    const unplannedSession = getVendorUnplannedPinSession(vendorId);
    const runSession = getVendorRunPinSession(vendorId);
    const vendorName =
      unplannedSession?.vendorName ?? runSession?.vendorName ?? "Vendor";
    const sessionToken = resolveUnplannedSessionToken(vendorId);
    if (!sessionToken) {
      goToHistoryView({ kind: "pin" }, { replace: true });
      return null;
    }
    return (
      <div className="app-container h-screen h-dvh overflow-hidden bg-bg-primary">
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center p-4">
              <p className="text-sm text-text-secondary">Loading…</p>
            </div>
          }
        >
          <LazyVendorUnplannedDeliveryFlow
            vendorId={vendorId}
            vendorName={vendorName}
            sessionToken={sessionToken}
            locationCode={branding.code}
            onComplete={(payload) => void handleUnplannedComplete(payload)}
            onSessionExpired={handlePinSessionExpired}
            onCancel={() => {
              if (sessionScope === "vendor_unplanned" && !runSession) {
                resetFlow();
                return;
              }
              goToHistoryView({ kind: "deliveries" }, { replace: true });
            }}
          />
        </Suspense>
      </div>
    );
  }

  if (showCompanyRunLanding && branding && locationCode) {
    const runSession = vendorId ? getVendorRunPinSession(vendorId) : null;
    const hasVendorRunSession = Boolean(runSession);
    const headingVendorName =
      openingVendorName ?? runSession?.vendorName ?? undefined;
    const isPendingPinShell =
      pinOpeningList &&
      historyView.kind === "pin" &&
      vendorRunDeliveries.length === 0;
    const showListSkeleton =
      vendorRunDeliveries.length === 0 && (isPendingPinShell || loading);
    const displayedVendorPinLoadingPhase: VendorPinLoadingPhase =
      vendorPinLoadingPhase !== "idle"
        ? vendorPinLoadingPhase
        : showListSkeleton
          ? "loading-deliveries"
          : "idle";
    const vendorRunSearchTrimmed = vendorRunSearchQuery.trim();
    const vendorRunSearchNoMatches =
      vendorRunSearchTrimmed.length > 0 && vendorRunSearchFiltered.length === 0;
    const vendorPinLoadingHeadline =
      displayedVendorPinLoadingPhase === "checking-pin"
        ? "Checking PIN…"
        : displayedVendorPinLoadingPhase === "still-loading"
          ? "Still loading…"
          : "Loading deliveries…";
    const renderVendorRunCard = (row: VendorRunDeliverySummary) => {
      const canComplete = row.hasRecordedSpot === true;
      const expanded = expandedDeliveryIds.has(row.deliveryId);
      const delivered = row.vendorPhysicalDropoffConfirmed;
      const fulfillmentLabel = deriveVendorOrderFulfillmentLabel({
        items: row.items,
        deliveryStatus: row.status,
        vendorPhysicalDropoffConfirmed:
          vendorRunFulfillmentUsesPhysicalFallback(row.items)
            ? row.vendorPhysicalDropoffConfirmed
            : false,
      });
      const fulfillmentTone = vendorFulfillmentTone(fulfillmentLabel);
      const locationIdentity =
        row.stagingLocationCodes.length > 0
          ? row.stagingLocationCodes.join(", ")
          : "—";
      return (
        <div
          key={row.deliveryId}
          className={`vendor-compact-card overflow-hidden rounded-2xl border bg-bg-secondary shadow-lg shadow-black/20 ${
            fulfillmentTone === "delivered"
              ? "vendor-compact-card-delivered"
              : fulfillmentTone === "partial"
                ? "vendor-compact-card-partial"
                : "border-white/10"
          }`}
          data-testid={`vendor-run-row-${row.deliveryId}`}
          data-delivered={delivered ? "true" : "false"}
          data-fulfillment={fulfillmentTone}
        >
          <div className="vendor-compact-card-action-row">
            <button
              type="button"
              className="vendor-compact-card-toggle w-full min-w-0 text-left"
              onClick={() => toggleExpanded(row.deliveryId)}
              aria-expanded={expanded}
              aria-label={`${expanded ? "Collapse" : "Expand"} ${row.jobName} delivery details`}
              data-testid={`vendor-run-toggle-${row.deliveryId}`}
            >
              <VendorCompactDeliveryCard
                deliveryId={row.deliveryId}
                variant="vendor-run"
                jobName={row.jobName}
                orderNumber={row.orderNumber}
                vendorInvoiceNumber={row.vendorInvoiceNumber}
                poNumber={row.poNumber}
                stagingLocationCodes={row.stagingLocationCodes}
                delivered={delivered}
                fulfillment={fulfillmentTone}
                expanded={expanded}
                warning={
                  !delivered && !canComplete
                    ? "Say which spot you used"
                    : undefined
                }
              />
            </button>
          </div>
          {expanded && (
            <div
              className="border-t border-border bg-bg-surface"
              data-testid={`vendor-run-details-${row.deliveryId}`}
            >
              <div className="space-y-2.5 px-4 py-3.5">
                {[
                  { label: "Job / Site", value: row.jobName, mono: false },
                  { label: "Order #", value: row.orderNumber, mono: true },
                  {
                    label: "Invoice #",
                    value: row.vendorInvoiceNumber ?? "—",
                    mono: true,
                  },
                  { label: "PO #", value: row.poNumber ?? "—", mono: true },
                  { label: "Location", value: locationIdentity, mono: false },
                ].map(({ label, value, mono }) => (
                  <div
                    key={label}
                    className="flex min-w-0 items-center justify-between gap-3 text-sm"
                  >
                    <span
                      className="shrink-0 text-[#cbd5e1]"
                      data-testid="vendor-run-details-label"
                    >
                      {label}
                    </span>
                    <span
                      className={`min-w-0 text-right font-medium text-text-primary ${
                        mono ? "max-w-[55%]" : ""
                      }`}
                      data-testid="vendor-run-details-value"
                    >
                      {mono ? (
                        <span className="inline-block max-w-full truncate rounded bg-bg-secondary px-2 py-0.5 font-mono text-xs">
                          {value}
                        </span>
                      ) : (
                        value
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <div className="border-t border-border px-4 py-3">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-[#cbd5e1]">Expected items</span>
                  <span className="font-medium text-text-primary">
                    {row.items.length}
                  </span>
                </div>
              </div>
              <ul className="space-y-2.5 border-t border-border bg-bg-secondary/40 px-4 py-3">
                {row.items.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-border bg-bg-primary px-3 py-2"
                    data-testid={`vendor-run-item-${item.id}`}
                  >
                    <VendorItemDisplayLines
                      description={item.description}
                      qtyOrdered={item.qtyOrdered}
                      lineStatus={deriveVendorItemLineStatus(item)}
                    />
                  </li>
                ))}
                {row.items.length === 0 && (
                  <li className="text-sm text-[#cbd5e1]">
                    No item details available.
                  </li>
                )}
              </ul>
              {vendorRunIssueReportedIds.has(row.deliveryId) && (
                <p
                  className="border-t border-[#34d399]/30 bg-[#34d399]/10 px-4 py-3 text-center text-sm font-semibold text-[#6ee7b7]"
                  role="status"
                  data-testid={`vendor-run-issue-reported-${row.deliveryId}`}
                >
                  Issue reported — dispatcher notified.
                </p>
              )}
              {!delivered && (
                <div className="vendor-run-actions border-t border-border bg-bg-surface p-3">
                  {vendorCompleteConfirmId === row.deliveryId ? (
                    <div
                      className="flex flex-col gap-4"
                      data-testid={`vendor-run-complete-confirm-${row.deliveryId}`}
                    >
                      <p className="text-center text-sm font-semibold text-[#fde68a]">
                        Complete this delivery?
                      </p>
                      <div className="vendor-run-complete-actions flex gap-4">
                        <button
                          type="button"
                          disabled={loading || !hasVendorRunSession}
                          onClick={handleVendorCompleteConfirmCancel}
                          className="action-btn action-btn-secondary flex-1 disabled:opacity-50"
                          data-testid={`vendor-run-complete-confirm-no-${row.deliveryId}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={
                            row.hasRecordedSpot !== true ||
                            loading ||
                            !hasVendorRunSession
                          }
                          onClick={() =>
                            handleVendorCompleteConfirmYes(row.deliveryId)
                          }
                          className="action-btn action-btn-delivered flex-1 disabled:opacity-40"
                          data-testid={`vendor-run-complete-confirm-yes-${row.deliveryId}`}
                        >
                          {loading ? "Completing…" : "Confirm completion"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-4">
                      {row.hasRecordedSpot !== true && (
                        <button
                          type="button"
                          disabled={loading || !hasVendorRunSession}
                          onClick={() =>
                            void openVendorRunSpotPickOnList(row.deliveryId)
                          }
                          className="action-btn vendor-run-assign-location w-full text-base font-bold tracking-wide disabled:opacity-50"
                          data-testid={`vendor-run-pick-spot-${row.deliveryId}`}
                        >
                          Assign location
                        </button>
                      )}
                      <div className="vendor-run-complete-actions flex gap-4">
                        <button
                          type="button"
                          disabled={loading || !hasVendorRunSession}
                          onClick={() => setExpandedDeliveryIds(new Set())}
                          className="action-btn action-btn-secondary flex-1 disabled:opacity-50"
                          data-testid={`vendor-run-cancel-${row.deliveryId}`}
                        >
                          Cancel / Back
                        </button>
                        <button
                          type="button"
                          disabled={loading || !hasVendorRunSession}
                          onClick={() => {
                            if (!canComplete) {
                              void openVendorRunSpotPickOnList(row.deliveryId);
                              return;
                            }
                            handleVendorCompleteTap(row.deliveryId);
                          }}
                          className="action-btn action-btn-delivered flex-1 disabled:opacity-40"
                          data-testid={`vendor-run-complete-${row.deliveryId}`}
                        >
                          Complete delivery
                        </button>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={loading || !hasVendorRunSession}
                    onClick={() =>
                      setVendorRunIssueTarget({
                        deliveryId: row.deliveryId,
                        jobId: row.jobId,
                        orderNumber: row.orderNumber,
                        vendorName: runSession?.vendorName ?? "Vendor",
                      })
                    }
                    className="vendor-run-report-issue disabled:opacity-50"
                    data-testid={`vendor-run-report-issue-${row.deliveryId}`}
                  >
                    Report an issue
                  </button>
                </div>
              )}
              {delivered && (
                <div className="vendor-run-delivered-actions space-y-3 border-t border-border bg-bg-surface p-3">
                  {fulfillmentLabel === "Partial" && (
                    <p
                      className="text-center text-sm font-semibold"
                      style={{ color: "var(--admin-purple-text)" }}
                      data-testid={`vendor-run-order-status-${row.deliveryId}`}
                    >
                      Order status: Partial
                    </p>
                  )}
                  <p
                    className="text-center text-sm font-semibold text-[#6ee7b7]"
                    data-testid={`vendor-run-complete-status-${row.deliveryId}`}
                  >
                    Physical drop-off complete
                  </p>
                  <button
                    type="button"
                    disabled={vendorRunRevertingId !== null || !hasVendorRunSession}
                    onClick={() =>
                      setVendorRunIssueTarget({
                        deliveryId: row.deliveryId,
                        jobId: row.jobId,
                        orderNumber: row.orderNumber,
                        vendorName: runSession?.vendorName ?? "Vendor",
                      })
                    }
                    className="vendor-run-report-issue disabled:opacity-50"
                    data-testid={`vendor-run-report-issue-${row.deliveryId}`}
                  >
                    Report an issue
                  </button>
                  <button
                    type="button"
                    disabled={vendorRunRevertingId !== null || !hasVendorRunSession}
                    onClick={() => void handleVendorRunUndo(row.deliveryId)}
                    className="action-btn action-btn-secondary w-full disabled:opacity-50"
                    data-testid={`vendor-run-undo-${row.deliveryId}`}
                  >
                    {vendorRunRevertingId === row.deliveryId
                      ? "Reverting…"
                      : "Undo drop-off"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      );
    };
    return (
      <div
        className={
          historyView.kind === "pin"
            ? "relative min-h-[100svh] min-h-[100dvh]"
            : undefined
        }
      >
      <VendorDeliveriesLanding
        rootTestId="vendor-run-layout"
        vendorName={headingVendorName}
        scannedContext={
          <>
            Scanned {branding.code}
            {runSession?.vendorName ? ` · ${runSession.vendorName}` : ""}
          </>
        }
        helper={
          displayedVendorPinLoadingPhase !== "idle" ? (
            <span
              className="inline-flex flex-col items-start"
              data-testid="vendor-pin-loading-status"
              data-stage={displayedVendorPinLoadingPhase}
              role="status"
              aria-live="polite"
            >
              <span className="inline-flex items-center gap-2 font-medium text-text-primary">
                <span
                  className="size-4 shrink-0 animate-spin rounded-full border-2 border-[#cbd5e1]/35 border-t-[#6ee7b7]"
                  aria-hidden="true"
                />
                <span>{vendorPinLoadingHeadline}</span>
              </span>
              {displayedVendorPinLoadingPhase === "still-loading" && (
                <span className="mt-0.5 text-[#cbd5e1]">
                  Connection may be slow.
                </span>
              )}
            </span>
          ) : (
            "Tap a job to review and complete delivery."
          )
        }
        helperTestId="vendor-run-helper"
        listToolbar={
          !showListSkeleton && vendorRunDeliveries.length > 0
            ? (
                <VendorRunSearchField
                  value={vendorRunSearchQuery}
                  onChange={setVendorRunSearchQuery}
                />
              )
            : undefined
        }
        footer={
          isPendingPinShell ? (
            <div data-testid="vendor-run-footer" aria-hidden="true" />
          ) : (
            <div data-testid="vendor-run-footer">
              <button
                type="button"
                onClick={resetFlow}
                className="action-btn action-btn-secondary w-full"
                data-testid="vendor-run-back"
              >
                ← Back
              </button>
            </div>
          )
        }
        overlay={
          <>
            {runSession && (
              <p className="sr-only" data-testid="vendor-run-session-active">
                vendor-run-session
              </p>
            )}
            {vendorRunIssueTarget && (
              <Suspense fallback={null}>
                <LazyVendorIssueModal
                  target={vendorRunIssueTarget}
                  onClose={() => setVendorRunIssueTarget(null)}
                  onSubmitted={() =>
                    setVendorRunIssueReportedIds((previous) => {
                      const next = new Set(previous);
                      next.add(vendorRunIssueTarget.deliveryId);
                      return next;
                    })
                  }
                />
              </Suspense>
            )}
            {vendorRunSpotPickDetails && (
              <VendorSpotPickFlow
                delivery={vendorRunSpotPickDetails.delivery}
                scannedLocationCode={scannedCode ?? branding.code ?? null}
                onRecorded={handleVendorRunSpotPickRecorded}
                onClose={() => setVendorRunSpotPickDetails(null)}
              />
            )}
          </>
        }
      >
          {error && (
            <p className="mb-3 text-sm text-accent-red" role="alert">
              {error}
            </p>
          )}
          {vendorRunLoadError && vendorId && (
            <PublicNetworkErrorPanel
              message={vendorRunLoadError}
              onRetry={() => void loadVendorRunDeliveries(vendorId)}
              testId="vendor-run-load-error"
            />
          )}
          {/*
            Unplanned fallback is a reusable escape hatch (D-73): prior listed
            deliveries (expected or unplanned) must not hide "Add unplanned delivery".
          */}
          <div
            className="flex flex-col gap-4"
            data-testid="vendor-run-card-list"
          >
            {showListSkeleton ? (
              <div
                data-testid="vendor-run-list-skeleton"
                className="flex flex-col gap-4"
              >
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="min-h-[136px] w-full animate-pulse rounded-2xl border border-white/10 bg-bg-secondary"
                    aria-hidden
                  />
                ))}
                <p
                  className="mt-3 text-center text-sm text-[#cbd5e1]"
                  data-testid="vendor-pin-loading-skeleton-status"
                >
                  {vendorPinLoadingHeadline}
                </p>
              </div>
            ) : (
              <>
            {vendorRunSearchNoMatches ? (
              <div
                className="vendor-deliveries-empty-card rounded-2xl border border-white/10 bg-bg-secondary px-5 py-7 text-center shadow-lg shadow-black/15"
                data-testid="vendor-run-search-no-matches"
                role="status"
              >
                <p className="text-base font-semibold text-text-primary">
                  No matching deliveries
                </p>
                <p className="mt-2 text-sm leading-5 text-[#cbd5e1]">
                  Nothing on your list matches &ldquo;{vendorRunSearchTrimmed}
                  &rdquo;. Try invoice #, PO #, or job name.
                </p>
              </div>
            ) : (
              <>
            {vendorRunListPartition.mainList.map(renderVendorRunCard)}
            {vendorRunListPartition.completedDeliveries.length > 0 && (
              <div
                className="vendor-run-completed-deliveries overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.025]"
                data-testid="vendor-run-completed-deliveries"
              >
                <button
                  type="button"
                  className={`vendor-run-completed-deliveries-toggle flex min-h-12 w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6ee7b7] focus-visible:ring-inset ${
                    vendorRunCompletedExpanded
                      ? "bg-white/[0.035]"
                      : "bg-transparent"
                  }`}
                  onClick={() =>
                    setVendorRunCompletedExpanded((previous) => !previous)
                  }
                  aria-expanded={vendorRunCompletedExpanded}
                  data-testid="vendor-run-completed-deliveries-toggle"
                >
                  <span className="text-sm font-semibold text-[#cbd5e1]">
                    Completed deliveries
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="text-xs font-semibold text-[#aebdce]">
                      {vendorRunCompletedExpanded ? "Hide" : "Show"}{" "}
                      {vendorRunListPartition.completedDeliveries.length}
                    </span>
                    <svg
                      className={`size-4 text-[#cbd5e1] transition-transform duration-150 ${
                        vendorRunCompletedExpanded ? "rotate-90" : ""
                      }`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="m9 18 6-6-6-6" />
                    </svg>
                  </span>
                </button>
                {vendorRunCompletedExpanded && (
                  <div
                    className="vendor-run-completed-deliveries-list flex flex-col gap-3 border-t border-white/[0.08] bg-black/10 p-3"
                    data-testid="vendor-run-completed-deliveries-list"
                  >
                    {vendorRunListPartition.completedDeliveries.map(
                      renderVendorRunCard,
                    )}
                  </div>
                )}
              </div>
            )}
              </>
            )}
          {!vendorRunLoadError && (vendorRunDeliveries.length === 0 ? (
            <div
              className="vendor-deliveries-empty-card rounded-2xl border border-white/10 bg-bg-secondary px-5 py-6 text-center shadow-lg shadow-black/15"
              data-testid="vendor-unplanned-empty-state"
            >
              <div className="mx-auto flex size-12 items-center justify-center rounded-xl border border-[#6ee7b7]/30 bg-[#34d399]/10 text-[#6ee7b7]">
                <svg
                  className="size-6"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M20 7 12 3 4 7m16 0-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
                  />
                </svg>
              </div>
              <h2 className="mt-4 text-xl font-bold tracking-tight text-text-primary">
                Don&apos;t see this delivery?
              </h2>
              <p className="mt-2 text-sm leading-6 text-text-secondary">
                {runSession?.vendorName ?? "Your company"} can add an invoice,
                PO, or order that isn&apos;t listed.
              </p>
              <button
                type="button"
                className="tap-target mt-5 min-h-12 w-full rounded-xl bg-[#047857] px-4 py-3 text-base font-bold text-white shadow-md shadow-black/20 transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6ee7b7] focus-visible:ring-offset-2 focus-visible:ring-offset-bg-secondary"
                data-testid="vendor-unplanned-entry-cta"
                onClick={openUnplannedFromVendorList}
              >
                Add unplanned delivery
              </button>
            </div>
          ) : (
            <div
              className="vendor-deliveries-empty-card rounded-2xl border border-white/10 bg-bg-secondary px-5 py-5 text-center shadow-lg shadow-black/15"
              data-testid="vendor-unplanned-fallback"
            >
              <h2 className="text-lg font-bold tracking-tight text-text-primary">
                Don&apos;t see this delivery?
              </h2>
              <p className="mt-1.5 text-sm leading-6 text-text-secondary">
                Add another invoice, PO, or order that isn&apos;t listed yet.
              </p>
              <button
                type="button"
                className="tap-target mt-4 min-h-12 w-full rounded-xl bg-[#047857] px-4 py-3 text-base font-bold text-white shadow-md shadow-black/20 transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6ee7b7] focus-visible:ring-offset-2 focus-visible:ring-offset-bg-secondary"
                data-testid="vendor-unplanned-entry-cta"
                onClick={openUnplannedFromVendorList}
              >
                Add unplanned delivery
              </button>
            </div>
          ))}
              </>
            )}
          </div>
      </VendorDeliveriesLanding>
      {historyView.kind === "pin" && (
        <div
          className={
            pinOpeningList
              ? "sr-only"
              : "flex min-h-0 flex-1 flex-col"
          }
          aria-hidden={pinOpeningList ? true : undefined}
        >
          {!pinOpeningList && (
            <div
              className="shrink-0 border-b border-border bg-bg-surface px-3 text-center"
              style={{ paddingBlock: "clamp(0.25rem, 0.9svh, 0.5rem)" }}
              data-testid="location-scan-pin-header"
            >
              <p className="text-[10px] font-semibold uppercase leading-3 tracking-[0.18em] text-text-secondary [@media(max-height:600px)]:hidden">
                Staging location
              </p>
              <p
                className="font-mono text-2xl font-bold leading-none text-text-primary"
                style={{ marginTop: "clamp(2px, 0.4svh, 4px)" }}
              >
                {branding.code}
              </p>
              <p
                className="text-xs leading-4 text-text-secondary"
                style={{ marginTop: "clamp(2px, 0.4svh, 4px)" }}
              >
                {branding.label}
              </p>
            </div>
          )}
          <LocationScanPinGate
            stagingLocationCode={locationCode}
            onVerified={handleLocationScanPinVerified}
            onSubmitStart={handlePinSubmitStart}
            onSubmitError={handlePinSubmitError}
            errorMessage={pinSubmitError}
          />
        </div>
      )}
      </div>
    );
  }

  if (
    historyView.kind === "delivery" &&
    branding &&
    step !== "hub" &&
    step !== "done" &&
    step !== "pin"
  ) {
    return (
      <div className="app-container flex flex-col h-screen h-dvh bg-bg-primary items-center justify-center px-6">
        <p className="text-sm text-text-secondary">Opening delivery…</p>
      </div>
    );
  }

  if (step === "list" && branding && historyView.kind === "deliveries") {
    const jobSession = jobId ? getJobPinSession(jobId) : null;
    const headingVendorName =
      jobSession?.vendorName ?? deliveries[0]?.vendorName;
    const jobDeliverySearchTrimmed = jobDeliverySearchQuery.trim();
    const jobDeliverySearchNoMatches =
      jobDeliverySearchTrimmed.length > 0 &&
      jobDeliveriesForList.length === 0 &&
      deliveries.length > 0;
    return (
      <VendorDeliveriesLanding
        rootTestId="vendor-job-deliveries"
        vendorName={headingVendorName}
        scannedContext={
          <>
            Scanned {branding.code}
            {scannedCode && scannedCode !== branding.code
              ? ` · PIN job spots below`
              : ""}
          </>
        }
        helper="Select an order to confirm delivery"
        listToolbar={
          deliveries.length > 0
            ? (
                <VendorRunSearchField
                  id="vendor-job-delivery-search-input"
                  value={jobDeliverySearchQuery}
                  onChange={setJobDeliverySearchQuery}
                />
              )
            : undefined
        }
        footer={
          <button
            type="button"
            onClick={resetFlow}
            className="action-btn action-btn-secondary w-full"
          >
            ← Back
          </button>
        }
        overlay={
          jobSession ? (
            <p className="sr-only" data-testid="job-session-active">
              job-session
            </p>
          ) : null
        }
      >
            <div className="vendor-deliveries-card-list-inner flex flex-col gap-4">
              {jobDeliverySearchNoMatches ? (
                <div
                  className="vendor-deliveries-empty-card rounded-2xl border border-white/10 bg-bg-secondary px-5 py-7 text-center shadow-lg shadow-black/15"
                  data-testid="vendor-run-search-no-matches"
                  role="status"
                >
                  <p className="text-base font-semibold text-text-primary">
                    No matching deliveries
                  </p>
                  <p className="mt-2 text-sm leading-5 text-[#cbd5e1]">
                    Nothing on your list matches &ldquo;
                    {jobDeliverySearchTrimmed}&rdquo;. Try invoice #, PO #, or
                    job name.
                  </p>
                </div>
              ) : null}
              {jobDeliveriesForList.map((row) => {
                const fulfillmentTone = vendorFulfillmentTone(
                  deriveVendorOrderFulfillmentLabel({
                    deliveryStatus: row.status,
                    vendorPhysicalDropoffConfirmed:
                      row.vendorPhysicalDropoffConfirmed,
                  }),
                );
                return (
                  <button
                    key={row.deliveryId}
                    type="button"
                    disabled={loading}
              onClick={() => {
                goToHistoryView({
                  kind: "delivery",
                  deliveryId: row.deliveryId,
                });
              }}
                    className={`vendor-compact-card min-h-11 w-full overflow-hidden rounded-2xl border bg-bg-secondary text-left shadow-lg shadow-black/20 touch-manipulation transition active:scale-[0.99] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      fulfillmentTone === "delivered"
                        ? "vendor-compact-card-delivered"
                        : fulfillmentTone === "partial"
                          ? "vendor-compact-card-partial"
                          : "border-white/10"
                    }`}
                    data-testid={`vendor-job-delivery-${row.deliveryId}`}
                    data-delivered={
                      row.vendorPhysicalDropoffConfirmed ? "true" : "false"
                    }
                    data-fulfillment={fulfillmentTone}
                  >
                    <VendorCompactDeliveryCard
                      deliveryId={row.deliveryId}
                      variant="vendor-job"
                      jobName={row.jobName}
                      orderNumber={row.orderNumber}
                      vendorInvoiceNumber={row.vendorInvoiceNumber}
                      poNumber={row.poNumber}
                      stagingLocationCodes={row.stagingLocationCodes}
                      delivered={row.vendorPhysicalDropoffConfirmed === true}
                      fulfillment={fulfillmentTone}
                    />
                  </button>
                );
              })}

              {deliveries.length === 0 && (
                <div className="vendor-deliveries-empty-card rounded-2xl border border-white/10 bg-bg-secondary px-5 py-7 text-center shadow-lg shadow-black/15">
                  <p className="text-sm leading-5 text-[#cbd5e1]">
                    No active deliveries for this job.
                  </p>
                </div>
              )}
            </div>
      </VendorDeliveriesLanding>
    );
  }

  if (step === "hub" && deliveryDetails) {
    return (
      <div className="app-container vendor-mobile-shell bg-bg-primary">
        {branding && (
          <div className="shrink-0 px-6 py-3 border-b border-border bg-bg-surface text-center">
            <p className="text-xs text-text-secondary">
              Location {branding.code}
            </p>
          </div>
        )}
        <div className="flex flex-1 min-h-0 flex-col">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-4">
                <p className="text-sm text-text-secondary">Loading…</p>
              </div>
            }
          >
            <LazyVendorDeliveredHub
              deliveryDetails={deliveryDetails}
              loading={loading}
              error={error}
              reverting={reverting}
              geofenceOutside={outsideGeofence === true}
              geofenceEnforce={vendorGeofenceEnforce}
              scannedLocationCode={scannedCode ?? branding?.code ?? null}
              onDeliveryUpdated={(updated) => {
                setDeliveryDetails((prev) =>
                  prev ? { ...prev, delivery: updated } : prev,
                );
              }}
              onDelivered={(lineExceptions) =>
                handleMarkDelivered(lineExceptions)
              }
              onUndoDelivered={() => handleRevertDelivered()}
              onBack={() => {
                if (sessionScope === "vendor" && vendorId) {
                  goToHistoryView({ kind: "deliveries" }, { replace: true });
                  return;
                }
                if (deliveries.length > 1) {
                  goToHistoryView({ kind: "deliveries" }, { replace: true });
                  return;
                }
                resetFlow();
              }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  if (step === "done" && deliveryDetails) {
    return (
      <div className="app-container flex flex-col h-screen h-dvh bg-bg-primary items-center justify-center px-6 text-center">
        <h2 className="text-2xl font-bold text-text-primary mb-4">
          Delivery Confirmed
        </h2>
        <p className="text-sm text-text-secondary mb-8">
          {deliveryDetails.delivery.orderNumber} ·{" "}
          {deliveryDetails.job?.jobName ?? "Job"}
        </p>
        <button
          type="button"
          onClick={resetFlow}
          className="action-btn action-btn-delivered w-full max-w-sm"
        >
          Done
        </button>
      </div>
    );
  }

  return (
    <div className="app-container flex flex-col h-screen h-dvh bg-bg-primary items-center justify-center px-6">
      <p className="text-sm text-text-secondary">
        Loading…
      </p>
    </div>
  );
}
