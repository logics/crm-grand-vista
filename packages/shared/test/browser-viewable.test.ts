import { describe, expect, it } from 'vitest';
import { isBrowserViewable } from '../src/browser-viewable.js';

describe('isBrowserViewable', () => {
  it.each([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/pdf',
    'Image/JPEG; q=1',
    ' application/PDF ',
  ])('%s abre no navegador', (type) => expect(isBrowserViewable(type)).toBe(true));

  it.each([
    'image/heic',
    'image/jxl',
    'image/svg+xml',
    'image/tiff',
    'application/zip',
    'text/plain',
    'application/msword',
    'application/vnd.google-earth.kml+xml',
    '',
  ])('"%s" só baixa', (type) => expect(isBrowserViewable(type)).toBe(false));
});
