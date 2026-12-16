// @vitest-environment jsdom
import '../support/dom.js';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FileViewer, type FileViewerItem, type FileViewerProps } from '../../src/index.js';

const photos: FileViewerItem[] = Array.from({ length: 3 }, (_, index) => ({
  id: `p${index + 1}`,
  kind: 'image',
  src: `https://silo.exemplo/p${index + 1}/display`,
  title: `foto-${index + 1}.jpg`,
  subtitle: 'Sede',
  caption: index === 1 ? 'Curral novo' : undefined,
}));

/** O botão que abre o visualizador e o índice como o consumidor o guarda. */
function Harness({ start = 0, ...props }: Partial<FileViewerProps> & { start?: number }) {
  const [index, setIndex] = useState<number | null>(null);
  return (
    <>
      <button type="button" onClick={() => setIndex(start)}>
        Abrir visualizador
      </button>
      <FileViewer
        items={photos}
        index={index}
        onIndexChange={setIndex}
        onClose={() => setIndex(null)}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
        {...props}
      />
    </>
  );
}

const stageOf = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-slot="file-viewer-stage"]')!;

const open = async (start?: number) => {
  render(<Harness start={start} />);
  await userEvent.click(screen.getByRole('button', { name: 'Abrir visualizador' }));
  return screen.getByRole('dialog');
};

