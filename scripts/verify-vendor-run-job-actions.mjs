/**
 * Company-run vendor job-detail actions (mocked callables).
 * No live PIN or Firestore writes. Phone viewport 390×844.
 *
 * Usage:
 *   npm run dev
 *   node scripts/verify-vendor-run-job-actions.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { resolve } from "path";
import { resolveAppBase } from "./resolveAppBase.mjs";
import {
  assertReadableTextContrast,
  VENDOR_RUN_COMPLETED_DELIVERIES_CONTRAST_SPEC,
  VENDOR_RUN_COMPLETE_CONFIRM_CONTRAST_SPEC,
  VENDOR_RUN_DELIVERED_ROW_CONTRAST_SPEC,
  VENDOR_RUN_LAYOUT_CONTRAST_SPEC,
  VENDOR_RUN_PARTIAL_ROW_CONTRAST_SPEC,
} from "./lib/ui-text-contrast-lib.mjs";

const baseUrl = process.env.STAGEVERIFY_BASE_URL ?? "http://127.0.0.1:5173";
const appBase = resolveAppBase(baseUrl);
const outDir = resolve(process.cwd(), "screenshots", "vendor-run-job-actions");
mkdirSync(outDir, { recursive: true });

const vendorPinLoadingContrastSpec = {
  rootSelector: '[data-testid="vendor-run-layout"]',
  elements: [
    {
      name: "vendor PIN loading status",
      selector: '[data-testid="vendor-pin-loading-status"]',
    },
    {
      name: "vendor PIN skeleton loading status",
      selector: '[data-testid="vendor-pin-loading-skeleton-status"]',
    },
  ],
};

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}: ${name}${detail ? ` — ${detail}` : ""}`);
}

async function assertOutlinedVendorButton(page, testId, label) {
  const metrics = await page.getByTestId(testId).evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      borderWidth: parseFloat(style.borderTopWidth),
      borderStyle: style.borderStyle,
      borderRadius: parseFloat(style.borderRadius),
    };
  });
  record(
    `${label} uses 2px outlined border (12px radius)`,
    metrics.borderStyle === "solid" &&
      metrics.borderWidth >= 1.9 &&
      metrics.borderRadius >= 11.5,
    `width=${metrics.borderWidth}px radius=${metrics.borderRadius}px`,
  );
}

async function enterPin(page, digits) {
  for (const digit of digits) {
    await page.getByRole("button", { name: digit, exact: true }).click();
  }
}

function parseCallablePostData(route) {
  try {
    return JSON.parse(route.request().postData() ?? "{}");
  } catch {
    return {};
  }
}

async function fulfillCallableWarmupInvalidArgument(route) {
  await route.fulfill({
    status: 400,
    contentType: "application/json",
    body: JSON.stringify({
      error: {
        message: "invalid-argument",
        status: "INVALID_ARGUMENT",
      },
    }),
  });
}

(async () => {
  const hoursAgoIso = (hours) =>
    new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  let vendorRunRows = [
    {
      deliveryId: "verify-run-active-a",
      jobId: "job-a",
      jobName: "Riverside Medical Center",
      orderNumber: "ORDER-100",
      vendorInvoiceNumber: "INV-100",
      poNumber: "PO-100",
      stagingLocationCodes: ["G2"],
      hasAssignableSpot: true,
      hasRecordedSpot: true,
      vendorPhysicalDropoffConfirmed: false,
      items: [{ id: "item-a", description: "Air handler", qtyOrdered: 1 }],
    },
    {
      deliveryId: "verify-run-delivered-b",
      jobId: "job-b",
      jobName: "Oak Street Offices",
      orderNumber: "ORDER-200",
      vendorInvoiceNumber: "INV-200",
      poNumber: "PO-200",
      stagingLocationCodes: ["S1-A"],
      hasAssignableSpot: true,
      hasRecordedSpot: true,
      vendorPhysicalDropoffConfirmed: true,
      vendorPhysicalDropoffConfirmedAt: hoursAgoIso(1),
      items: [
        {
          id: "item-b",
          description: "Thermostat",
          qtyOrdered: 4,
          qtyReceived: 4,
          qtyBackordered: 0,
        },
      ],
    },
    {
      deliveryId: "verify-run-active-c",
      jobId: "job-c",
      jobName: "Northside School",
      orderNumber: "ORDER-300",
      vendorInvoiceNumber: "INV-300",
      poNumber: "PO-300",
      stagingLocationCodes: ["G1"],
      hasAssignableSpot: true,
      hasRecordedSpot: true,
      vendorPhysicalDropoffConfirmed: false,
      items: [{ id: "item-c", description: "Condensing unit", qtyOrdered: 1 }],
    },
    {
      deliveryId: "verify-run-staging-only-g1",
      jobId: "job-staging",
      jobName: "Staging Code Only Shop",
      orderNumber: "ORDER-STG",
      vendorInvoiceNumber: "INV-STG",
      poNumber: "PO-STG",
      stagingLocationCodes: ["G1"],
      hasAssignableSpot: false,
      hasRecordedSpot: false,
      vendorPhysicalDropoffConfirmed: false,
      items: [{ id: "item-stg", description: "Duct kit", qtyOrdered: 1 }],
    },
    {
      deliveryId: "verify-run-no-spot",
      jobId: "job-nospot",
      jobName: "No Spot Shop",
      orderNumber: "ORDER-NS",
      vendorInvoiceNumber: "INV-NS",
      poNumber: "PO-NS",
      stagingLocationCodes: [],
      hasAssignableSpot: false,
      hasRecordedSpot: false,
      vendorPhysicalDropoffConfirmed: false,
      items: [{ id: "item-ns", description: "Filter", qtyOrdered: 1 }],
    },
    {
      deliveryId: "verify-run-partial-d",
      jobId: "job-d",
      jobName: "Partial Backorder Shop",
      orderNumber: "6168008",
      vendorInvoiceNumber: "6168008",
      poNumber: "PO-8008",
      stagingLocationCodes: ["S2"],
      hasAssignableSpot: true,
      hasRecordedSpot: true,
      vendorPhysicalDropoffConfirmed: true,
      status: "partial",
      items: [
        {
          id: "item-d-ok",
          description: "Air handler 3-ton",
          qtyOrdered: 1,
          qtyReceived: 1,
          qtyBackordered: 0,
        },
        {
          id: "item-d-bo",
          description: "TXV 5/8 ODM long description that wraps on a phone",
          qtyOrdered: 2,
          qtyReceived: 0,
          qtyBackordered: 2,
          status: "backordered",
        },
        {
          id: "item-d-missing",
          description: "Filter MERV 13",
          qtyOrdered: 8,
          qtyReceived: 0,
          qtyBackordered: 0,
        },
      ],
    },
    {
      deliveryId: "verify-run-completed-48h",
      jobId: "job-48h",
      jobName: "Completed 48h Shop",
      orderNumber: "ORDER-480",
      vendorInvoiceNumber: "INV-480",
      poNumber: "PO-480",
      stagingLocationCodes: ["G3"],
      hasAssignableSpot: true,
      hasRecordedSpot: true,
      vendorPhysicalDropoffConfirmed: true,
      vendorPhysicalDropoffConfirmedAt: hoursAgoIso(48),
      items: [
        {
          id: "item-48h",
          description: "Duct section",
          qtyOrdered: 1,
          qtyReceived: 1,
          qtyBackordered: 0,
        },
      ],
    },
    {
      deliveryId: "verify-run-completed-80h",
      jobId: "job-80h",
      jobName: "Hidden 80h Shop",
      orderNumber: "ORDER-800",
      vendorInvoiceNumber: "INV-800",
      poNumber: "PO-800",
      stagingLocationCodes: ["G4"],
      hasAssignableSpot: true,
      hasRecordedSpot: true,
      vendorPhysicalDropoffConfirmed: true,
      vendorPhysicalDropoffConfirmedAt: hoursAgoIso(80),
      items: [
        {
          id: "item-80h",
          description: "Old coil",
          qtyOrdered: 1,
          qtyReceived: 1,
          qtyBackordered: 0,
        },
      ],
    },
  ];
  let lastVendorRunCompleteIds = [];
  let omitFromVendorRunList = new Set();
  let bulkWriteCount = 0;
  let bulkRouteDelayMs = 0;
  const materialIssueRequests = [];
  const vendorReceiveDetailsIds = [];
  let vendorReceiveDetailsFinished = 0;
  let pinResolveFulfilled = false;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  await page.route("**/getLocationPublicBranding", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          found: true,
          locationId: "staging-g2",
          code: "G2",
          label: "Ground 2",
          type: "ground",
        },
      }),
    });
  });
  await page.route("**/resolveLocationScanPin", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.pin) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1200));
    pinResolveFulfilled = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          success: true,
          accessType: "vendor",
          vendorId: "vendor-verify-run",
          vendorName: "Johnstone Supply",
          sessionToken: "verify-run-session",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          scannedStagingLocationCode: "G2",
          sessionScope: "vendor",
          deliveryId: "verify-run-active-a",
        },
      }),
    });
  });
  await page.route("**/getVendorReceiveDetails", async (route) => {
    const requestBody = JSON.parse(route.request().postData() ?? "{}");
    const deliveryId = requestBody.data?.deliveryId ?? "";
    vendorReceiveDetailsIds.push(deliveryId);
    const row = vendorRunRows.find((entry) => entry.deliveryId === deliveryId);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    vendorReceiveDetailsFinished += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          delivery: {
            id: deliveryId,
            orderNumber: row?.orderNumber ?? "",
            jobId: row?.jobId ?? "",
            vendorId: "vendor-verify",
            vendorName: "Verify Vendor",
            status: row?.status ?? "pending",
            stagingLocationId: row?.hasRecordedSpot ? "staging-verify" : "",
            vendorPhysicalDropoffConfirmed:
              row?.vendorPhysicalDropoffConfirmed === true,
            vendorPhysicalDropoffConfirmedAt:
              row?.vendorPhysicalDropoffConfirmedAt ?? null,
          },
          vendor: { id: "vendor-verify", name: "Verify Vendor" },
          job: { id: row?.jobId ?? "", jobName: row?.jobName ?? "Job" },
          purchaseOrder: null,
          stagingLocation: row?.hasRecordedSpot && row?.stagingLocationCodes?.[0]
            ? {
                id: "staging-verify",
                code: row.stagingLocationCodes[0],
                label: row.stagingLocationCodes[0],
                type: "ground",
                status: "Active",
              }
            : null,
          items: (row?.items ?? []).map((item) => ({
            ...item,
            qtyReceived: row?.vendorPhysicalDropoffConfirmed
              ? (item.qtyReceived ?? item.qtyOrdered ?? 0)
              : (item.qtyReceived ?? 0),
            qtyBackordered: item.qtyBackordered ?? 0,
          })),
        },
      }),
    });
  });
  let vendorRunDeliveriesFulfilled = false;
  await page.route("**/getVendorRunDeliveries", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.sessionToken) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 800));
    vendorRunDeliveriesFulfilled = true;
    const visibleRows = vendorRunRows.filter(
      (row) => !omitFromVendorRunList.has(row.deliveryId),
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          vendorId: "vendor-verify-run",
          scannedStagingLocationCode: "G2",
          deliveries: visibleRows,
        },
      }),
    });
  });
  await page.route("**/markVendorDeliveriesBulk", async (route) => {
    if (bulkRouteDelayMs > 0) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, bulkRouteDelayMs));
    }
    const requestBody = JSON.parse(route.request().postData() ?? "{}");
    const deliveryIds = requestBody.data?.deliveryIds ?? [];
    bulkWriteCount += 1;
    lastVendorRunCompleteIds = deliveryIds;
    omitFromVendorRunList = new Set(deliveryIds);
    vendorRunRows = vendorRunRows.map((row) =>
      deliveryIds.includes(row.deliveryId)
        ? {
            ...row,
            vendorPhysicalDropoffConfirmed: true,
            vendorPhysicalDropoffConfirmedAt: new Date().toISOString(),
            items: row.items.map((item) => ({
              ...item,
              qtyReceived: item.qtyReceived ?? item.qtyOrdered ?? 0,
              qtyBackordered: item.qtyBackordered ?? 0,
            })),
          }
        : row,
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          results: deliveryIds.map((id) => ({
            deliveryId: id,
            success: true,
            vendorPhysicalDropoffConfirmed: true,
          })),
        },
      }),
    });
  });
  await page.route("**/createMaterialIssue", async (route) => {
    const requestBody = JSON.parse(route.request().postData() ?? "{}");
    const {
      deliveryOrderId,
      jobId,
      type,
      description,
    } = requestBody.data ?? {};
    materialIssueRequests.push({
      deliveryOrderId,
      jobId,
      type,
      description,
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          issueId: `issue-${materialIssueRequests.length}`,
          duplicate: false,
        },
      }),
    });
  });

  const legacyCachePayload = JSON.stringify({
    deliveries: [vendorRunRows[0]],
    scannedStagingLocationCode: "G2",
    vendorName: "Johnstone Supply",
    cachedAt: Date.now(),
  });
  const legacyContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const pageLegacy = await legacyContext.newPage();
  await pageLegacy.addInitScript(
    ({ cacheKey, payload }) => {
      localStorage.setItem(cacheKey, payload);
    },
    {
      cacheKey: "stageverify_vendor_run_list_vendor-verify-run",
      payload: legacyCachePayload,
    },
  );
  await pageLegacy.route("**/getLocationPublicBranding", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          found: true,
          locationId: "staging-g2",
          code: "G2",
          label: "Ground 2",
          type: "ground",
        },
      }),
    });
  });
  let legacyPinResolveFulfilled = false;
  await pageLegacy.route("**/resolveLocationScanPin", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.pin) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1200));
    legacyPinResolveFulfilled = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          success: true,
          accessType: "vendor",
          vendorId: "vendor-verify-run",
          vendorName: "Johnstone Supply",
          sessionToken: "verify-run-session-legacy",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          scannedStagingLocationCode: "G2",
          sessionScope: "vendor",
          deliveryId: "verify-run-active-a",
        },
      }),
    });
  });
  await pageLegacy.route("**/getVendorRunDeliveries", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.sessionToken) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 800));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          vendorId: "vendor-verify-run",
          scannedStagingLocationCode: "G2",
          deliveries: vendorRunRows,
        },
      }),
    });
  });
  await pageLegacy.goto(`${appBase}/#/s?loc=G2`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await pageLegacy.getByRole("heading", { name: "Enter PIN" }).waitFor({
    timeout: 30_000,
  });
  await enterPin(pageLegacy, "9876");
  const verifyBtnLegacy = pageLegacy.getByTestId("location-scan-pin-verify");
  if (await verifyBtnLegacy.isVisible().catch(() => false)) {
    await verifyBtnLegacy.click();
  }
  const legacyRowDeadline = Date.now() + 5000;
  let legacyRowBeforePinResolve = false;
  const legacyFirstRow = pageLegacy.getByTestId(
    "vendor-run-row-verify-run-active-a",
  );
  while (Date.now() < legacyRowDeadline && !legacyPinResolveFulfilled) {
    if (await legacyFirstRow.isVisible().catch(() => false)) {
      legacyRowBeforePinResolve = true;
      break;
    }
    await pageLegacy.waitForTimeout(25);
  }
  record(
    "legacy list cache row visible before PIN CF returns (no last-vendor key)",
    legacyRowBeforePinResolve,
  );
  await pageLegacy.close();
  await legacyContext.close();

  await page.goto(`${appBase}/#/s?loc=G2`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.getByRole("heading", { name: "Enter PIN" }).waitFor({
    timeout: 30_000,
  });
  record("PIN chrome visible before session", true);
  await enterPin(page, "9876");
  const verifyBtn = page.getByTestId("location-scan-pin-verify");
  if (await verifyBtn.isVisible().catch(() => false)) {
    await verifyBtn.click();
  }

  const shellDeadline = Date.now() + 5000;
  let pendingShellAsserted = false;
  while (Date.now() < shellDeadline && !pinResolveFulfilled) {
    const layoutVisible = await page
      .getByTestId("vendor-run-layout")
      .isVisible()
      .catch(() => false);
    if (layoutVisible) {
      pendingShellAsserted = true;
      record("pending shell visible before PIN CF returns", true);
      record(
        "vendor-deliveries-heading visible during pending shell",
        await page.getByTestId("vendor-deliveries-heading").isVisible(),
      );
      const pendingHeading =
        (await page.getByTestId("vendor-deliveries-heading").textContent()) ??
        "";
      record(
        "pending heading is generic DELIVERIES before PIN success",
        pendingHeading.trim() === "DELIVERIES",
        pendingHeading.trim(),
      );
      record(
        "skeleton visible during pending PIN verify",
        await page.getByTestId("vendor-run-list-skeleton").isVisible(),
      );
      const pinLoadingStatus = page.getByTestId("vendor-pin-loading-status");
      record(
        "pending shell immediately says Checking PIN",
        (await pinLoadingStatus.getAttribute("data-stage")) === "checking-pin" &&
          ((await pinLoadingStatus.textContent()) ?? "").includes(
            "Checking PIN…",
          ),
      );
      await assertReadableTextContrast(page, vendorPinLoadingContrastSpec);
      record("D-42 pending PIN loading contrast", true);
      record(
        "no delivery rows during pending PIN verify",
        (await page.locator('[data-testid^="vendor-run-row-"]').count()) === 0,
      );
      record(
        "empty-state CTA hidden during pending PIN verify",
        !(await page
          .getByTestId("vendor-unplanned-empty-state")
          .isVisible()
          .catch(() => false)),
      );
      record(
        "generic Loading… not shown during pending shell",
        !(await page
          .getByText("Loading…", { exact: true })
          .isVisible()
          .catch(() => false)),
      );
      break;
    }
    await page.waitForTimeout(50);
  }
  if (!pendingShellAsserted) {
    record(
      "pending shell visible before PIN CF returns",
      false,
      pinResolveFulfilled ? "PIN resolved before shell" : "timeout",
    );
  }

  const pinHeadingDeadline = Date.now() + 5000;
  let headingFromPinBeforeList = false;
  let loadingDeliveriesStageBeforeList = false;
  while (Date.now() < pinHeadingDeadline && !vendorRunDeliveriesFulfilled) {
    if (pinResolveFulfilled) {
      const headingText =
        (await page.getByTestId("vendor-deliveries-heading").textContent()) ??
        "";
      if (headingText.includes("JOHNSTONE SUPPLY DELIVERIES")) {
        headingFromPinBeforeList = true;
        const loadingStatus = page.getByTestId("vendor-pin-loading-status");
        loadingDeliveriesStageBeforeList =
          (await loadingStatus.getAttribute("data-stage")) ===
            "loading-deliveries" &&
          ((await loadingStatus.textContent()) ?? "").includes(
            "Loading deliveries…",
          );
        break;
      }
    }
    await page.waitForTimeout(25);
  }
  record(
    "vendor heading from PIN before list CF returns (cold)",
    headingFromPinBeforeList,
  );
  record(
    "PIN success advances to Loading deliveries before cards",
    loadingDeliveriesStageBeforeList,
  );
  await assertReadableTextContrast(page, vendorPinLoadingContrastSpec);
  record("D-42 delivery-loading contrast", true);

  await page.getByTestId("vendor-run-layout").waitFor({ timeout: 45_000 });
  record("company-run list lands after PIN", true);

  const headingDeadline = Date.now() + 15_000;
  let headingAfterPin = "";
  let headingShowsVendor = false;
  while (Date.now() < headingDeadline) {
    headingAfterPin =
      (await page.getByTestId("vendor-deliveries-heading").textContent()) ?? "";
    if (headingAfterPin.includes("JOHNSTONE SUPPLY DELIVERIES")) {
      headingShowsVendor = true;
      break;
    }
    await page.waitForTimeout(50);
  }
  record(
    "vendor heading shows company name after PIN success",
    headingShowsVendor,
    headingAfterPin.trim(),
  );
  record(
    "skeleton visible during initial list load",
    await page.getByTestId("vendor-run-list-skeleton").isVisible(),
  );
  record(
    "empty-state CTA hidden during initial list load",
    !(await page
      .getByTestId("vendor-unplanned-empty-state")
      .isVisible()
      .catch(() => false)),
  );
  const firstRow = page.getByTestId("vendor-run-row-verify-run-active-a");
  const pollDeadline = Date.now() + 20_000;
  let hydrationAfterFirstCard = false;
  let firstRowSeen = false;
  while (Date.now() < pollDeadline) {
    const visible = await firstRow.isVisible().catch(() => false);
    if (visible) {
      firstRowSeen = true;
      hydrationAfterFirstCard = vendorReceiveDetailsIds.length === 0;
      break;
    }
    await page.waitForTimeout(5);
  }
  if (!firstRowSeen) {
    await firstRow.waitFor({ timeout: pollDeadline - Date.now() });
  }
  record(
    "no detail fetches before first row paints (after-paint yield)",
    hydrationAfterFirstCard,
    `started=${vendorReceiveDetailsIds.length}`,
  );
  record(
    "skeleton hidden after list paints",
    !(await page
      .getByTestId("vendor-run-list-skeleton")
      .isVisible()
      .catch(() => false)),
  );
  record(
    "list paints before detail hydration settles",
    vendorReceiveDetailsFinished < vendorReceiveDetailsIds.length ||
      vendorReceiveDetailsFinished === 0,
    `finished=${vendorReceiveDetailsFinished} started=${vendorReceiveDetailsIds.length}`,
  );
  await page.waitForTimeout(400);
  const uniqueDetailIds = [...new Set(vendorReceiveDetailsIds)];
  const expectedDetailIds = [
    "verify-run-active-a",
    "verify-run-active-c",
    "verify-run-staging-only-g1",
    "verify-run-no-spot",
  ].sort();
  record(
    "getVendorReceiveDetails once per missing-qty job",
    vendorReceiveDetailsIds.length === 4 &&
      uniqueDetailIds.sort().join(",") === expectedDetailIds.join(","),
    vendorReceiveDetailsIds.join(","),
  );

  vendorRunDeliveriesFulfilled = false;
  pinResolveFulfilled = false;
  const page2 = await context.newPage();
  await page2.route("**/getLocationPublicBranding", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          found: true,
          locationId: "staging-g2",
          code: "G2",
          label: "Ground 2",
          type: "ground",
        },
      }),
    });
  });
  await page2.route("**/resolveLocationScanPin", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.pin) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1200));
    pinResolveFulfilled = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          success: true,
          accessType: "vendor",
          vendorId: "vendor-verify-run",
          vendorName: "Johnstone Supply",
          sessionToken: "verify-run-session-tab2",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          scannedStagingLocationCode: "G2",
          sessionScope: "vendor",
          deliveryId: "verify-run-active-a",
        },
      }),
    });
  });
  await page2.route("**/getVendorRunDeliveries", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.sessionToken) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 800));
    vendorRunDeliveriesFulfilled = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          vendorId: "vendor-verify-run",
          scannedStagingLocationCode: "G2",
          deliveries: vendorRunRows,
        },
      }),
    });
  });
  await page2.goto(`${appBase}/#/s?loc=G2`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page2.getByRole("heading", { name: "Enter PIN" }).waitFor({
    timeout: 30_000,
  });
  await enterPin(page2, "9876");
  const verifyBtn2 = page2.getByTestId("location-scan-pin-verify");
  if (await verifyBtn2.isVisible().catch(() => false)) {
    await verifyBtn2.click();
  }
  const crossTabRowDeadline = Date.now() + 5000;
  let crossTabRowBeforePinResolve = false;
  const crossTabFirstRow = page2.getByTestId(
    "vendor-run-row-verify-run-active-a",
  );
  while (Date.now() < crossTabRowDeadline && !pinResolveFulfilled) {
    if (await crossTabFirstRow.isVisible().catch(() => false)) {
      crossTabRowBeforePinResolve = true;
      break;
    }
    await page2.waitForTimeout(25);
  }
  record(
    "cached first row visible before PIN CF returns (submit paint)",
    crossTabRowBeforePinResolve,
  );
  let crossTabRowBeforeList = false;
  while (Date.now() < crossTabRowDeadline && !vendorRunDeliveriesFulfilled) {
    if (await crossTabFirstRow.isVisible().catch(() => false)) {
      crossTabRowBeforeList = true;
      break;
    }
    await page2.waitForTimeout(25);
  }
  record(
    "cached first row visible before list CF returns (new tab / localStorage)",
    crossTabRowBeforeList,
  );
  await crossTabFirstRow.waitFor({ timeout: 20_000 });
  await page2.close();

  record(
    "helper is per-job review copy",
    ((await page.getByTestId("vendor-run-helper").textContent()) ?? "").includes(
      "Tap a job to review and complete delivery",
    ),
  );
  record(
    "no global bulk Delivered button",
    !(await page.getByTestId("vendor-run-bulk-deliver").isVisible().catch(() => false)),
  );

  const rowOrder = async () =>
    page
      .locator(
        '[data-testid="vendor-run-card-list"] > [data-testid^="vendor-run-row-"]',
      )
      .evaluateAll((rows) =>
        rows.map((row) =>
          (row.getAttribute("data-testid") ?? "").replace("vendor-run-row-", ""),
        ),
      );
  const expectedInitialOrder = [
    "verify-run-partial-d",
    "verify-run-active-a",
    "verify-run-active-c",
    "verify-run-staging-only-g1",
    "verify-run-no-spot",
    "verify-run-delivered-b",
  ];
  record(
    "lifecycle main list: Partial then open then recent Delivered",
    JSON.stringify(await rowOrder()) === JSON.stringify(expectedInitialOrder),
    (await rowOrder()).join(" → "),
  );
  record(
    "48h completed job not in main list",
    !(await page
      .getByTestId("vendor-run-row-verify-run-completed-48h")
      .isVisible()
      .catch(() => false)),
  );
  record(
    "80h completed job not visible anywhere",
    !(await page
      .getByTestId("vendor-run-row-verify-run-completed-80h")
      .isVisible()
      .catch(() => false)),
  );
  record(
    "Completed deliveries section collapsed by default",
    (await page.getByTestId("vendor-run-completed-deliveries-toggle").isVisible()) &&
      (await page
        .getByTestId("vendor-run-completed-deliveries-toggle")
        .getAttribute("aria-expanded")) === "false",
  );
  await assertReadableTextContrast(
    page,
    VENDOR_RUN_COMPLETED_DELIVERIES_CONTRAST_SPEC,
  );
  record("D-42 completed deliveries toggle contrast", true);
  await page.getByTestId("vendor-run-completed-deliveries-toggle").click();
  const completedList = page.getByTestId("vendor-run-completed-deliveries-list");
  record(
    "expand Completed deliveries shows 24–72h jobs only",
    (await page
      .getByTestId("vendor-run-completed-deliveries-toggle")
      .getAttribute("aria-expanded")) === "true" &&
      (await completedList
        .getByTestId("vendor-run-row-verify-run-completed-48h")
        .isVisible()) &&
      !(await completedList
        .getByTestId("vendor-run-row-verify-run-completed-80h")
        .isVisible()
        .catch(() => false)) &&
      !(await completedList
        .getByTestId("vendor-run-row-verify-run-delivered-b")
        .isVisible()
        .catch(() => false)),
  );
  await page.getByTestId("vendor-run-completed-deliveries-toggle").click();

  const detailsA = page.getByTestId("vendor-run-details-verify-run-active-a");
  const detailsC = page.getByTestId("vendor-run-details-verify-run-active-c");
  await page.getByTestId("vendor-run-toggle-verify-run-active-a").click();
  record("unfinished job expands with Complete delivery", await detailsA.isVisible());
  record(
    "Complete delivery is inside the expanded job",
    await page.getByTestId("vendor-run-complete-verify-run-active-a").isVisible(),
  );
  record(
    "Cancel / Back is inside the expanded job",
    await page.getByTestId("vendor-run-cancel-verify-run-active-a").isVisible(),
  );
  record(
    "unfinished job exposes secondary Report an issue",
    await page
      .getByTestId("vendor-run-report-issue-verify-run-active-a")
      .isVisible(),
  );
  await assertOutlinedVendorButton(
    page,
    "vendor-run-complete-verify-run-active-a",
    "Complete delivery",
  );
  await assertOutlinedVendorButton(
    page,
    "vendor-run-cancel-verify-run-active-a",
    "Cancel / Back",
  );
  await assertOutlinedVendorButton(
    page,
    "vendor-run-report-issue-verify-run-active-a",
    "Report an issue",
  );
  await assertReadableTextContrast(page, VENDOR_RUN_LAYOUT_CONTRAST_SPEC);
  record("D-42 expanded unfinished contrast", true);
  await page.screenshot({
    path: resolve(outDir, "expanded-complete-delivery.png"),
    fullPage: false,
  });

  await page
    .getByTestId("vendor-run-report-issue-verify-run-active-a")
    .click();
  await page.getByTestId("vendor-issue-modal").waitFor();
  record(
    "issue sheet exposes stable entry controls",
    (await page.getByTestId("vendor-issue-option-wrong_location").isVisible()) &&
      (await page.getByTestId("vendor-issue-option-damaged").isVisible()) &&
      (await page.getByTestId("vendor-issue-option-missing").isVisible()) &&
      (await page.getByTestId("vendor-issue-option-other").isVisible()) &&
      (await page.getByTestId("vendor-issue-note").isVisible()) &&
      (await page.getByTestId("vendor-issue-cancel").isVisible()) &&
      (await page.getByTestId("vendor-issue-submit").isVisible()),
  );
  await page.screenshot({
    path: resolve(outDir, "issue-entry.png"),
    fullPage: false,
  });
  await page.getByTestId("vendor-issue-cancel").click();
  await page.getByTestId("vendor-issue-modal").waitFor({ state: "detached" });
  record(
    "cancel issue entry writes nothing and keeps Job A expanded",
    materialIssueRequests.length === 0 && (await detailsA.isVisible()),
  );

  await page
    .getByTestId("vendor-run-report-issue-verify-run-active-a")
    .click();
  await page.getByTestId("vendor-issue-option-damaged").click();
  await page.getByTestId("vendor-issue-note").fill("Outer carton is crushed");
  await page.getByTestId("vendor-issue-submit").click();
  await page
    .getByTestId("vendor-run-issue-reported-verify-run-active-a")
    .waitFor();
  record(
    "Job A issue uses existing delivery-level payload",
    JSON.stringify(materialIssueRequests[0]) ===
      JSON.stringify({
        deliveryOrderId: "verify-run-active-a",
        jobId: "job-a",
        type: "damaged",
        description: "Outer carton is crushed",
      }),
    JSON.stringify(materialIssueRequests[0]),
  );
  record(
    "Job A submit stays expanded with scoped confirmation",
    (await detailsA.isVisible()) &&
      ((await page
        .getByTestId("vendor-run-issue-reported-verify-run-active-a")
        .textContent()) ?? "").includes("dispatcher notified"),
  );
  record(
    "Job B is unchanged after Job A issue submit",
    materialIssueRequests.every(
      (request) => request.deliveryOrderId !== "verify-run-delivered-b",
    ) &&
      (await page
        .getByTestId("vendor-run-row-verify-run-delivered-b")
        .getAttribute("data-delivered")) === "true" &&
      !(await page
        .getByTestId("vendor-run-issue-reported-verify-run-delivered-b")
        .isVisible()
        .catch(() => false)),
  );
  await page.screenshot({
    path: resolve(outDir, "issue-success.png"),
    fullPage: false,
  });

  await page.getByTestId("vendor-run-toggle-verify-run-active-c").click();
  record(
    "opening a second job closes the first",
    (await detailsC.isVisible()) &&
      !(await detailsA.isVisible().catch(() => false)),
  );
  record(
    "second job owns its own Complete delivery",
    await page.getByTestId("vendor-run-complete-verify-run-active-c").isVisible(),
  );

  await page.getByTestId("vendor-run-cancel-verify-run-active-c").click();
  record(
    "Cancel / Back collapses without writing",
    !(await detailsC.isVisible().catch(() => false)) &&
      lastVendorRunCompleteIds.length === 0,
  );

  await page.getByTestId("vendor-run-toggle-verify-run-staging-only-g1").click();
  const stagingOnlyComplete = page.getByTestId(
    "vendor-run-complete-verify-run-staging-only-g1",
  );
  const stagingOnlyPickSpot = page.getByTestId(
    "vendor-run-pick-spot-verify-run-staging-only-g1",
  );
  record(
    "staging-only row Complete is not disabled when hasRecordedSpot false",
    !(await stagingOnlyComplete.isDisabled()),
  );
  record(
    "staging-only expanded card shows full-width Assign location above Complete",
    (await stagingOnlyPickSpot.isVisible()) &&
      (await stagingOnlyComplete.isVisible()) &&
      ((await stagingOnlyPickSpot.textContent()) ?? "").trim() ===
        "Assign location",
  );
  const stagingPickBox = await stagingOnlyPickSpot.boundingBox();
  const stagingCompleteBox = await stagingOnlyComplete.boundingBox();
  const stagingGapPx =
    stagingPickBox != null && stagingCompleteBox != null
      ? stagingCompleteBox.y - (stagingPickBox.y + stagingPickBox.height)
      : null;
  record(
    "staging-only Assign location separated from Complete delivery (>=12px gap)",
    stagingPickBox != null &&
      stagingCompleteBox != null &&
      stagingGapPx >= 12,
    stagingGapPx != null ? `gap=${Math.round(stagingGapPx)}px` : "",
  );
  await assertReadableTextContrast(page, {
    rootSelector:
      '[data-testid="vendor-run-details-verify-run-staging-only-g1"]',
    elements: [
      {
        name: "staging-only pick-spot button",
        selector:
          '[data-testid="vendor-run-pick-spot-verify-run-staging-only-g1"]',
      },
    ],
  });
  record("D-42 staging-only pick-spot contrast", true);
  await assertOutlinedVendorButton(
    page,
    "vendor-run-pick-spot-verify-run-staging-only-g1",
    "Assign location",
  );
  await assertOutlinedVendorButton(
    page,
    "vendor-run-complete-verify-run-staging-only-g1",
    "staging-only Complete delivery",
  );
  await stagingOnlyComplete.click();
  await page.getByTestId("vendor-spot-pick-flow").waitFor({ timeout: 10_000 });
  record(
    "staging-only Complete tap opens on-list spot picker without hub",
    (await page.getByTestId("vendor-spot-pick-flow").isVisible()) &&
      !(await page.getByTestId("vendor-pick-spot").isVisible().catch(() => false)) &&
      (await page
        .getByTestId("vendor-run-details-verify-run-staging-only-g1")
        .isVisible()) &&
      lastVendorRunCompleteIds.length === 0,
  );
  await page
    .getByTestId("vendor-spot-pick-flow")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.getByTestId("vendor-spot-pick-flow").waitFor({
    state: "detached",
    timeout: 10_000,
  });
  await stagingOnlyPickSpot.click();
  await page.getByTestId("vendor-spot-pick-flow").waitFor({ timeout: 10_000 });
  record(
    "staging-only pick-spot button opens on-list picker",
    await page.getByTestId("vendor-spot-pick-flow").isVisible(),
  );
  await page
    .getByTestId("vendor-spot-pick-flow")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.getByTestId("vendor-run-row-verify-run-staging-only-g1").waitFor({
    timeout: 10_000,
  });

  await page.getByTestId("vendor-run-toggle-verify-run-no-spot").click();
  const noSpotComplete = page.getByTestId(
    "vendor-run-complete-verify-run-no-spot",
  );
  record(
    "no-spot row Complete is not disabled",
    !(await noSpotComplete.isDisabled()),
  );
  await noSpotComplete.click();
  await page.getByTestId("vendor-spot-pick-flow").waitFor({ timeout: 10_000 });
  record(
    "no-spot Complete tap opens on-list spot picker",
    !(await page
      .getByTestId("vendor-run-complete-confirm-verify-run-no-spot")
      .isVisible()
      .catch(() => false)) &&
      (await page.getByTestId("vendor-spot-pick-flow").isVisible()) &&
      !(await page.getByTestId("vendor-pick-spot").isVisible().catch(() => false)) &&
      lastVendorRunCompleteIds.length === 0,
  );
  await page
    .getByTestId("vendor-spot-pick-flow")
    .getByText("Loading spots…")
    .waitFor({ state: "hidden", timeout: 15_000 })
    .catch(() => {});
  const firstSpot = page
    .getByTestId("vendor-spot-pick-flow")
    .locator(
      'button[data-testid^="vendor-spot-pick-"]:not([data-testid="vendor-spot-pick-confirm"])',
    )
    .first();
  if (await firstSpot.isVisible().catch(() => false)) {
    await firstSpot.click();
  }
  await assertReadableTextContrast(page, {
    rootSelector: '[data-testid="vendor-spot-pick-flow"]',
    elements: [
      {
        name: "spot picker heading",
        selector: '[data-testid="vendor-spot-pick-flow"] h2',
        large: true,
      },
      {
        name: "spot picker helper",
        selector: '[data-testid="vendor-spot-pick-flow"] p',
      },
      {
        name: "spot picker confirm",
        selector: '[data-testid="vendor-spot-pick-confirm"]',
      },
    ],
  });
  record("D-42 spot picker contrast", true);
  await page
    .getByTestId("vendor-spot-pick-flow")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.getByTestId("vendor-spot-pick-flow").waitFor({
    state: "detached",
    timeout: 10_000,
  });
  await page.screenshot({
    path: "/opt/cursor/artifacts/after-vendor-no-spot-error.png",
    fullPage: false,
  });
  record(
    "no-spot picker cancel keeps vendor on delivery list",
    await page.getByTestId("vendor-run-row-verify-run-no-spot").isVisible(),
  );

  await page.getByTestId("vendor-run-toggle-verify-run-active-a").click();
  for (const viewportWidth of [360, 375, 390]) {
    await page.setViewportSize({ width: viewportWidth, height: 844 });
    if (!(await detailsA.isVisible().catch(() => false))) {
      await page.getByTestId("vendor-run-toggle-verify-run-active-a").click();
    }
    const completeBtn = page.getByTestId("vendor-run-complete-verify-run-active-a");
    const completeBox = await completeBtn.boundingBox();
    const cardBox = await page
      .getByTestId("vendor-run-row-verify-run-active-a")
      .boundingBox();
    const scrollportBox = await page
      .locator(".vendor-hub-scroll")
      .first()
      .boundingBox();
    record(
      `Complete button width >= 80 at ${viewportWidth}px`,
      completeBox != null && completeBox.width >= 80,
      completeBox ? `${Math.round(completeBox.width)}px` : "missing",
    );
    record(
      `Complete button right edge inside card at ${viewportWidth}px`,
      completeBox != null &&
        cardBox != null &&
        completeBox.x + completeBox.width <= cardBox.x + cardBox.width + 1,
    );
    record(
      `Complete button right edge inside scrollport at ${viewportWidth}px`,
      completeBox != null &&
        scrollportBox != null &&
        completeBox.x + completeBox.width <= scrollportBox.x + scrollportBox.width + 1,
    );
    await completeBtn.click();
    record(
      `confirm prompt visible at ${viewportWidth}px`,
      await page
        .getByTestId("vendor-run-complete-confirm-verify-run-active-a")
        .isVisible(),
    );
    record(
      `Complete first tap writes nothing at ${viewportWidth}px`,
      lastVendorRunCompleteIds.length === 0,
    );
    await assertReadableTextContrast(page, VENDOR_RUN_COMPLETE_CONFIRM_CONTRAST_SPEC);
    record(`D-42 complete confirm contrast at ${viewportWidth}px`, true);
    await assertOutlinedVendorButton(
      page,
      "vendor-run-complete-confirm-no-verify-run-active-a",
      `Confirm step Cancel at ${viewportWidth}px`,
    );
    await assertOutlinedVendorButton(
      page,
      "vendor-run-complete-confirm-yes-verify-run-active-a",
      `Confirm completion at ${viewportWidth}px`,
    );
    await page
      .getByTestId("vendor-run-complete-confirm-no-verify-run-active-a")
      .click();
    record(
      `confirm cancel keeps card expanded at ${viewportWidth}px`,
      (await detailsA.isVisible()) &&
        (await page
          .getByTestId("vendor-run-complete-verify-run-active-a")
          .isVisible()) &&
        lastVendorRunCompleteIds.length === 0,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("vendor-run-complete-verify-run-active-a").click();
  record(
    "confirm prompt visible before write",
    await page
      .getByTestId("vendor-run-complete-confirm-verify-run-active-a")
      .isVisible(),
  );
  await page.screenshot({
    path: "/opt/cursor/artifacts/after-vendor-run-confirm.png",
    fullPage: false,
  });
  record(
    "Complete first tap does not write",
    lastVendorRunCompleteIds.length === 0,
  );
  bulkRouteDelayMs = 1500;
  const bulkCountBeforeConfirm = bulkWriteCount;
  const confirmYes = page.getByTestId(
    "vendor-run-complete-confirm-yes-verify-run-active-a",
  );
  await confirmYes.click();
  await confirmYes.click({ force: true }).catch(() => {});
  record(
    "second Confirm tap while loading does not double-write",
    bulkWriteCount - bulkCountBeforeConfirm === 1,
    `bulkWriteCount=${bulkWriteCount}`,
  );
  bulkRouteDelayMs = 0;
  const expectedAfterComplete = [
    "verify-run-partial-d",
    "verify-run-active-c",
    "verify-run-staging-only-g1",
    "verify-run-no-spot",
    "verify-run-delivered-b",
    "verify-run-active-a",
  ];
  await page.waitForFunction(
    (expectedJson) => {
      const activeRow = document.querySelector(
        '[data-testid="vendor-run-row-verify-run-active-a"]',
      );
      if (activeRow?.getAttribute("data-delivered") !== "true") {
        return false;
      }
      const rows = [
        ...document.querySelectorAll(
          '[data-testid="vendor-run-card-list"] > [data-testid^="vendor-run-row-"]',
        ),
      ].map((row) =>
        (row.getAttribute("data-testid") ?? "").replace("vendor-run-row-", ""),
      );
      return JSON.stringify(rows) === expectedJson;
    },
    JSON.stringify(expectedAfterComplete),
    { timeout: 20_000 },
  );
  record(
    "complete sends only the expanded delivery id",
    JSON.stringify(lastVendorRunCompleteIds) ===
      JSON.stringify(["verify-run-active-a"]),
    lastVendorRunCompleteIds.join(", "),
  );
  record(
    "completed job moves into recent Delivered group on main list",
    JSON.stringify(await rowOrder()) === JSON.stringify(expectedAfterComplete),
    (await rowOrder()).join(" → "),
  );
  await page.screenshot({
    path: "/opt/cursor/artifacts/after-vendor-run-complete.png",
    fullPage: false,
  });
  record(
    "other unfinished job stays unfinished",
    (await page
      .getByTestId("vendor-run-row-verify-run-active-c")
      .getAttribute("data-delivered")) === "false",
  );
  record(
    "completed job stays on main list when CF omits it after complete",
    JSON.stringify(await rowOrder()) === JSON.stringify(expectedAfterComplete),
    (await rowOrder()).join(" → "),
  );
  record(
    "CF omit merge keeps completed row delivered",
    (await page
      .getByTestId("vendor-run-row-verify-run-active-a")
      .getAttribute("data-delivered")) === "true",
  );

  await page.getByTestId("vendor-run-toggle-verify-run-active-a").click();
  record(
    "delivered job shows drop-off complete and no Complete delivery",
    ((await page
      .getByTestId("vendor-run-complete-status-verify-run-active-a")
      .textContent()) ?? "").trim() === "Physical drop-off complete" &&
      !(await page
        .getByTestId("vendor-run-complete-verify-run-active-a")
        .isVisible()
        .catch(() => false)),
  );
  await assertReadableTextContrast(page, VENDOR_RUN_DELIVERED_ROW_CONTRAST_SPEC);
  record("D-42 delivered face contrast", true);
  await page.screenshot({
    path: resolve(outDir, "delivered-complete-status.png"),
    fullPage: false,
  });

  record(
    "fully delivered job still shows DELIVERED",
    ((await page
      .getByTestId("vendor-run-delivered-status-verify-run-delivered-b")
      .textContent()) ?? "").trim() === "DELIVERED",
  );
  record(
    "partial+backorder card shows PARTIAL not DELIVERED",
    ((await page
      .getByTestId("vendor-run-partial-status-verify-run-partial-d")
      .textContent()) ?? "").trim() === "PARTIAL" &&
      (await page
        .getByTestId("vendor-run-row-verify-run-partial-d")
        .getAttribute("data-fulfillment")) === "partial" &&
      (await page
        .getByTestId("vendor-run-row-verify-run-partial-d")
        .getAttribute("data-delivered")) === "true",
  );

  await page.getByTestId("vendor-run-toggle-verify-run-partial-d").click();
  record(
    "partial expanded keeps drop-off complete + Undo",
    ((await page
      .getByTestId("vendor-run-complete-status-verify-run-partial-d")
      .textContent()) ?? "").trim() === "Physical drop-off complete" &&
      ((await page.getByTestId("vendor-run-undo-verify-run-partial-d").textContent()) ?? "").includes("Undo drop-off") &&
      !(await page
        .getByTestId("vendor-run-complete-verify-run-partial-d")
        .isVisible()
        .catch(() => false)),
  );
  record(
    "partial expanded shows order-level Partial",
    ((await page
      .getByTestId("vendor-run-order-status-verify-run-partial-d")
      .textContent()) ?? "").includes("Partial"),
  );
  const backorderBadges = page
    .getByTestId("vendor-run-item-item-d-bo")
    .getByTestId("vendor-item-line-status");
  record(
    "backordered line shows BACKORDERED",
    ((await backorderBadges.textContent()) ?? "").trim() === "BACKORDERED",
  );
  record(
    "not-delivered line remains visible",
    ((await page
      .getByTestId("vendor-run-item-item-d-missing")
      .getByTestId("vendor-item-line-status")
      .textContent()) ?? "").trim() === "NOT DELIVERED",
  );
  const partialStateIsUnchanged = async () =>
    ((await page
      .getByTestId("vendor-run-complete-status-verify-run-partial-d")
      .textContent()) ?? "").trim() === "Physical drop-off complete" &&
    ((await page
      .getByTestId("vendor-run-order-status-verify-run-partial-d")
      .textContent()) ?? "").includes("Partial") &&
    ((await backorderBadges.textContent()) ?? "").trim() === "BACKORDERED" &&
    (await page
      .getByTestId("vendor-run-undo-verify-run-partial-d")
      .isVisible()) &&
    (await page
      .getByTestId("vendor-run-row-verify-run-partial-d")
      .getAttribute("data-delivered")) === "true";
  record(
    "partial delivered card exposes Report an issue",
    await page
      .getByTestId("vendor-run-report-issue-verify-run-partial-d")
      .isVisible(),
  );
  await page
    .getByTestId("vendor-run-report-issue-verify-run-partial-d")
    .click();
  await page.getByTestId("vendor-issue-modal").waitFor();
  record(
    "partial/backordered truth remains under open issue sheet",
    await partialStateIsUnchanged(),
  );
  await page.getByTestId("vendor-issue-submit").click();
  await page
    .getByTestId("vendor-run-issue-reported-verify-run-partial-d")
    .waitFor();
  record(
    "partial issue submit targets only its delivery",
    JSON.stringify(materialIssueRequests[1]) ===
      JSON.stringify({
        deliveryOrderId: "verify-run-partial-d",
        jobId: "job-d",
        type: "other",
        description: "Wrong location",
      }),
    JSON.stringify(materialIssueRequests[1]),
  );
  record(
    "partial/backordered truth remains after issue submit",
    await partialStateIsUnchanged(),
  );
  await assertReadableTextContrast(page, VENDOR_RUN_PARTIAL_ROW_CONTRAST_SPEC);
  record("D-42 partial face contrast", true);
  await page.screenshot({
    path: resolve(outDir, "partial-backorder-status.png"),
    fullPage: false,
  });

  await page
    .getByTestId("vendor-run-toggle-verify-run-delivered-b")
    .click();
  const deliveredBIssueCount = materialIssueRequests.length;
  record(
    "delivered job can open per-job issue sheet",
    await page
      .getByTestId("vendor-run-report-issue-verify-run-delivered-b")
      .isVisible(),
  );
  await page
    .getByTestId("vendor-run-report-issue-verify-run-delivered-b")
    .click();
  await page.getByTestId("vendor-issue-modal").waitFor();
  await page.getByTestId("vendor-issue-cancel").click();
  await page.getByTestId("vendor-issue-modal").waitFor({ state: "detached" });
  record(
    "delivered issue cancel does not undo drop-off",
    materialIssueRequests.length === deliveredBIssueCount &&
      (await page
        .getByTestId("vendor-run-row-verify-run-delivered-b")
        .getAttribute("data-delivered")) === "true" &&
      (await page
        .getByTestId("vendor-run-undo-verify-run-delivered-b")
        .isVisible()),
  );

  const uniqueDetailIdsFinal = [...new Set(vendorReceiveDetailsIds)];
  const noSpotListPickerFetches = vendorReceiveDetailsIds.filter(
    (id) => id === "verify-run-no-spot",
  ).length;
  const stagingOnlyListPickerFetches = vendorReceiveDetailsIds.filter(
    (id) => id === "verify-run-staging-only-g1",
  ).length;
  record(
    "complete/refresh does not add extra details fetches when list already has qty",
    vendorReceiveDetailsIds.length === 7 &&
      uniqueDetailIdsFinal.length === 4 &&
      uniqueDetailIdsFinal.sort().join(",") === expectedDetailIds.join(",") &&
      noSpotListPickerFetches === 2 &&
      stagingOnlyListPickerFetches === 3,
    vendorReceiveDetailsIds.join(","),
  );

  vendorRunDeliveriesFulfilled = false;
  pinResolveFulfilled = false;
  await page.getByTestId("vendor-run-back").click();
  await page.getByRole("heading", { name: "Enter PIN" }).waitFor({
    timeout: 30_000,
  });
  record("warm login returns to PIN after Back", true);
  await enterPin(page, "9876");
  if (await verifyBtn.isVisible().catch(() => false)) {
    await verifyBtn.click();
  }

  const warmRowDeadline = Date.now() + 5000;
  let warmRowBeforePinResolve = false;
  const warmFirstRow = page.getByTestId("vendor-run-row-verify-run-active-a");
  while (Date.now() < warmRowDeadline && !pinResolveFulfilled) {
    if (await warmFirstRow.isVisible().catch(() => false)) {
      warmRowBeforePinResolve = true;
      break;
    }
    await page.waitForTimeout(25);
  }
  record(
    "cached first row visible before PIN CF returns (warm submit paint)",
    warmRowBeforePinResolve,
  );

  const warmHeadingDeadline = Date.now() + 5000;
  let warmHeadingBeforeList = false;
  while (Date.now() < warmHeadingDeadline && !vendorRunDeliveriesFulfilled) {
    if (pinResolveFulfilled) {
      const warmHeading =
        (await page.getByTestId("vendor-deliveries-heading").textContent()) ??
        "";
      if (warmHeading.includes("JOHNSTONE SUPPLY DELIVERIES")) {
        warmHeadingBeforeList = true;
        break;
      }
    }
    await page.waitForTimeout(25);
  }
  record(
    "vendor heading from PIN before list CF returns (warm cache)",
    warmHeadingBeforeList,
  );

  const warmRowBeforeListDeadline = Date.now() + 5000;
  let warmRowBeforeList = false;
  while (Date.now() < warmRowBeforeListDeadline && !vendorRunDeliveriesFulfilled) {
    if (await warmFirstRow.isVisible().catch(() => false)) {
      warmRowBeforeList = true;
      break;
    }
    await page.waitForTimeout(25);
  }
  record(
    "cached first row visible before list CF returns (warm login)",
    warmRowBeforeList,
  );
  await warmFirstRow.waitFor({ timeout: 20_000 });
  await page.screenshot({
    path: resolve(process.cwd(), "screenshots", "vendor-run-job-actions", "instant-cards-from-cache.png"),
    fullPage: false,
  });

  pinResolveFulfilled = false;
  await page.unroute("**/resolveLocationScanPin");
  await page.route("**/resolveLocationScanPin", async (route) => {
    const requestBody = parseCallablePostData(route);
    if (!requestBody.data?.pin) {
      await fulfillCallableWarmupInvalidArgument(route);
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1200));
    pinResolveFulfilled = true;
    if (requestBody.data.pin === "0000") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          result: { success: false, message: "Invalid code." },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          success: true,
          accessType: "vendor",
          vendorId: "vendor-verify-run",
          vendorName: "Johnstone Supply",
          sessionToken: "verify-run-session-wrong-pin-test",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          scannedStagingLocationCode: "G2",
          sessionScope: "vendor",
          deliveryId: "verify-run-active-a",
        },
      }),
    });
  });
  await page.getByTestId("vendor-run-back").click();
  await page.getByRole("heading", { name: "Enter PIN" }).waitFor({
    timeout: 30_000,
  });
  await enterPin(page, "0000");
  if (await verifyBtn.isVisible().catch(() => false)) {
    await verifyBtn.click();
  }
  await page.waitForTimeout(1500);
  record(
    "wrong PIN clears optimistic cached rows back to keypad",
    (await page.locator('[data-testid^="vendor-run-row-"]').count()) === 0 &&
      (await page.getByRole("heading", { name: "Enter PIN" }).isVisible()),
  );

  await browser.close();

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    process.exit(1);
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
