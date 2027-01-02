import encodeQR from 'qr';

export interface QrCode {
  /** Side length in modules, including the quiet zone */
  size: number;
  /** SVG path data that covers the dark modules */
  path: string;
}

/** A QR code as path data, so that a page can draw it inline: no request, no image file, no markup to trust */
export function qrCode(text: string): QrCode {
  const rows = encodeQR(text, 'raw', { ecc: 'medium', border: 4 });
  let path = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      path += `M${start} ${y}h${x - start + 1}v1H${start}z`;
    }
  });
  return { size: rows.length, path };
}
