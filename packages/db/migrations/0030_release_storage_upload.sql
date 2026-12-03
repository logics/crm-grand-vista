-- Escrita à mão: o Drizzle não gera função nem trigger (ADR 0006).
--
-- Liberação do envio é mecanismo do banco, não disciplina do código: quando a
-- linha consumidora some (DELETE direto ou em CASCADE) ou troca de arquivo
-- (UPDATE de upload_id), o envio antigo passa a `deleting` na mesma transação e a
-- limpeza (#208) apaga os objetos do bucket.
--
-- A função roda como quem dispara (crm_app, sob RLS da empresa ativa): nunca
-- SECURITY DEFINER. A coluna consumidora se chama sempre `upload_id`; a varredura
-- de schema (`findStorageReleaseViolations`) acusa FK para storage_uploads em outra
-- coluna ou sem o gatilho nos dois eventos.
--
-- Uso pela migration da tabela consumidora:
--   CREATE TRIGGER "<tabela>_release_storage_upload"
--     AFTER DELETE OR UPDATE OF "upload_id" ON "<tabela>"
--     FOR EACH ROW EXECUTE FUNCTION "release_storage_upload"();
CREATE FUNCTION "release_storage_upload"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Não pode ir em WHEN: gatilho com DELETE e UPDATE juntos não cita NEW no WHEN.
  IF TG_OP = 'UPDATE' AND OLD.upload_id IS NOT DISTINCT FROM NEW.upload_id THEN
    RETURN NULL;
  END IF;
  -- `status <> 'deleting'`: não rearma o aluguel/backoff de quem a limpeza já pegou.
  UPDATE public.storage_uploads
     SET status = 'deleting', next_attempt_at = now(), updated_at = now()
   WHERE id = OLD.upload_id AND status <> 'deleting';
  RETURN NULL;
END;
$$;
