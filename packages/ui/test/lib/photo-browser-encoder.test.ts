// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createBrowserPhotoEncoder, type BrowserPhotoDeps } from '../../src/lib/photo-browser-encoder.js';

const file = new File(['x'], 'a.jpg');
const image = document.createElement('canvas');

function deps(overrides: Partial<BrowserPhotoDeps> = {}): BrowserPhotoDeps {
  return {
    createBitmap: vi.fn(async () => ({ image, width: 300, height: 200, close: vi.fn() })),
    loadImage: vi.fn(async () => ({ image, width: 100, height: 50 })),
    createCanvas: vi.fn(() => document.createElement('canvas')),
    ...overrides,
  };
}

describe('createBrowserPhotoEncoder', () => {
  it("decodifica com createImageBitmap e 'from-image', sem opções de redimensionar", async () => {
    const d = deps();
    const surface = await createBrowserPhotoEncoder(d).decode(file);
    expect(d.createBitmap).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' });
    expect(d.loadImage).not.toHaveBeenCalled();
    expect(surface).toMatchObject({ width: 300, height: 200 });
  });

  it('cai para o <img> com decode() quando createImageBitmap falha', async () => {
    const d = deps({ createBitmap: vi.fn(async () => Promise.reject(new Error('Safari'))) });
    const surface = await createBrowserPhotoEncoder(d).decode(file);
    expect(d.loadImage).toHaveBeenCalledWith(file);
    expect(surface).toMatchObject({ image, width: 100, height: 50 });
  });

  it('falha quando os dois caminhos falham', async () => {
    const d = deps({
      createBitmap: vi.fn(async () => Promise.reject(new Error('a'))),
      loadImage: vi.fn(async () => Promise.reject(new Error('b'))),
    });
    await expect(createBrowserPhotoEncoder(d).decode(file)).rejects.toThrow('b');
  });

  it('recusa imagem decodificada sem dimensão', async () => {
    const d = deps({ createBitmap: vi.fn(async () => ({ image, width: 0, height: 0, close: vi.fn() })) });
    await expect(createBrowserPhotoEncoder(d).decode(file)).rejects.toThrow();
  });

  it('release fecha o bitmap e zera o canvas', async () => {
    const close = vi.fn();
    const d = deps({ createBitmap: vi.fn(async () => ({ image, width: 3, height: 2, close })) });
    const encoder = createBrowserPhotoEncoder(d);
    encoder.release(await encoder.decode(file));
    expect(close).toHaveBeenCalledOnce();
  });

  it('release zera o canvas de redução', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    createBrowserPhotoEncoder(deps()).release({ image: canvas, canvas, width: 640, height: 480 });
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('encode devolve nulo para superfície sem canvas', async () => {
    await expect(createBrowserPhotoEncoder(deps()).encode({ image, width: 1, height: 1 }, 'image/webp', 0.8)).resolves.toBeNull();
  });

  it('encode pede o tipo e a qualidade ao toBlob', async () => {
    const canvas = document.createElement('canvas');
    const blob = new Blob(['x'], { type: 'image/webp' });
    const toBlob = vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => callback(blob));
    const result = await createBrowserPhotoEncoder(deps()).encode(
      { image: canvas, canvas, width: 1, height: 1 },
      'image/webp',
      0.82,
    );
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.82);
    expect(result).toBe(blob);
  });
});
