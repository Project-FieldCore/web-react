'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrCodeImage({ value, label }: { value: string; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    // Q: melhor tolerância a compressão/brilho de tela → câmera.
    void QRCode.toDataURL(value, { width: 220, margin: 2, errorCorrectionLevel: 'Q' }).then(setSrc);
  }, [value]);
  return src ? <img src={src} width={220} height={220} alt={`QR Code do equipamento ${label}`} /> : null;
}
