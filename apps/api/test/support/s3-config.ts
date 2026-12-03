/** `R2_*` fictícias para os testes unitários, que só assinam: nada fala com o bucket. */
export const FAKE_S3_CONFIG = {
  R2_ENDPOINT: 'http://localhost:9000',
  R2_ACCESS_KEY_ID: 'chave',
  R2_SECRET_ACCESS_KEY: 'segredo',
  R2_BUCKET: 'crm-test',
  R2_REGION: 'us-east-1',
  R2_FORCE_PATH_STYLE: true,
};
