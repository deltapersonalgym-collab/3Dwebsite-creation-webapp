import sharp, { type Sharp } from 'sharp';

/** Something with detail in it, so that the files are about as large as those of photos */
export function noise(width: number, height: number): Sharp {
  const raw = Buffer.alloc(width * height * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919 + (i >> 5) * 31) & 0xff;
  return sharp(raw, { raw: { width, height, channels: 3 } });
}

/** Is in everything that `withNotes` writes, except where that is compressed */
export const SECRET = 'SECRET';

/** What cameras, phones and programs write into a picture: the place, the device, a name, and which side is up */
export const withNotes = (picture: Sharp, orientation = 1): Sharp =>
  picture
    .withMetadata({ orientation })
    .withExifMerge({
      IFD0: { Make: `${SECRET}-CAMERA`, Artist: `${SECRET}-NAME` },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '35/1 40/1 0/1', GPSLongitudeRef: 'E' },
    })
    .withXmp(
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
        `<rdf:Description rdf:about="" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="${SECRET}-CITY"/>` +
        '</rdf:RDF></x:xmpmeta>',
    );

/** Whether anything of this kind is in a file. An AVIF may keep a list without entries */
export async function hasNotes(file: Buffer): Promise<boolean> {
  const { exif, xmp, iptc, format } = await sharp(file).metadata();
  return file.includes(SECRET) || (format !== 'heif' && !!(exif || xmp || iptc));
}

const frame = (color: string) =>
  sharp({ create: { width: 60, height: 40, channels: 3, background: color } })
    .png()
    .toBuffer();
/** Two pictures that follow each other */
export const animation = async (format: 'gif' | 'webp'): Promise<Sharp> =>
  sharp([await frame('#c33'), await frame('#3c3')], { join: { animated: true } })[format]();
