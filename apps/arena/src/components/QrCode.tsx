import { buildQrSvgData, type QrEccLevel } from "@/lib/icpc-qr";

/**
 * Crisp vector QR code rendered on an explicit white quiet-zone plate so phone
 * cameras scan it reliably in both Light and Dark themes (and in printed PDFs).
 */
export function QrCode({
  value,
  size = 144,
  ecc = "M",
  border = 3,
  label,
  className = "",
}: {
  value: string;
  size?: number;
  ecc?: QrEccLevel;
  border?: number;
  label: string;
  className?: string;
}) {
  const qr = buildQrSvgData(value, { ecc, border });

  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center bg-white ${className}`}
      style={{ width: size, maxWidth: "100%", aspectRatio: "1 / 1" }}
    >
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        width="100%"
        height="100%"
        shapeRendering="crispEdges"
        className="block"
      >
        <title>{label}</title>
        <rect width={qr.size} height={qr.size} fill="#ffffff" />
        <path d={qr.path} fill="#000000" />
      </svg>
    </div>
  );
}
