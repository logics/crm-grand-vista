// @vitest-environment jsdom
import '../support/dom.js';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Field, type MediaItem, MediaUploader, createMediaUploadQueue, dangerText } from '../../src/index.js';
import { classesWithoutCss } from '../support/classes.js';
import { compileStyles } from '../support/tailwind.js';
import { fakeUpload } from '../support/upload.js';

const photo = (name = 'sede.jpg', size = 1024) => new File([new Uint8Array(size)], name, { type: 'image/jpeg' });
const video = (name = 'voo.mp4') => new File([new Uint8Array(10)], name, { type: 'video/mp4' });

let created: string[];
let revoked: string[];

beforeEach(() => {
  created = [];
  revoked = [];
  // o jsdom não implementa URLs de objeto
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:previa-${created.length + 1}`;
    created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    revoked.push(url);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const chooseFiles = (...files: File[]) =>
  userEvent.upload(screen.getByLabelText('Selecionar arquivos', { selector: 'input' }), files);

describe('MediaUploader', () => {
  it('o foco acompanha o botão de envio quando ele sai da área vazia para o cabeçalho', () => {
    render(<MediaUploader upload={fakeUpload().upload} />);
    screen.getByRole('button', { name: 'Enviar fotos' }).focus();
    // o seletor do sistema não tira o foco do botão: os arquivos chegam pelo `change`
    const input = screen.getByLabelText('Selecionar arquivos', { selector: 'input' });
    Object.defineProperty(input, 'files', { value: [photo('sede.jpg')], configurable: true });
    fireEvent.change(input);

    expect(screen.getByRole('list', { name: 'Envios em andamento' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar fotos' })).toHaveFocus();
  });

  it('envia o arquivo escolhido e mostra o progresso', async () => {
    const { upload, calls } = fakeUpload();
    render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('sede.jpg'));

    expect(upload).toHaveBeenCalledOnce();
    expect(calls[0]!.file.name).toBe('sede.jpg');
    const bar = screen.getByRole('progressbar', { name: 'Enviando sede.jpg' });
    expect(bar).toHaveAttribute('aria-valuenow', '0');

    act(() => calls[0]!.options.onProgress(45));
    expect(bar).toHaveAttribute('aria-valuenow', '45');
  });

  it('aceita outro limite de envios simultâneos', async () => {
    const { calls, upload } = fakeUpload();
    render(<MediaUploader upload={upload} concurrency={1} />);
    await chooseFiles(photo('a.jpg'), photo('b.jpg'));
    expect(calls).toHaveLength(1);
  });

  it('entrega o resultado com as dimensões da foto e tira o arquivo da fila', async () => {
    const { upload, calls } = fakeUpload();
    const onUploaded = vi.fn();
    render(<MediaUploader upload={upload} onUploaded={onUploaded} />);
    await chooseFiles(photo('sede.jpg'));

    loadPreview('sede.jpg', { naturalWidth: 1600, naturalHeight: 1200 });
    await act(async () => calls[0]!.resolve('fazendas/sede.jpg'));

    expect(onUploaded).toHaveBeenCalledWith('fazendas/sede.jpg', {
      file: calls[0]!.file,
      kind: 'photo',
      width: 1600,
      height: 1200,
    });
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('subido e sendo gravado (`onUploaded` em curso), o arquivo não oferece cancelar: não desfaria nada', async () => {
    const { upload, calls } = fakeUpload();
    let finish!: () => void;
    const onUploaded = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<MediaUploader upload={upload} onUploaded={onUploaded} />);
    await chooseFiles(photo('sede.jpg'));
    expect(screen.getByRole('button', { name: 'Cancelar envio de sede.jpg' })).toBeEnabled();

    loadPreview('sede.jpg', { naturalWidth: 1600, naturalHeight: 1200 });
    await act(async () => calls[0]!.resolve('fazendas/sede.jpg'));
    expect(onUploaded).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancelar envio de sede.jpg' })).toBeDisabled();

    await act(async () => finish());
    expect(screen.queryByRole('list', { name: 'Envios em andamento' })).not.toBeInTheDocument();
  });

  it('entrega a duração do vídeo, em segundos inteiros', async () => {
    const { upload, calls } = fakeUpload();
    const onUploaded = vi.fn();
    render(<MediaUploader upload={upload} onUploaded={onUploaded} />);
    await chooseFiles(video('voo.mp4'));

    loadPreview('voo.mp4', { videoWidth: 1920, videoHeight: 1080, duration: 42.6 });
    await act(async () => calls[0]!.resolve('fazendas/voo.mp4'));

    expect(onUploaded).toHaveBeenCalledWith('fazendas/voo.mp4', {
      file: calls[0]!.file,
      kind: 'video',
      width: 1920,
      height: 1080,
      durationSeconds: 43,
    });
  });

  it('espera a leitura da prévia para entregar o resultado, e entrega sem dimensões se ela falhar', async () => {
    const { upload, calls } = fakeUpload();
    const onUploaded = vi.fn();
    render(<MediaUploader upload={upload} onUploaded={onUploaded} />);
    await chooseFiles(photo('sede.jpg'));

    await act(async () => calls[0]!.resolve('fazendas/sede.jpg'));
    expect(onUploaded).not.toHaveBeenCalled();

    await act(async () => fireEvent.error(preview('sede.jpg')));
    expect(onUploaded).toHaveBeenCalledWith('fazendas/sede.jpg', { file: calls[0]!.file, kind: 'photo' });
  });

  it('prévia que o navegador não abre vira o espaço em areia com o rótulo, e o envio segue', async () => {
    const { upload } = fakeUpload();
    render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('sede.heic'));

    await act(async () => fireEvent.error(preview('sede.heic')));
    const tile = screen.getByRole('listitem', { name: 'sede.heic' });
    expect(tile.querySelector('img')).toBeNull();
    expect(tile).toHaveTextContent('Foto');
    expect(screen.getByRole('progressbar', { name: 'Enviando sede.heic' })).toBeInTheDocument();
  });

  // a mecânica da fila (vagas, cancelamento, nova tentativa) é de `useUploadQueue`,
  // testada em `test/lib/upload-queue.test.tsx`; aqui, os botões que a acionam

  it('cancela o envio pelo botão do ladrilho', async () => {
    const { upload, calls } = fakeUpload();
    render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('a.jpg'));

    await userEvent.click(screen.getByRole('button', { name: 'Cancelar envio de a.jpg' }));

    expect(calls[0]!.options.signal.aborted).toBe(true);
    expect(screen.queryByRole('progressbar', { name: 'Enviando a.jpg' })).not.toBeInTheDocument();
  });

  it('no erro, mostra a falha e envia de novo ao pedir', async () => {
    const { upload, calls } = fakeUpload();
    render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('sede.jpg'));

    await act(async () => calls[0]!.reject(new Error('rede')));
    const failed = screen.getByRole('listitem', { name: 'sede.jpg' });
    expect(failed).toHaveTextContent('Falha no envio');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.file.name).toBe('sede.jpg');
    expect(screen.getByRole('progressbar', { name: 'Enviando sede.jpg' })).toHaveAttribute('aria-valuenow', '0');
  });

  it('arquivo com falha pode ser descartado', async () => {
    const { upload, calls } = fakeUpload();
    render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('a.jpg'));

    await act(async () => calls[0]!.reject(new Error('rede')));
    await userEvent.click(screen.getByRole('button', { name: 'Descartar a.jpg' }));
    expect(screen.queryByRole('listitem', { name: 'a.jpg' })).not.toBeInTheDocument();
  });

  it('revoga a URL da prévia ao concluir, cancelar e desmontar', async () => {
    const { upload, calls } = fakeUpload();
    const { unmount } = render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'));
    expect(created).toEqual(['blob:previa-1', 'blob:previa-2', 'blob:previa-3']);
    expect(revoked).toEqual([]);

    loadPreview('a.jpg');
    await act(async () => calls[0]!.resolve('a'));
    expect(revoked).toEqual(['blob:previa-1']);

    await userEvent.click(screen.getByRole('button', { name: 'Cancelar envio de b.jpg' }));
    expect(revoked).toEqual(['blob:previa-1', 'blob:previa-2']);

    unmount();
    expect(revoked).toEqual(['blob:previa-1', 'blob:previa-2', 'blob:previa-3']);
    expect(calls[2]!.options.signal.aborted).toBe(true);
  });

  describe('seleção', () => {
    it('o botão "Enviar fotos" abre o seletor de arquivos, que aceita imagens e vídeos', async () => {
      render(<MediaUploader upload={fakeUpload().upload} />);
      const input = screen.getByLabelText('Selecionar arquivos', { selector: 'input' });
      const click = vi.spyOn(input, 'click');

      await userEvent.click(screen.getByRole('button', { name: 'Enviar fotos' }));
      expect(click).toHaveBeenCalled();
      expect(input).toHaveAttribute('accept', 'image/*,video/*');
      expect(input).toHaveAttribute('multiple');
    });

    it('recusa arquivo de tipo não aceito, dizendo o motivo', async () => {
      const { upload } = fakeUpload();
      render(<MediaUploader upload={upload} accept="image/jpeg,.png" />);
      const pdf = new File(['%PDF'], 'matricula.pdf', { type: 'application/pdf' });
      const png = new File(['png'], 'mapa.png', { type: 'image/png' });
      // o seletor do sistema já filtra; o filtro aqui vale para o que chega soltando
      dropFiles(pdf, png, photo('sede.jpg'));

      expect(upload.mock.calls.map(([file]) => file.name)).toEqual(['mapa.png', 'sede.jpg']);
      expect(screen.getByRole('alert')).toHaveTextContent('“matricula.pdf” não é de um tipo aceito aqui. Escolha outro arquivo.');
    });

    it('a triagem de quem usa recusa antes da fila, com o motivo, e deixa seguir o resto', async () => {
      const { upload } = fakeUpload();
      const screenFile = (file: File) => (file.name.endsWith('.heic') ? 'Fotos HEIC não são aceitas; exporte como JPEG.' : null);
      render(<MediaUploader upload={upload} accept="image/*" screen={screenFile} />);
      await chooseFiles(new File(['x'], 'IMG_1.heic', { type: 'image/heic' }), photo('sede.jpg'));

      expect(upload.mock.calls.map(([file]) => file.name)).toEqual(['sede.jpg']);
      expect(screen.getByRole('alert')).toHaveTextContent('“IMG_1.heic” Fotos HEIC não são aceitas; exporte como JPEG.');
    });

    it('o convite da área de envio pode ser trocado', () => {
      render(<MediaUploader upload={fakeUpload().upload} dropLabel="Arraste fotos para cá" />);
      expect(screen.getByText('Arraste fotos para cá')).toBeInTheDocument();
    });

    it('recusa arquivo maior que o limite', async () => {
      const { upload } = fakeUpload();
      render(<MediaUploader upload={upload} maxSize={2 * 1024 * 1024} />);
      // o limite fica na área de envio, que recolhe quando a fila começa
      expect(screen.getByText('Até 2 MB por arquivo')).toBeInTheDocument();
      await chooseFiles(photo('grande.jpg', 3 * 1024 * 1024), photo('pequena.jpg'));

      expect(upload).toHaveBeenCalledOnce();
      expect(screen.getByRole('alert')).toHaveTextContent(
        '“grande.jpg” tem 3 MB e passa do limite de 2 MB por arquivo. Comprima ou divida em partes menores.',
      );
    });

    it('recusa o que passa do limite de arquivos, contando os já enviados', async () => {
      const { upload } = fakeUpload();
      render(<MediaUploader upload={upload} maxFiles={3} items={[{ id: '1', kind: 'photo', name: 'sede.jpg' }]} />);
      await chooseFiles(photo('a.jpg'), photo('b.jpg'), photo('c.jpg'));

      expect(upload.mock.calls.map(([file]) => file.name)).toEqual(['a.jpg', 'b.jpg']);
      expect(screen.getByRole('alert')).toHaveTextContent(
        '“c.jpg” ficou de fora: a lista aceita até 3 arquivos. Remova um arquivo da lista para incluir este.',
      );
    });

    it('a nova seleção limpa as recusas anteriores', async () => {
      render(<MediaUploader upload={fakeUpload().upload} maxSize={1024} />);
      await chooseFiles(photo('grande.jpg', 2048));
      expect(screen.getByRole('alert')).toBeInTheDocument();

      await chooseFiles(photo('pequena.jpg', 10));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('envia o que é solto na área', () => {
      const { upload } = fakeUpload();
      render(<MediaUploader upload={upload} />);
      dropFiles(photo('sede.jpg'));
      expect(upload).toHaveBeenCalledOnce();
    });

    it('desabilitado, não abre o seletor nem aceita o que é solto', () => {
      const { upload } = fakeUpload();
      render(<MediaUploader upload={upload} disabled />);
      expect(screen.getByRole('button', { name: 'Enviar fotos' })).toBeDisabled();
      dropFiles(photo('sede.jpg'));
      expect(upload).not.toHaveBeenCalled();
    });

    it('o Field nomeia e descreve o botão de envio', async () => {
      render(
        <Field label="Galeria principal" hint="Fotos aéreas primeiro">
          <MediaUploader upload={fakeUpload().upload} />
        </Field>,
      );
      expect(screen.getByRole('button', { name: 'Galeria principal' })).toHaveAccessibleDescription('Fotos aéreas primeiro');
    });
  });
});

/** Solta arquivos na área de envio, como o arrastar do sistema. */
function dropFiles(...files: File[]) {
  const zone = screen.getByRole('region', { name: 'Área de envio' });
  const dataTransfer = { files, types: ['Files'] };
  fireEvent.dragOver(zone, { dataTransfer });
  fireEvent.drop(zone, { dataTransfer });
}

/** A prévia local de um arquivo na fila: `<img>` para foto, `<video>` para vídeo. */
function preview(name: string) {
  const element = document.querySelector(`[data-preview="${name}"]`);
  if (!element) throw new Error(`sem prévia para ${name}`);
  return element;
}

/** O jsdom não carrega mídia: as dimensões entram à mão e o evento de carga é disparado. */
function loadPreview(name: string, dimensions: Record<string, number> = { naturalWidth: 1, naturalHeight: 1 }) {
  const element = preview(name);
  for (const [property, value] of Object.entries(dimensions)) {
    Object.defineProperty(element, property, { value, configurable: true });
  }
  act(() => {
    fireEvent(element, new Event(element.tagName === 'VIDEO' ? 'loadedmetadata' : 'load'));
  });
}

const gallery: MediaItem[] = [
  { id: 'sede', kind: 'photo', name: 'sede.jpg', thumbnail: 'https://cdn.exemplo/sede.jpg' },
  { id: 'pivo', kind: 'photo', name: 'pivo.jpg' },
  { id: 'voo', kind: 'video', name: 'voo.mp4' },
];

const sent = () => screen.getByRole('list', { name: 'Mídia enviada' });
const order = () =>
  within(sent())
    .getAllByRole('listitem')
    .map((item) => item.getAttribute('aria-label'));

describe('MediaUploader — mídia enviada', () => {
  it('mostra cada item com miniatura; sem miniatura, o espaço em areia com o rótulo', () => {
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} />);
    expect(order()).toEqual(['sede.jpg', 'pivo.jpg', 'voo.mp4']);
    expect(within(sent()).getByRole('img', { name: 'sede.jpg' })).toHaveAttribute('src', 'https://cdn.exemplo/sede.jpg');
    const pivo = within(sent()).getByRole('listitem', { name: 'pivo.jpg' });
    expect(within(pivo).queryByRole('img')).not.toBeInTheDocument();
    expect(pivo).toHaveTextContent('Foto');
    expect(within(sent()).getByRole('listitem', { name: 'voo.mp4' })).toHaveTextContent('Vídeo');
  });

  it('usa o texto alternativo do item na miniatura, mantendo o nome do arquivo embaixo dela', () => {
    render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={[
          { id: 'sede', kind: 'photo', name: 'IMG_4821.jpg', alt: 'Sede, foto 1', thumbnail: 'https://cdn.exemplo/sede.jpg' },
        ]}
      />,
    );
    expect(within(sent()).getByRole('img', { name: 'Sede, foto 1' })).toHaveAttribute('src', 'https://cdn.exemplo/sede.jpg');
    expect(within(sent()).getByRole('listitem', { name: 'IMG_4821.jpg' })).toHaveTextContent('IMG_4821.jpg');
  });

  it('avisa quando a miniatura de um item não carrega ou volta a carregar', () => {
    const onThumbnailError = vi.fn();
    const onThumbnailLoad = vi.fn();
    render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={[{ id: 'sede', kind: 'photo', name: 'sede.jpg', thumbnail: 'https://cdn.exemplo/sede.jpg' }]}
        onThumbnailError={onThumbnailError}
        onThumbnailLoad={onThumbnailLoad}
      />,
    );
    fireEvent.error(within(sent()).getByRole('img', { name: 'sede.jpg' }));
    expect(onThumbnailError).toHaveBeenCalledWith(expect.objectContaining({ id: 'sede' }));
    fireEvent.load(within(sent()).getByRole('img', { name: 'sede.jpg' }));
    expect(onThumbnailLoad).toHaveBeenCalledWith(expect.objectContaining({ id: 'sede' }));
  });

  it('abre o item pelo clique na miniatura, com o botão nomeado pelo arquivo; sem onOpen não há botão', async () => {
    const onOpen = vi.fn();
    const { rerender } = render(<MediaUploader upload={fakeUpload().upload} items={gallery} onOpen={onOpen} />);
    await userEvent.click(within(sent()).getByRole('button', { name: 'Abrir sede.jpg' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'sede', name: 'sede.jpg' }));
    // a miniatura abre também pelo teclado
    within(sent()).getByRole('button', { name: 'Abrir pivo.jpg' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'pivo' }));
    rerender(<MediaUploader upload={fakeUpload().upload} items={gallery} />);
    expect(within(sent()).queryByRole('button', { name: /^Abrir/ })).not.toBeInTheDocument();
  });

  it('sem mídia, a área mostra o espaço em areia com o rótulo', () => {
    render(<MediaUploader upload={fakeUpload().upload} placeholder="Fotos da sede" />);
    expect(screen.getByText('Fotos da sede')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Mídia enviada' })).not.toBeInTheDocument();
  });

  it('remove só depois de confirmar', async () => {
    const onRemove = vi.fn();
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onRemove={onRemove} />);

    await userEvent.click(screen.getByRole('button', { name: 'Remover pivo.jpg' }));
    const dialog = screen.getByRole('dialog', { name: 'Remover pivo.jpg?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(onRemove).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Remover pivo.jpg' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remover' }));
    expect(onRemove).toHaveBeenCalledWith(gallery[1]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sem onRemove nem onReorder, não oferece remover nem mover', () => {
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} />);
    expect(screen.queryByRole('button', { name: /^Remover/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mover/ })).not.toBeInTheDocument();
  });

  describe('reordenação pelo teclado', () => {
    it('Espaço pega, as setas movem, Espaço solta; cada passo é anunciado', async () => {
      const onReorder = vi.fn();
      render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={onReorder} />);
      const handle = screen.getByRole('button', { name: 'Mover sede.jpg' });
      expect(handle).toHaveAccessibleDescription(/Espaço para pegar/);

      handle.focus();
      await userEvent.keyboard(' ');
      expect(handle).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('status')).toHaveTextContent('sede.jpg pego, na posição 1 de 3');

      await userEvent.keyboard('{ArrowRight}');
      expect(order()).toEqual(['pivo.jpg', 'sede.jpg', 'voo.mp4']);
      expect(screen.getByRole('status')).toHaveTextContent('sede.jpg na posição 2 de 3');
      expect(onReorder).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Mover sede.jpg' })).toHaveFocus();

      await userEvent.keyboard('{ArrowDown}{ArrowRight}');
      expect(order()).toEqual(['pivo.jpg', 'voo.mp4', 'sede.jpg']);

      await userEvent.keyboard(' ');
      expect(onReorder).toHaveBeenCalledWith(['pivo', 'voo', 'sede']);
      expect(screen.getByRole('status')).toHaveTextContent('sede.jpg solto na posição 3 de 3');
      expect(handle).toHaveAttribute('aria-pressed', 'false');
    });

    it('Escape devolve à posição original sem reordenar', async () => {
      const onReorder = vi.fn();
      render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={onReorder} />);
      screen.getByRole('button', { name: 'Mover voo.mp4' }).focus();
      await userEvent.keyboard(' {ArrowLeft}{ArrowUp}');
      expect(order()).toEqual(['voo.mp4', 'sede.jpg', 'pivo.jpg']);

      await userEvent.keyboard('{Escape}');
      expect(order()).toEqual(['sede.jpg', 'pivo.jpg', 'voo.mp4']);
      expect(onReorder).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Movimento cancelado; voo.mp4 voltou à posição 3 de 3');
    });

    it('setas sem pegar não movem nada', async () => {
      render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={vi.fn()} />);
      screen.getByRole('button', { name: 'Mover sede.jpg' }).focus();
      await userEvent.keyboard('{ArrowRight}');
      expect(order()).toEqual(['sede.jpg', 'pivo.jpg', 'voo.mp4']);
    });

    it('soltar sem mudar de lugar não reordena', async () => {
      const onReorder = vi.fn();
      render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={onReorder} />);
      screen.getByRole('button', { name: 'Mover sede.jpg' }).focus();
      await userEvent.keyboard(' {ArrowLeft} ');
      expect(onReorder).not.toHaveBeenCalled();
    });
  });

  it('reordena arrastando um item sobre outro', () => {
    const onReorder = vi.fn();
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={onReorder} />);
    const item = (name: string) => within(sent()).getByRole('listitem', { name });
    const dataTransfer = { types: [], setData: vi.fn(), effectAllowed: 'none', dropEffect: 'none' };

    fireEvent.dragStart(item('sede.jpg'), { dataTransfer });
    fireEvent.dragOver(item('voo.mp4'), { dataTransfer });
    expect(order()).toEqual(['pivo.jpg', 'voo.mp4', 'sede.jpg']);
    fireEvent.drop(item('sede.jpg'), { dataTransfer });
    fireEvent.dragEnd(item('sede.jpg'), { dataTransfer });

    expect(onReorder).toHaveBeenCalledOnce();
    expect(onReorder).toHaveBeenCalledWith(['pivo', 'voo', 'sede']);
  });

  it('arrastar e largar fora da grade desfaz a ordem', () => {
    const onReorder = vi.fn();
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={onReorder} />);
    const item = (name: string) => within(sent()).getByRole('listitem', { name });
    const dataTransfer = { types: [], setData: vi.fn(), dropEffect: 'none' };

    fireEvent.dragStart(item('sede.jpg'), { dataTransfer });
    fireEvent.dragOver(item('pivo.jpg'), { dataTransfer });
    fireEvent.dragEnd(item('sede.jpg'), { dataTransfer });

    expect(order()).toEqual(['sede.jpg', 'pivo.jpg', 'voo.mp4']);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('desabilitado, não remove nem move', () => {
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onRemove={vi.fn()} onReorder={vi.fn()} disabled />);
    expect(screen.getByRole('button', { name: 'Remover sede.jpg' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mover sede.jpg' })).toBeDisabled();
  });
});

describe('MediaUploader — achados da revisão', () => {
  it('desabilitado, a fila não cancela, não descarta nem tenta de novo', async () => {
    const { upload, calls } = fakeUpload();
    const { rerender } = render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('a.jpg'), photo('b.jpg'));
    await act(async () => calls[1]!.reject(new Error('rede')));

    rerender(<MediaUploader upload={upload} disabled />);
    expect(screen.getByRole('button', { name: 'Cancelar envio de a.jpg' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Descartar b.jpg' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeDisabled();
  });

  it('a prévia que nunca responde não prende a vaga: o resultado sai sem dimensões', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { upload, calls } = fakeUpload();
      const onUploaded = vi.fn();
      render(<MediaUploader upload={upload} onUploaded={onUploaded} concurrency={1} />);
      await chooseFiles(photo('a.jpg'), photo('b.jpg'));

      await act(async () => calls[0]!.resolve('a'));
      expect(onUploaded).not.toHaveBeenCalled();
      await act(async () => vi.advanceTimersByTime(5000));
      expect(onUploaded).toHaveBeenCalledWith('a', { file: calls[0]!.file, kind: 'photo' });
      expect(calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a ordem é de quem usa: soltar sem `items` mudar volta à ordem da prop', async () => {
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={vi.fn()} />);
    screen.getByRole('button', { name: 'Mover sede.jpg' }).focus();
    await userEvent.keyboard(' {ArrowRight} ');
    expect(order()).toEqual(['sede.jpg', 'pivo.jpg', 'voo.mp4']);
  });

  it('sair da alça com Tab com o item pego desfaz o movimento', async () => {
    const onReorder = vi.fn();
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={onReorder} />);
    const handle = screen.getByRole('button', { name: 'Mover sede.jpg' });
    handle.focus();
    await userEvent.keyboard(' {ArrowRight}');
    await userEvent.tab();

    expect(order()).toEqual(['sede.jpg', 'pivo.jpg', 'voo.mp4']);
    expect(handle).toHaveAttribute('aria-pressed', 'false');
    expect(onReorder).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Movimento cancelado; sede.jpg voltou à posição 1 de 3');
  });

  it('item pego que some de `items` encerra o movimento sem quebrar', async () => {
    const { rerender } = render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={vi.fn()} />);
    screen.getByRole('button', { name: 'Mover sede.jpg' }).focus();
    await userEvent.keyboard(' ');
    rerender(<MediaUploader upload={fakeUpload().upload} items={gallery.slice(1)} onReorder={vi.fn()} />);

    expect(order()).toEqual(['pivo.jpg', 'voo.mp4']);
    screen.getByRole('button', { name: 'Mover pivo.jpg' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(order()).toEqual(['pivo.jpg', 'voo.mp4']);
  });

  it('seta no limite diz que o item já está na ponta', async () => {
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onReorder={vi.fn()} />);
    screen.getByRole('button', { name: 'Mover sede.jpg' }).focus();
    await userEvent.keyboard(' {ArrowLeft}');
    expect(screen.getByRole('status')).toHaveTextContent('sede.jpg já está na primeira posição');

    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(screen.getByRole('status')).toHaveTextContent('sede.jpg já está na última posição');
  });

  it('ao confirmar a remoção, o foco vai para o botão de envio', async () => {
    render(<MediaUploader upload={fakeUpload().upload} items={gallery} onRemove={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remover pivo.jpg' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remover' }));
    expect(screen.getByRole('button', { name: 'Enviar fotos' })).toHaveFocus();
  });

  it('id e descrição de quem usa vão para o botão de envio', () => {
    render(
      <>
        <span id="dica">Até dez fotos</span>
        <MediaUploader upload={fakeUpload().upload} id="galeria" aria-describedby="dica" />
      </>,
    );
    const button = screen.getByRole('button', { name: 'Enviar fotos' });
    expect(button).toHaveAttribute('id', 'galeria');
    expect(button).toHaveAccessibleDescription('Até dez fotos');
  });
});

/** O navegador carrega o elemento solto da prévia e lê o tamanho; o jsdom não, então um `Image` falso o faz. */
class LoadingImage {
  naturalWidth = 4032;
  naturalHeight = 3024;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  removeAttribute(_name: string) {}
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

describe('MediaUploader com fila de fora', () => {
  beforeEach(() => {
    vi.stubGlobal('Image', LoadingImage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('a fila sobrevive à desmontagem: o envio segue, é gravado com as dimensões e a remontagem mostra o que falta', async () => {
    const { upload, calls } = fakeUpload();
    const onUploaded = vi.fn();
    const queue = createMediaUploadQueue<string>({ upload, onUploaded, concurrency: 1 });

    const first = render(<MediaUploader queue={queue} />);
    await chooseFiles(photo('a.jpg'), photo('b.jpg'));
    expect(calls.map((call) => call.file.name)).toEqual(['a.jpg']);

    first.unmount();
    // desmontou: nada foi abortado nem liberado, e a fila continua
    expect(calls[0]!.options.signal.aborted).toBe(false);
    expect(revoked).toEqual([]);
    await act(async () => calls[0]!.resolve('a-enviada'));
    expect(onUploaded).toHaveBeenCalledWith(
      'a-enviada',
      expect.objectContaining({ file: expect.objectContaining({ name: 'a.jpg' }), width: 4032, height: 3024 }),
    );
    expect(calls.map((call) => call.file.name)).toEqual(['a.jpg', 'b.jpg']);

    render(<MediaUploader queue={queue} />);
    expect(screen.getByRole('progressbar', { name: 'Enviando b.jpg' })).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: 'Enviando a.jpg' })).not.toBeInTheDocument();
    await act(async () => calls[1]!.resolve('b-enviada'));
    expect(onUploaded).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('o envio e a gravação são os da fila de fora', async () => {
    const outside = fakeUpload();
    const queue = createMediaUploadQueue<string>({ upload: outside.upload, onUploaded: vi.fn() });
    render(<MediaUploader queue={queue} />);
    await chooseFiles(photo('a.jpg'));
    expect(outside.calls).toHaveLength(1);
  });

  it('sem fila de fora, a interna morre com o componente: o envio é cancelado e a prévia liberada', async () => {
    const { upload, calls } = fakeUpload();
    const view = render(<MediaUploader upload={upload} />);
    await chooseFiles(photo('a.jpg'));
    view.unmount();
    expect(calls[0]!.options.signal.aborted).toBe(true);
    expect(revoked).toEqual(created);
  });
});

describe('MediaUploader — menu "⋯" do ladrilho e selo', () => {
  const items: MediaItem[] = [
    { id: 'sede', kind: 'photo', name: 'sede.jpg', badge: 'Capa' },
    { id: 'pivo', kind: 'photo', name: 'pivo.jpg' },
  ];

  it('mostra o selo só no item que o tem, e a alça de arrastar segue visível ao lado do menu', () => {
    render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={items}
        onReorder={vi.fn()}
        tileActions={() => [{ label: 'Editar legenda', onSelect: vi.fn() }]}
      />,
    );
    const sede = within(sent()).getByRole('listitem', { name: 'sede.jpg' });
    expect(within(sede).getByText('Capa')).toBeInTheDocument();
    expect(within(within(sent()).getByRole('listitem', { name: 'pivo.jpg' })).queryByText('Capa')).not.toBeInTheDocument();
    expect(within(sede).getByRole('button', { name: 'Mover sede.jpg' })).toBeInTheDocument();
    expect(within(sede).getByRole('button', { name: 'Ações de sede.jpg' })).toBeInTheDocument();
  });

  it('o item de perigo do menu ("Remover") sai em vermelho, como o "Apagar galeria"; toda classe tem regra', async () => {
    const build = await compileStyles();
    render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={items}
        tileActions={() => [
          { label: 'Editar legenda', onSelect: vi.fn() },
          { label: 'Remover', icon: 'trash-2', tone: 'danger', onSelect: vi.fn() },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ações de pivo.jpg' }));
    expect(screen.getByRole('button', { name: 'Remover' })).toHaveClass(dangerText);
    expect(screen.getByRole('button', { name: 'Editar legenda' })).not.toHaveClass(dangerText);
    expect(classesWithoutCss(build)).toEqual([]);
  });

  it('abre o menu com os itens injetados, chama o do item escolhido e fecha o menu', async () => {
    const select = vi.fn();
    const tileActions = vi.fn((item: MediaItem) => [
      { label: 'Editar legenda', icon: 'pencil' as const, onSelect: () => select('legenda', item.id) },
      { label: 'Usar como capa', icon: 'image' as const, onSelect: () => select('capa', item.id) },
    ]);
    render(<MediaUploader upload={fakeUpload().upload} items={items} tileActions={tileActions} />);

    await userEvent.click(screen.getByRole('button', { name: 'Ações de pivo.jpg' }));
    expect(screen.getByRole('button', { name: 'Editar legenda' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Usar como capa' }));

    expect(select).toHaveBeenCalledExactlyOnceWith('capa', 'pivo');
    expect(screen.queryByRole('button', { name: 'Usar como capa' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ações de pivo.jpg' })).toHaveFocus();
  });

  it('sem `tileActions`, ou com lista vazia, o ladrilho não tem o menu', () => {
    const { rerender } = render(<MediaUploader upload={fakeUpload().upload} items={items} />);
    expect(screen.queryByRole('button', { name: /^Ações de/ })).not.toBeInTheDocument();
    rerender(<MediaUploader upload={fakeUpload().upload} items={items} tileActions={() => []} />);
    expect(screen.queryByRole('button', { name: /^Ações de/ })).not.toBeInTheDocument();
  });

  it('o item desabilitado não dispara, e a grade desabilitada trava o menu', async () => {
    const select = vi.fn();
    const { rerender } = render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={items}
        tileActions={() => [{ label: 'Usar como capa', disabled: true, onSelect: select }]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ações de sede.jpg' }));
    expect(screen.getByRole('button', { name: 'Usar como capa' })).toBeDisabled();
    rerender(
      <MediaUploader
        disabled
        upload={fakeUpload().upload}
        items={items}
        tileActions={() => [{ label: 'Usar como capa', onSelect: select }]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Ações de sede.jpg' })).toBeDisabled();
    expect(select).not.toHaveBeenCalled();
  });

  it('com o menu aberto e o selo, toda classe tem regra de CSS', async () => {
    const build = await compileStyles();
    render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={items}
        tileActions={() => [{ label: 'Editar legenda', icon: 'pencil', onSelect: vi.fn() }]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ações de sede.jpg' }));
    expect(classesWithoutCss(build)).toEqual([]);
  });
});

describe('MediaUploader — modo de seleção', () => {
  const items: MediaItem[] = [
    { id: 'sede', kind: 'photo', name: 'sede.jpg' },
    { id: 'pivo', kind: 'photo', name: 'pivo.jpg' },
    { id: 'curral', kind: 'photo', name: 'curral.jpg' },
  ];
  const upload = fakeUpload().upload;

  it('sem `selectable`, não há caixas de seleção', () => {
    render(<MediaUploader upload={upload} items={items} onReorder={vi.fn()} />);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mover sede.jpg' })).toBeInTheDocument();
  });

  it('com `selectable`, cada ladrilho ganha a caixa, a alça some e o arrastar desliga', () => {
    render(<MediaUploader upload={upload} items={items} onReorder={vi.fn()} selectable selectedIds={['pivo']} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.getByRole('checkbox', { name: 'Selecionar pivo.jpg' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Selecionar sede.jpg' })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: /^Mover / })).not.toBeInTheDocument();
    expect(within(sent()).getByRole('listitem', { name: 'sede.jpg' })).not.toHaveAttribute('draggable');
  });

  it('a caixa acrescenta e retira o item, e avisa a lista nova', async () => {
    const onSelectionChange = vi.fn();
    const { rerender } = render(
      <MediaUploader upload={upload} items={items} selectable selectedIds={['sede']} onSelectionChange={onSelectionChange} />,
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar curral.jpg' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['sede', 'curral']);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar sede.jpg' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
    // controlado: a marca é de `selectedIds`, não do clique
    expect(screen.getByRole('checkbox', { name: 'Selecionar curral.jpg' })).not.toBeChecked();
    rerender(
      <MediaUploader
        upload={upload}
        items={items}
        selectable
        selectedIds={['sede', 'curral']}
        onSelectionChange={onSelectionChange}
      />,
    );
    expect(screen.getByRole('checkbox', { name: 'Selecionar curral.jpg' })).toBeChecked();
  });

  it('clicar na miniatura alterna a seleção em vez de abrir', async () => {
    const onOpen = vi.fn();
    const onSelectionChange = vi.fn();
    render(
      <MediaUploader
        upload={upload}
        items={items}
        selectable
        selectedIds={[]}
        onOpen={onOpen}
        onSelectionChange={onSelectionChange}
      />,
    );
    const tile = within(sent()).getByRole('listitem', { name: 'pivo.jpg' });
    // a área da miniatura é só para o mouse e o toque: o teclado usa a caixa
    const area = tile.querySelector('button[aria-hidden="true"]');
    expect(area).not.toBeNull();
    await userEvent.click(area!);
    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(['pivo']);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Abrir / })).not.toBeInTheDocument();
  });

  it('Shift + clique marca o intervalo desde o último clicado, na ordem da grade', async () => {
    const five: MediaItem[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, kind: 'photo', name: `${id}.jpg` }));
    function Selectable() {
      const [selected, setSelected] = useState<string[]>([]);
      return <MediaUploader upload={upload} items={five} selectable selectedIds={selected} onSelectionChange={setSelected} />;
    }
    const user = userEvent.setup();
    render(<Selectable />);
    const box = (id: string) => screen.getByRole('checkbox', { name: `Selecionar ${id}.jpg` });
    const checked = () =>
      five.filter(({ id }) => (box(id) as HTMLButtonElement).getAttribute('data-state') === 'checked').map(({ id }) => id);

    await user.click(box('b'));
    await user.keyboard('{Shift>}');
    await user.click(box('d'));
    await user.keyboard('{/Shift}');
    expect(checked()).toEqual(['b', 'c', 'd']);

    // pela miniatura também, e de volta: desmarcar com Shift desmarca o intervalo
    const area = (id: string) =>
      within(sent())
        .getByRole('listitem', { name: `${id}.jpg` })
        .querySelector('button[aria-hidden="true"]')!;
    await user.keyboard('{Shift>}');
    await user.click(area('b'));
    await user.keyboard('{/Shift}');
    expect(checked()).toEqual([]);
  });

  it('Shift sem clique anterior alterna só o item', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(<MediaUploader upload={upload} items={items} selectable selectedIds={[]} onSelectionChange={onSelectionChange} />);
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Selecionar curral.jpg' }));
    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(['curral']);
  });

  it('seleção esvaziada de fora (Limpar, saída do modo) zera a âncora do Shift', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    const props = { upload, items, selectable: true, onSelectionChange };
    const { rerender } = render(<MediaUploader {...props} selectedIds={[]} />);
    await user.click(screen.getByRole('checkbox', { name: 'Selecionar sede.jpg' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['sede']);

    // "Limpar": quem usa devolve a lista vazia
    rerender(<MediaUploader {...props} selectedIds={[]} />);
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Selecionar curral.jpg' }));
    await user.keyboard('{/Shift}');
    expect(onSelectionChange).toHaveBeenLastCalledWith(['curral']);
  });

  it('o "⋯" continua no modo de seleção', () => {
    render(
      <MediaUploader
        upload={upload}
        items={items}
        selectable
        selectedIds={[]}
        tileActions={() => [{ label: 'Mover para…', onSelect: vi.fn() }]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Ações de sede.jpg' })).toBeInTheDocument();
  });

  it('desabilitado, as caixas não alternam', async () => {
    const onSelectionChange = vi.fn();
    render(
      <MediaUploader disabled upload={upload} items={items} selectable selectedIds={[]} onSelectionChange={onSelectionChange} />,
    );
    expect(screen.getByRole('checkbox', { name: 'Selecionar sede.jpg' })).toBeDisabled();
  });

  it('com o item selecionado, toda classe tem regra de CSS', async () => {
    const build = await compileStyles();
    render(<MediaUploader upload={upload} items={items} selectable selectedIds={['sede']} onSelectionChange={vi.fn()} />);
    expect(classesWithoutCss(build)).toEqual([]);
  });
});

describe('MediaUploader — envio recolhido quando já há mídia', () => {
  const items: MediaItem[] = [{ id: 'sede', kind: 'photo', name: 'sede.jpg' }];
  const root = () => document.querySelector<HTMLElement>('[data-slot="media-uploader"]')!;
  /** Arrasta arquivos do sistema sobre a grade inteira, sem soltar. */
  const dragOver = (...files: File[]) => fireEvent.dragOver(root(), { dataTransfer: { files, types: ['Files'] } });

  it('o botão de envio vai para o cabeçalho, ao lado do que quem usa põe ali, e a área tracejada sai', () => {
    render(<MediaUploader upload={fakeUpload().upload} items={items} header={<h3>Sede</h3>} />);
    expect(screen.queryByRole('region', { name: 'Área de envio' })).not.toBeInTheDocument();
    const header = screen.getByRole('heading', { name: 'Sede' }).closest('[data-slot="media-uploader-header"]');
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).getByRole('button', { name: 'Enviar fotos' })).toBeInTheDocument();
  });

  it('sem mídia, o cabeçalho fica acima da área de envio, que guarda o botão', () => {
    render(<MediaUploader upload={fakeUpload().upload} header={<h3>Sede</h3>} />);
    const zone = screen.getByRole('region', { name: 'Área de envio' });
    expect(within(zone).getByRole('button', { name: 'Enviar fotos' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sede' }).compareDocumentPosition(zone)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('soltar arquivos em qualquer ponto da grade envia; o convite só aparece durante o arrasto', () => {
    const { upload } = fakeUpload();
    render(<MediaUploader upload={upload} items={items} dropLabel="Solte as fotos para enviar" />);
    expect(screen.queryByText('Solte as fotos para enviar')).not.toBeInTheDocument();

    dragOver(photo('pivo.jpg'));
    expect(screen.getByText('Solte as fotos para enviar')).toBeInTheDocument();

    fireEvent.drop(root(), { dataTransfer: { files: [photo('pivo.jpg')], types: ['Files'] } });
    expect(upload).toHaveBeenCalledOnce();
    expect(screen.queryByText('Solte as fotos para enviar')).not.toBeInTheDocument();
  });

  it('o arrastar de um ladrilho (reordenação) não abre o convite', () => {
    render(<MediaUploader upload={fakeUpload().upload} items={items} dropLabel="Solte as fotos para enviar" />);
    fireEvent.dragOver(root(), { dataTransfer: { files: [], types: ['text/plain'] } });
    expect(screen.queryByText('Solte as fotos para enviar')).not.toBeInTheDocument();
  });

  it('carregando, molduras em areia no lugar do vazio: nada de "Área de envio" enquanto a lista não chega', () => {
    const { rerender } = render(<MediaUploader upload={fakeUpload().upload} loadingCount={3} header={<h3>Sede</h3>} />);
    const status = screen.getByRole('status', { name: 'Carregando mídia' });
    expect(status.querySelectorAll('[data-slot="media-placeholder"]')).toHaveLength(3);
    expect(screen.queryByRole('region', { name: 'Área de envio' })).not.toBeInTheDocument();
    // o botão de envio já fica no cabeçalho, onde ficará com a mídia
    expect(screen.getByRole('heading', { name: 'Sede' }).closest('[data-slot="media-uploader-header"]')).toContainElement(
      screen.getByRole('button', { name: 'Enviar fotos' }),
    );

    // a contagem é teto de 8 molduras
    rerender(<MediaUploader upload={fakeUpload().upload} loadingCount={40} />);
    expect(document.querySelectorAll('[data-slot="media-placeholder"]')).toHaveLength(8);

    rerender(<MediaUploader upload={fakeUpload().upload} loadingCount={0} />);
    expect(screen.queryByRole('status', { name: 'Carregando mídia' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Área de envio' })).toBeInTheDocument();
  });

  it('perto do teto, o cabeçalho diz quantos ainda cabem; no teto, o envio desliga e diz por quê', () => {
    const { rerender } = render(<MediaUploader upload={fakeUpload().upload} items={items} maxFiles={100} />);
    expect(screen.queryByText(/^Cabe/)).not.toBeInTheDocument();

    rerender(<MediaUploader upload={fakeUpload().upload} items={items} maxFiles={items.length + 2} />);
    expect(screen.getByText('Cabem mais 2 arquivos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar fotos' })).toBeEnabled();

    rerender(<MediaUploader upload={fakeUpload().upload} items={items} maxFiles={items.length + 1} />);
    expect(screen.getByText('Cabe mais 1 arquivo')).toBeInTheDocument();

    rerender(<MediaUploader upload={fakeUpload().upload} items={items} maxFiles={items.length} />);
    expect(screen.getByText(`Limite de ${items.length} arquivos atingido`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar fotos' })).toBeDisabled();
  });

  it('a fila de envio vem depois da mídia enviada: o ladrilho concluído vira foto no mesmo ponto da grade', async () => {
    render(<MediaUploader upload={fakeUpload().upload} items={items} />);
    await chooseFiles(photo('pivo.jpg'));
    const queue = screen.getByRole('list', { name: 'Envios em andamento' });
    expect(sent().compareDocumentPosition(queue)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('somente leitura: sem botão, sem área de envio e sem aceitar o que é solto', () => {
    const { upload } = fakeUpload();
    render(<MediaUploader upload={upload} items={items} readOnly dropLabel="Solte as fotos para enviar" />);
    expect(screen.queryByRole('button', { name: 'Enviar fotos' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Selecionar arquivos', { selector: 'input' })).not.toBeInTheDocument();
    dragOver(photo('pivo.jpg'));
    expect(screen.queryByText('Solte as fotos para enviar')).not.toBeInTheDocument();
    fireEvent.drop(root(), { dataTransfer: { files: [photo('pivo.jpg')], types: ['Files'] } });
    expect(upload).not.toHaveBeenCalled();
  });

  it('somente leitura e sem mídia: só o espaço em areia com o rótulo, sem convite nem botão', () => {
    render(<MediaUploader upload={fakeUpload().upload} readOnly placeholder="Fotos da galeria" />);
    expect(screen.getByText('Fotos da galeria')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Área de envio' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar fotos' })).not.toBeInTheDocument();
  });

  it('durante o arrasto, com o cabeçalho e a fila, toda classe tem regra de CSS', async () => {
    const build = await compileStyles();
    render(<MediaUploader upload={fakeUpload().upload} items={items} header={<h3>Sede</h3>} maxSize={1024 * 1024} />);
    await chooseFiles(photo('pivo.jpg'));
    dragOver(photo('mapa.jpg'));
    expect(classesWithoutCss(build)).toEqual([]);
  });
});

describe('MediaUploader — legenda embaixo da miniatura', () => {
  it('com `caption`, embaixo da miniatura vai a legenda; legenda nula não mostra texto', () => {
    render(
      <MediaUploader
        upload={fakeUpload().upload}
        items={[
          { id: 'a', kind: 'photo', name: 'Curral de manejo', caption: 'Curral de manejo' },
          { id: 'b', kind: 'photo', name: 'Sede, foto 2', caption: null },
        ]}
      />,
    );
    const [first, second] = within(sent()).getAllByRole('listitem');
    expect(first).toHaveTextContent('Curral de manejo');
    expect(second!.textContent).toBe('Foto');
    expect(second).toHaveAccessibleName('Sede, foto 2');
  });

  it('sem `caption`, embaixo da miniatura segue o nome', () => {
    render(<MediaUploader upload={fakeUpload().upload} items={[{ id: 'a', kind: 'photo', name: 'sede.jpg' }]} />);
    expect(within(sent()).getByRole('listitem')).toHaveTextContent('sede.jpg');
  });
});
