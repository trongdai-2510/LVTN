import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
const sharp: typeof import('sharp').default = require('sharp');

// The bundled horizontal Song Thanh logo also works without a public media server.
const logoRef = 'cid:song-thanh-logo';
let cached: Promise<Buffer> | undefined;
function logo() {
  return (cached ??= sharp(resolve(process.cwd(), 'assets', 'watermark-logo.png'))
    .resize({ width: 384 })
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer());
}
export async function previewHtml(html: string) {
  const image = await logo();
  return html.replace(logoRef, 'data:image/png;base64,' + image.toString('base64'));
}
export async function mailBody(letter: { subject: string; text: string; html: string }) {
  const cid = randomUUID() + '@songthanh';
  return {
    ...letter,
    html: letter.html.replace(logoRef, 'cid:' + cid),
    attachments: [
      {
        filename: 'song-thanh.png',
        content: await logo(),
        contentType: 'image/png',
        cid,
        contentDisposition: 'inline' as const,
      },
    ],
  };
}
