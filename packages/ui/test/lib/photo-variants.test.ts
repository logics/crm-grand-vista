import { describe, expect, it } from 'vitest';
import {
  PHOTO_JXL_UNSUPPORTED_MESSAGE,
  PHOTO_NOT_PROCESSED_MESSAGE,
  PhotoProcessingError,
  createPhotoVariantGenerator,
  type PhotoEncoder,
} from '../../src/lib/photo-variants.js';
import type { PhotoSize } from '../../src/lib/photo-reduction.js';

interface Surface extends PhotoSize {
  id: number;
}

interface FakeOptions {
  /** O tipo que o codificador falso devolve quando se pede WebP. */
  webpAnswer?: string | null;
  jpegAnswer?: string | null;
  size?: PhotoSize;
  decodeFails?: (file: File) => boolean;
  encodeThrows?: boolean;
}

/** Codificador falso: registra a ordem das chamadas e o que ficou aberto. */
function fakeEncoder(options: FakeOptions = {}) {
  const log: string[] = [];
  const decodedFiles: File[] = [];
  const encodeCalls: { type: string; quality: number; size: PhotoSize }[] = [];
  const open = new Set<number>();
  let nextId = 0;
  let decoding = 0;
  let maxDecoding = 0;
  const gates: (() => void)[] = [];
  let hold = false;

  const encoder: PhotoEncoder<Surface> = {
    async decode(file) {
      decodedFiles.push(file);
      log.push(`decode:${file.name}`);
      decoding++;
      maxDecoding = Math.max(maxDecoding, decoding);
      if (hold) await new Promise<void>((resolve) => gates.push(resolve));
      else await Promise.resolve();
      decoding--;
      if (options.decodeFails?.(file)) throw new Error('decode quebrou');
      const id = nextId++;
      open.add(id);
      log.push(`decoded:${file.name}:${id}`);
      return { id, ...(options.size ?? { width: 8064, height: 6048 }) };
    },
    resize(source, size) {
      const id = nextId++;
      open.add(id);
      log.push(`resize:${source.id}->${id}:${size.width}x${size.height}`);
      return { id, ...size };
    },
    async encode(source, type, quality) {
      encodeCalls.push({ type, quality, size: { width: source.width, height: source.height } });
      if (options.encodeThrows) throw new Error('sem memória');
      const answer =
        type === 'image/webp'
          ? options.webpAnswer === undefined
            ? 'image/webp'
            : options.webpAnswer
          : options.jpegAnswer === undefined
            ? 'image/jpeg'
            : options.jpegAnswer;
      return answer === null ? null : new Blob(['x'], { type: answer });
    },
    release(source) {
      open.delete(source.id);
      log.push(`release:${source.id}`);
    },
  };
  return {
    encoder,
    log,
    open,
    decodedFiles,
    encodeCalls,
    maxDecoding: () => maxDecoding,
    hold: () => (hold = true),
    openGate: () => gates.shift()?.(),
  };
}

const photo = (name: string) => new File(['bytes'], name);

