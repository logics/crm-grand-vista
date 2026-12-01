import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  apiEnvSchema,
  cliEnvSchema,
  InvalidEnvError,
  loadEnvFileIfPresent,
  migrationEnvSchema,
  parseEnv,
  webEnvSchema,
} from '../src/env.js';

const validApiEnv = {
  DATABASE_URL: 'postgres://crm_app:senha@localhost:5432/crm_dev',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:5173',
  R2_ENDPOINT: 'http://localhost:9000',
  R2_ACCESS_KEY_ID: 'chave',
  R2_SECRET_ACCESS_KEY: 'segredo',
  R2_BUCKET: 'crm-test',
};

function catchEnvError(fn: () => unknown): InvalidEnvError {
  try {
    fn();
  } catch (error) {
    if (error instanceof InvalidEnvError) return error;
    throw error;
  }
  throw new Error('esperava InvalidEnvError, nada foi lançado');
}

describe('parseEnv', () => {
  it('devolve o objeto tipado quando todas as variáveis são válidas', () => {
    const env = parseEnv(apiEnvSchema, validApiEnv);

    expect(env.DATABASE_URL).toBe(validApiEnv.DATABASE_URL);
    expect(env.PORT).toBe(3000);
  });

  it.each(Object.keys(validApiEnv))('nomeia %s quando ela está ausente', (name) => {
    const { [name]: _removed, ...withoutOne } = validApiEnv as Record<string, string>;

    const error = catchEnvError(() => parseEnv(apiEnvSchema, withoutOne));

    expect(error.variables).toEqual([name]);
    expect(error.message).toContain(name);
    expect(error.message).toContain('ausente');
  });

  it('aplica `auto` e `false` quando as opcionais do R2 faltam', () => {
    const env = parseEnv(apiEnvSchema, validApiEnv);

    expect(env.R2_REGION).toBe('auto');
    expect(env.R2_FORCE_PATH_STYLE).toBe(false);
  });

  it('lê as opcionais do R2 quando informadas', () => {
    const env = parseEnv(apiEnvSchema, {
      ...validApiEnv,
      R2_REGION: 'us-east-1',
      R2_FORCE_PATH_STYLE: 'true',
    });

    expect(env.R2_REGION).toBe('us-east-1');
    expect(env.R2_FORCE_PATH_STYLE).toBe(true);
  });

  it('recusa valor de R2_FORCE_PATH_STYLE que não é booleano (`false` não vira verdadeiro)', () => {
    const error = catchEnvError(() => parseEnv(apiEnvSchema, { ...validApiEnv, R2_FORCE_PATH_STYLE: 'talvez' }));

    expect(error.variables).toEqual(['R2_FORCE_PATH_STYLE']);
  });

  it('trata string vazia como ausente', () => {
    const error = catchEnvError(() => parseEnv(apiEnvSchema, { ...validApiEnv, API_URL: '' }));

    expect(error.variables).toEqual(['API_URL']);
    expect(error.message).toContain('ausente');
  });

  it('nomeia todas as variáveis com problema de uma vez', () => {
    const error = catchEnvError(() =>
      parseEnv(apiEnvSchema, { ...validApiEnv, WEB_URL: 'não é url', BETTER_AUTH_SECRET: 'curto' }),
    );

    expect(error.variables.sort()).toEqual(['BETTER_AUTH_SECRET', 'WEB_URL']);
  });

  it('recusa string de conexão que não é postgres', () => {
    const error = catchEnvError(() => parseEnv(apiEnvSchema, { ...validApiEnv, DATABASE_URL: 'mysql://localhost/crm' }));

    expect(error.variables).toEqual(['DATABASE_URL']);
  });

  it('não exige a string de migration no ambiente da API', () => {
    expect(apiEnvSchema.shape).not.toHaveProperty('MIGRATION_DATABASE_URL');
    expect(Object.keys(migrationEnvSchema.shape)).toEqual(['MIGRATION_DATABASE_URL']);
  });

  it('o CLI só exige a conexão da aplicação, nunca a de migration', () => {
    expect(Object.keys(cliEnvSchema.shape)).toEqual(['DATABASE_URL']);
  });

  it('o front só recebe a URL da API: nada de segredo vai para o bundle', () => {
    expect(Object.keys(webEnvSchema.shape)).toEqual(['VITE_API_URL']);
    expect(parseEnv(webEnvSchema, { VITE_API_URL: 'http://localhost:3000' })).toEqual({
      VITE_API_URL: 'http://localhost:3000',
    });
    expect(catchEnvError(() => parseEnv(webEnvSchema, { VITE_API_URL: 'localhost' })).variables).toEqual(['VITE_API_URL']);
  });

  it('ignora variáveis que o schema não declara', () => {
    const env = parseEnv(migrationEnvSchema, {
      MIGRATION_DATABASE_URL: 'postgres://crm_owner:senha@localhost:5432/crm_dev',
      OUTRA: 'qualquer',
    });

    expect(env).toEqual({
      MIGRATION_DATABASE_URL: 'postgres://crm_owner:senha@localhost:5432/crm_dev',
    });
  });
});

describe('loadEnvFileIfPresent', () => {
  const tempEnvFile = (content: string) => {
    const path = join(mkdtempSync(join(tmpdir(), 'env-')), '.env');
    writeFileSync(path, content);
    return path;
  };
  const schema = z.object({ CRM_TESTE_ARQUIVO_ENV: z.string() });

  it('carrega as variáveis do arquivo para a validação', () => {
    loadEnvFileIfPresent(tempEnvFile('CRM_TESTE_ARQUIVO_ENV=do-arquivo\n'));

    expect(parseEnv(schema)).toEqual({ CRM_TESTE_ARQUIVO_ENV: 'do-arquivo' });
  });

  it('não sobrescreve variável que o processo já recebeu', () => {
    loadEnvFileIfPresent(tempEnvFile('CRM_TESTE_ARQUIVO_ENV=outro-valor\n'));

    expect(parseEnv(schema)).toEqual({ CRM_TESTE_ARQUIVO_ENV: 'do-arquivo' });
  });

  it('não faz nada sem o arquivo', () => {
    expect(() => loadEnvFileIfPresent(join(tmpdir(), 'nao-existe', '.env'))).not.toThrow();
  });
});
