import { buildEslTagQrUrl } from "./receiveQrUrls";
import { EslQrCode } from "./EslQrCode";

const DEMO_DELIVERY_ID = "delivery-demo-vendor-1";

/** On-screen demo QR — same origin as this page (never production gh-pages in isolated test). */
const receiveQrUrl = buildEslTagQrUrl({
  deliveryId: DEMO_DELIVERY_ID,
});

/** Large scannable QR for iPhone vendor-flow testing (ORD-005 demo). */
export function VendorDemoScanPage() {
  return (
    <div className="min-h-screen bg-bg-primary flex items-center justify-center p-4">
      <main className="w-full max-w-md rounded-2xl border border-border bg-bg-card p-6 text-center shadow-lg">
        <h1 className="text-xl font-bold text-text-primary mb-1">
          Vendor receive demo
        </h1>
        <p className="text-sm text-text-secondary mb-6">
          Scan with iPhone Camera — same payload as a zone e-tag
        </p>
        <div className="inline-block rounded-xl border-2 border-border bg-white p-4 mb-6">
          <EslQrCode value={receiveQrUrl} variant="print" />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm text-left mb-6">
          <dt className="font-semibold text-text-secondary">Order</dt>
          <dd>ORD-005 (Johnstone Supply)</dd>
          <dt className="font-semibold text-text-secondary">PIN</dt>
          <dd>
            Use the job PIN configured for this delivery. The old demo seed PIN
            is retired.
          </dd>
          <dt className="font-semibold text-text-secondary">After scan</dt>
          <dd>Enter PIN → confirm job &amp; PO → tap Mark Delivered</dd>
        </dl>
        <ol className="text-left text-sm text-text-secondary space-y-2 list-decimal list-inside">
          <li>Open iPhone Camera and point at this QR.</li>
          <li>Tap the banner → Safari opens the receive page.</li>
          <li>
            Enter the configured job PIN on the keypad. Do not use a retired
            seed code.
          </li>
          <li>
            Confirm the correct job and PO, then tap{" "}
            <strong className="text-text-primary">Mark Delivered</strong>. Use Need More
            Space? or Issue only if something is wrong.
          </li>
        </ol>
        <p className="mt-6 text-xs text-text-secondary break-all">{receiveQrUrl}</p>
      </main>
    </div>
  );
}