describe('createPhotoVariantGenerator', () => {
  it('gera display de 2048 e thumb de 640 sem tocar no original', async () => {
    const fake = fakeEncoder();
    const original = photo('a.jpg');
    const result = await createPhotoVariantGenerator(fake.encoder).generate(original);
    expect(result.display).toMatchObject({ width: 2048, height: 1536, type: 'image/webp' });
    expect(result.thumb).toMatchObject({ width: 640, height: 480, type: 'image/webp' });
    expect(original.size).toBe(5);
    expect(fake.open.size).toBe(0);
  });

  it('retrato gera variante em pé', async () => {
    const fake = fakeEncoder({ size: { width: 6048, height: 8064 } });
    const result = await createPhotoVariantGenerator(fake.encoder).generate(photo('a.jpg'));
    expect(result.display).toMatchObject({ width: 1536, height: 2048 });
    expect(result.thumb).toMatchObject({ width: 480, height: 640 });
  });

  it('nenhum canvas do tamanho cheio: o primeiro resize é 4032 × 3024', async () => {
    const fake = fakeEncoder();
    await createPhotoVariantGenerator(fake.encoder).generate(photo('a.jpg'));
    const resizes = fake.log.filter((line) => line.startsWith('resize:'));
    expect(resizes[0]).toMatch(/:4032x3024$/);
    expect(resizes.some((line) => line.endsWith(':8064x6048'))).toBe(false);
  });

  it('foto menor que o destino ainda passa por canvas e codificação, sem ampliar', async () => {
    const fake = fakeEncoder({ size: { width: 1200, height: 800 } });
    const result = await createPhotoVariantGenerator(fake.encoder).generate(photo('pequena.png'));
    expect(result.display).toMatchObject({ width: 1200, height: 800, type: 'image/webp' });
    expect(result.thumb).toMatchObject({ width: 640, height: 427 });
    expect(fake.encodeCalls.length).toBeGreaterThanOrEqual(2);
    expect(fake.encodeCalls[0]!.size).toEqual({ width: 1200, height: 800 });
  });

  describe('codificação', () => {
    it('pede WebP com 0,82 e fica com WebP quando o navegador devolve WebP', async () => {
      const fake = fakeEncoder({ webpAnswer: 'image/webp' });
      const result = await createPhotoVariantGenerator(fake.encoder).generate(photo('a.jpg'));
      expect(result.display.type).toBe('image/webp');
      expect(result.display.blob.type).toBe('image/webp');
      expect(result.thumb.type).toBe('image/webp');
      expect(fake.encodeCalls.map((c) => [c.type, c.quality])).toEqual([
        ['image/webp', 0.82],
        ['image/webp', 0.82],
      ]);
    });

    it('com PNG devolvido ao pedido de WebP, codifica em JPEG com 0,85', async () => {
      const fake = fakeEncoder({ webpAnswer: 'image/png' });
      const result = await createPhotoVariantGenerator(fake.encoder).generate(photo('a.jpg'));
      expect(result.display.type).toBe('image/jpeg');
      expect(result.display.blob.type).toBe('image/jpeg');
      expect(result.thumb.type).toBe('image/jpeg');
      expect(fake.encodeCalls.map((c) => [c.type, c.quality])).toEqual([
        ['image/webp', 0.82],
        ['image/jpeg', 0.85],
        ['image/webp', 0.82],
        ['image/jpeg', 0.85],
      ]);
    });

    it('recusa quando o canvas não codifica (blob nulo) ou o JPEG também vem errado', async () => {
      const generate = (options: FakeOptions) =>
        createPhotoVariantGenerator(fakeEncoder(options).encoder).generate(photo('a.jpg'));
      await expect(generate({ webpAnswer: null })).rejects.toThrow(PHOTO_NOT_PROCESSED_MESSAGE);
      await expect(generate({ webpAnswer: 'image/png', jpegAnswer: 'image/png' })).rejects.toThrow(PHOTO_NOT_PROCESSED_MESSAGE);
      await expect(generate({ webpAnswer: 'image/png', jpegAnswer: null })).rejects.toThrow(PHOTO_NOT_PROCESSED_MESSAGE);
    });
  });

  describe('uma foto por vez', () => {
    it('três pedidos simultâneos nunca decodificam duas ao mesmo tempo, na ordem, e libera cada foto antes da próxima', async () => {
      const fake = fakeEncoder();
      fake.hold();
      const generator = createPhotoVariantGenerator(fake.encoder);
      const files = [photo('1.jpg'), photo('2.jpg'), photo('3.jpg')];
      const results = files.map((file) => generator.generate(file));
      for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        fake.openGate();
      }
      await Promise.all(results);
      expect(fake.maxDecoding()).toBe(1);
      expect(fake.decodedFiles).toEqual(files);
      fake.decodedFiles.forEach((file, index) => expect(file).toBe(files[index]));
      const decode2 = fake.log.indexOf('decode:2.jpg');
      const decoded1 = fake.log.find((line) => line.startsWith('decoded:1.jpg'))!;
      const original1 = decoded1.split(':')[2];
      expect(fake.log.indexOf(`release:${original1}`)).toBeGreaterThan(-1);
      expect(fake.log.indexOf(`release:${original1}`)).toBeLessThan(decode2);
      expect(fake.open.size).toBe(0);
    });

    it('libera os canvas também quando a codificação lança', async () => {
      const fake = fakeEncoder({ encodeThrows: true });
      await expect(createPhotoVariantGenerator(fake.encoder).generate(photo('a.jpg'))).rejects.toThrow(
        PHOTO_NOT_PROCESSED_MESSAGE,
      );
      expect(fake.open.size).toBe(0);
    });

    it('a fila continua depois de uma recusa', async () => {
      const fake = fakeEncoder({ decodeFails: (file) => file.name === 'ruim.jpg' });
      const generator = createPhotoVariantGenerator(fake.encoder);
      const results = await Promise.allSettled([generator.generate(photo('ruim.jpg')), generator.generate(photo('boa.jpg'))]);
      expect(results[0]!.status).toBe('rejected');
      expect(results[1]!.status).toBe('fulfilled');
    });
  });

  describe('recusas', () => {
    const rejection = async (file: File, options: FakeOptions = {}) => {
      const fake = fakeEncoder(options);
      const error = await createPhotoVariantGenerator(fake.encoder)
        .generate(file)
        .catch((e: unknown) => e);
      return { error, fake };
    };

    it('arquivo corrompido vira "Não foi possível processar esta foto."', async () => {
      const { error } = await rejection(photo('a.jpg'), { decodeFails: () => true });
      expect(error).toBeInstanceOf(PhotoProcessingError);
      expect((error as PhotoProcessingError).message).toBe('Não foi possível processar esta foto.');
      expect((error as PhotoProcessingError).reason).toBe('decode');
    });

    it('JXL que o navegador não decodifica recebe a mensagem própria', async () => {
      const { error } = await rejection(photo('a.JXL'), { decodeFails: () => true });
      expect((error as PhotoProcessingError).message).toBe(
        'Este navegador não abre fotos JXL. Envie pelo Chrome ou Safari, ou exporte como JPEG.',
      );
      expect((error as PhotoProcessingError).message).toBe(PHOTO_JXL_UNSUPPORTED_MESSAGE);
      expect((error as PhotoProcessingError).reason).toBe('jxl');
    });

    it('JXL decodificável segue o caminho normal', async () => {
      const result = await createPhotoVariantGenerator(fakeEncoder().encoder).generate(photo('a.jxl'));
      expect(result.display.type).toBe('image/webp');
    });

    it('HEIC recebe a mensagem própria e nem chega a decodificar', async () => {
      const { error, fake } = await rejection(photo('IMG_1.HEIC'));
      expect((error as PhotoProcessingError).message).toBe('Fotos HEIC não são aceitas; exporte como JPEG.');
      expect(fake.decodedFiles).toHaveLength(0);
    });

    it('extensão fora da tabela é recusada, mesmo que file.type diga imagem', async () => {
      const file = new File(['x'], 'foto.bmp', { type: 'image/jpeg' });
      const { error, fake } = await rejection(file);
      expect((error as PhotoProcessingError).message).toBe(PHOTO_NOT_PROCESSED_MESSAGE);
      expect(fake.decodedFiles).toHaveLength(0);
    });

    it('nunca resolve com só o original: ou vêm display e thumb, ou há recusa', async () => {
      const ok = await createPhotoVariantGenerator(fakeEncoder().encoder).generate(photo('a.jpg'));
      expect(Object.keys(ok).sort()).toEqual(['display', 'thumb']);
      const { error } = await rejection(photo('a.jpg'), { encodeThrows: true });
      expect(error).toBeInstanceOf(PhotoProcessingError);
    });
  });
});