describe('FileViewer', () => {
  it('fechado (índice nulo), não renderiza nada', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('é um diálogo nomeado pelo título do item, com o subtítulo como descrição e o contador "3 de 8"', async () => {
    const items = Array.from({ length: 8 }, (_, index) => ({ ...photos[0]!, id: `i${index}`, title: `foto-${index}.jpg` }));
    render(
      <FileViewer
        items={items}
        index={2}
        onIndexChange={vi.fn()}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'foto-2.jpg' });
    expect(dialog).toHaveAccessibleDescription('Sede');
    expect(within(dialog).getByText('3 de 8')).toBeInTheDocument();
    expect(within(dialog).getByText('3 de 8')).toHaveAttribute('aria-live', 'polite');
  });

  it('mostra a imagem ajustada, com a legenda abaixo; sem legenda, o alt é o título', async () => {
    const dialog = await open(1);
    expect(within(dialog).getByRole('img', { name: 'Curral novo' })).toHaveAttribute('src', photos[1]!.src);
    expect(within(dialog).getByText('Curral novo', { selector: 'figcaption' })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowRight}');
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'foto-3.jpg' })).toBeInTheDocument();
    expect(screen.queryByText('Curral novo')).not.toBeInTheDocument();
  });

  it('← e → trocam o item e páram nas pontas', async () => {
    const onIndexChange = vi.fn();
    render(
      <FileViewer
        items={photos}
        index={0}
        onIndexChange={onIndexChange}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
      />,
    );
    await userEvent.keyboard('{ArrowLeft}');
    expect(onIndexChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{ArrowRight}');
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
  });

  it('no último item, → não faz nada', async () => {
    const onIndexChange = vi.fn();
    render(
      <FileViewer
        items={photos}
        index={2}
        onIndexChange={onIndexChange}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
      />,
    );
    await userEvent.keyboard('{ArrowRight}');
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  it('os botões "Anterior" e "Próximo" navegam; "Anterior" some no primeiro item', async () => {
    const dialog = await open(0);
    expect(within(dialog).queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Próximo' }));
    expect(within(dialog).getByText('2 de 3')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Anterior' }));
    expect(within(dialog).getByText('1 de 3')).toBeInTheDocument();
  });

  it('Esc fecha', async () => {
    await open(0);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('devolve o foco ao botão que abriu', async () => {
    await open(0);
    const trigger = screen.getByRole('button', { name: 'Abrir visualizador', hidden: true });
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('focusAfterClose escolhe para onde o foco vai ao fechar, em vez de quem abriu', async () => {
    const destination = document.createElement('button');
    document.body.append(destination);
    const focusAfterClose = vi.fn(() => destination);
    render(<Harness focusAfterClose={focusAfterClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir visualizador' }));
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{Escape}');
    expect(focusAfterClose).toHaveBeenCalledWith(photos[1]);
    expect(destination).toHaveFocus();
    destination.remove();
  });

  it('prende o foco: Tab não sai do diálogo', async () => {
    const dialog = await open(0);
    for (let press = 0; press < 12; press += 1) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it('com slot end, ele só aparece no último item', async () => {
    render(<Harness start={1} end={<button type="button">Próxima galeria: Lavoura</button>} />);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir visualizador' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: /Próxima galeria/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Próximo' })).toBeInTheDocument();
    await userEvent.keyboard('{ArrowRight}');
    expect(within(dialog).getByRole('button', { name: /Próxima galeria/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Próximo' })).not.toBeInTheDocument();
  });

  it('mostra a falha de uma ação no rodapé, como alerta', () => {
    render(
      <FileViewer
        items={photos}
        index={0}
        onIndexChange={vi.fn()}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
        error="Não foi possível baixar o arquivo. Tente de novo."
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível baixar o arquivo. Tente de novo.');
  });

  it('PDF vai num iframe, sem img', async () => {
    const pdf: FileViewerItem = { id: 'd1', kind: 'pdf', src: 'https://silo.exemplo/d1/original', title: 'matricula.pdf' };
    render(
      <FileViewer
        items={[pdf]}
        index={0}
        onIndexChange={vi.fn()}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
      />,
    );
    const frame = screen.getByTitle('matricula.pdf');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('src', pdf.src);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('o cabeçalho tem Baixar, Abrir em nova aba e Fechar, e nenhum editar ou remover', async () => {
    const onDownload = vi.fn();
    const onOpenInNewTab = vi.fn();
    const onClose = vi.fn();
    render(
      <FileViewer
        items={photos}
        index={1}
        onIndexChange={vi.fn()}
        onClose={onClose}
        onDownload={onDownload}
        onOpenInNewTab={onOpenInNewTab}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Baixar' }));
    expect(onDownload).toHaveBeenCalledWith(photos[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir em nova aba' }));
    expect(onOpenInNewTab).toHaveBeenCalledWith(photos[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: /Editar|Remover|Excluir/ })).not.toBeInTheDocument();
  });

  describe('deslize', () => {
    const swipe = (stage: HTMLElement, from: [number, number], to: [number, number]) => {
      const point = ([clientX, clientY]: [number, number]) => ({ clientX, clientY });
      // `react-remove-scroll` (do Radix) lê `changedTouches` nos dois eventos
      fireEvent.touchStart(stage, { touches: [point(from)], changedTouches: [point(from)] });
      fireEvent.touchEnd(stage, { touches: [], changedTouches: [point(to)] });
    };

    it('para a esquerda avança; para a direita volta', async () => {
      const dialog = await open(1);
      const stage = stageOf(dialog);
      swipe(stage, [300, 100], [100, 110]);
      expect(within(dialog).getByText('3 de 3')).toBeInTheDocument();
      swipe(stage, [100, 100], [300, 90]);
      expect(within(dialog).getByText('2 de 3')).toBeInTheDocument();
    });

    it('ignora deslize curto, vertical e com dois dedos', async () => {
      const dialog = await open(1);
      const stage = stageOf(dialog);
      swipe(stage, [300, 100], [270, 100]);
      swipe(stage, [300, 100], [100, 400]);
      const fingers = [
        { clientX: 300, clientY: 100 },
        { clientX: 320, clientY: 100 },
      ];
      fireEvent.touchStart(stage, { touches: fingers, changedTouches: fingers });
      fireEvent.touchEnd(stage, { touches: [], changedTouches: [{ clientX: 100, clientY: 100 }] });
      expect(within(dialog).getByText('2 de 3')).toBeInTheDocument();
    });

    it('ignora o deslize com a tela ampliada pela pinça', async () => {
      const dialog = await open(1);
      const stage = stageOf(dialog);
      vi.stubGlobal('visualViewport', { scale: 2 });
      try {
        swipe(stage, [300, 100], [100, 100]);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(within(dialog).getByText('2 de 3')).toBeInTheDocument();
    });
  });

  it('avisa a imagem que não carregou e a que carregou, para recuperar a URL vencida', () => {
    const onImageError = vi.fn();
    const onImageLoad = vi.fn();
    render(
      <FileViewer
        items={photos}
        index={0}
        onIndexChange={vi.fn()}
        onClose={vi.fn()}
        onDownload={vi.fn()}
        onOpenInNewTab={vi.fn()}
        onImageError={onImageError}
        onImageLoad={onImageLoad}
      />,
    );
    fireEvent.error(screen.getByRole('img'));
    expect(onImageError).toHaveBeenCalledWith(photos[0]);
    fireEvent.load(screen.getByRole('img'));
    expect(onImageLoad).toHaveBeenCalledWith(photos[0]);
  });
});
