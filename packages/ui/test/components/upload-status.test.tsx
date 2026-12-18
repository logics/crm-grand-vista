// @vitest-environment jsdom
import '../support/dom.js';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RejectedFiles, UploadStatus, removalNotice, uploadDismissLabel } from '../../src/index.js';
import type { UploadEntry } from '../../src/lib/upload-queue.js';

const file = new File([new Uint8Array(1)], 'laudo.pdf');
const entry = (patch: Partial<UploadEntry<unknown>> = {}): UploadEntry<unknown> => ({
  key: 'upload-1',
  file,
  status: 'uploading',
  progress: 40,
  payload: null,
  ...patch,
});

describe('UploadStatus', () => {
  it('enquanto sobe, é a barra de progresso nomeada pelo arquivo', () => {
    render(<UploadStatus entry={entry()} onRetry={vi.fn()} />);
    expect(screen.getByRole('progressbar', { name: 'Enviando laudo.pdf' })).toHaveAttribute('aria-valuenow', '40');
  });

  it('na falha, avisa e tenta de novo pelo botão', async () => {
    const onRetry = vi.fn();
    render(<UploadStatus entry={entry({ status: 'error' })} onRetry={onRetry} />);
    expect(screen.getByText('Falha no envio')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('desabilitado, não tenta de novo', () => {
    render(<UploadStatus entry={entry({ status: 'error' })} onRetry={vi.fn()} disabled />);
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeDisabled();
  });

  it('o botão de tirar da fila cancela o envio ou descarta a falha', () => {
    expect(uploadDismissLabel(entry())).toBe('Cancelar envio de laudo.pdf');
    expect(uploadDismissLabel(entry({ status: 'queued' }))).toBe('Cancelar envio de laudo.pdf');
    expect(uploadDismissLabel(entry({ status: 'error' }))).toBe('Descartar laudo.pdf');
  });
});

describe('RejectedFiles', () => {
  it('anuncia cada arquivo recusado com o motivo', () => {
    render(
      <RejectedFiles
        files={[{ file, reason: 'tem 12 MB e passa do limite de 10 MB por arquivo. Comprima ou divida em partes menores.' }]}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      '“laudo.pdf” tem 12 MB e passa do limite de 10 MB por arquivo. Comprima ou divida em partes menores.',
    );
  });

  it('nome longo aparece truncado no meio, com o nome completo no título e para o leitor de tela', () => {
    const name = 'paparazzifotografia_fotos-paparazzi-cana-brava_2025-12-19_1500.zip';
    render(<RejectedFiles files={[{ file: new File([], name), reason: 'tem 312 MB.' }]} />);
    const visible = screen.getByTitle(name);
    expect(visible).toHaveAttribute('aria-hidden', 'true');
    expect(visible.textContent).toBe('paparazzifotografi…a_2025-12-19_1500.zip');
    expect(screen.getByText(name, { selector: '.sr-only' })).toBeInTheDocument();
  });

  it('sem recusa, não renderiza nada', () => {
    const { container } = render(<RejectedFiles files={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('removalNotice', () => {
  it('diz que a remoção não tem volta, no singular e no plural', () => {
    expect(removalNotice(1)).toBe('O arquivo será apagado, sem possibilidade de recuperação.');
    expect(removalNotice(8)).toBe('Os 8 arquivos serão apagados, sem possibilidade de recuperação.');
  });
});
