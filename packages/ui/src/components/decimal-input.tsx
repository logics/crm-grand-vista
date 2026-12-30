import { type DecimalInputProps, type DecimalSpec, useDecimalInput } from '../lib/decimal-input.js';
import { Input } from '../primitives/input.js';

// Campo de quantidade decimal genérica (sacas, distâncias, toneladas): só as
// casas que o valor tem, até `scale`, com sufixo opcional. O valor é a string
// decimal canônica, nunca `number` (`lib/decimal-input`). Para dinheiro, área e
// percentual há campos próprios. Onde o valor não chega a milhar (o peso da
// saca), `dotAsDecimal` aceita o ponto digitado como vírgula e é estrito: casas
// a mais não arredondam, e o texto ilegível fica no campo até ser corrigido.
// Quem usa barra o envio por `onUnreadableChange`, porque o valor entregue
// continua sendo o último legível.

export type DecimalFieldProps = DecimalInputProps &
  Pick<DecimalSpec, 'dotAsDecimal' | 'onUnreadableChange'> & {
    /** Casas no máximo, como na coluna `numeric(p, scale)`; o que passa é arredondado. */
    scale?: number;
    /** Unidade mostrada depois do número, como "sacas". */
    suffix?: string;
  };

export function DecimalInput({
  scale = 4,
  suffix,
  min = '0',
  dotAsDecimal = false,
  onUnreadableChange,
  ...props
}: DecimalFieldProps) {
  const format = { minScale: 0, maxScale: scale };
  const decimal = useDecimalInput({ min, ...props }, { format, dotAsDecimal, strict: dotAsDecimal, onUnreadableChange });
  return <Input {...(suffix ? { suffix } : {})} {...decimal} />;
}
