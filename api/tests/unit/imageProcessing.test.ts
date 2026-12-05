import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { processImageBuffer } from '../../src/modules/file/image-processor';

const sharp: typeof import('sharp').default = require('sharp');

test('processable uploads are converted to WebP instead of silently retaining the original', async () => {
  const source = await sharp({
    create: { width: 240, height: 160, channels: 3, background: '#dddddd' }
  }).png().toBuffer();

  const processed = await processImageBuffer(source, '.png');

  assert.ok(processed);
  assert.equal(processed.extension, '.webp');
  assert.equal(processed.mimeType, 'image/webp');
  assert.equal((await sharp(processed.buffer).metadata()).format, 'webp');
});

for (const extension of ['.jpg', '.jpeg', '.png', '.webp']) {
  test(`invalid ${extension} upload never falls back to storing original bytes`, async () => {
    await assert.rejects(processImageBuffer(Buffer.from('not an image'), extension), { code: 'VALIDATION_ERROR' });
  });
}

test('an image payload cannot pretend to be a different declared image type', async () => {
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#dddddd' } }).png().toBuffer();
  await assert.rejects(processImageBuffer(png, '.jpg'), { code: 'VALIDATION_ERROR' });
});
