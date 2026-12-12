import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** A QR code drawn in the browser (nothing is sent anywhere). */
export function QrCode({ value, size = 220 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, { width: size * 2, margin: 1, color: { dark: "#0F172A", light: "#FFFFFF" } }).then((u) => live && setSrc(u)).catch(() => setSrc(null));
    return () => { live = false; };
  }, [value, size]);
  return src ? <img src={src} width={size} height={size} alt="QR code to join the trip" className="rounded-xl" /> : <div style={{ width: size, height: size }} className="rounded-xl bg-slate-100" />;
}
