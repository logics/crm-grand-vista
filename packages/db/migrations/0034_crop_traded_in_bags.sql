ALTER TABLE "crops" ADD COLUMN "traded_in_bags" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "crops" ADD COLUMN "bag_weight_kg" numeric(6, 2) DEFAULT '60' NOT NULL;--> statement-breakpoint
ALTER TABLE "crops" ADD CONSTRAINT "crops_bag_weight_kg_check" CHECK ("crops"."bag_weight_kg" > 0);--> statement-breakpoint
-- Escrito à mão: nas empresas que já existiam, as culturas da semente que não se
-- negociam em saca nascem desmarcadas. As novas já vêm assim do
-- `tenant:provision` (`TENANT_SEED`, de `@crm/shared`). Cultura que a empresa
-- criou fica marcada, o default da coluna. Não passa pelo wrapper de auditoria.
--
-- As tabelas estão sob RLS forçada, que vale também para o `crm_owner`: a
-- empresa ativa é aplicada a cada volta do laço. O nome é comparado sem caixa nem
-- acento, a chave do índice único. Reexecutável: a segunda passada grava o mesmo.
DO $$
DECLARE
	tenant record;
BEGIN
	FOR tenant IN SELECT "id" FROM "tenants" LOOP
		PERFORM set_config('app.tenant_id', tenant."id"::text, true);

		UPDATE "crops" SET "traded_in_bags" = false
		WHERE "tenant_id" = tenant."id"
			AND normalize_text("name") IN (
				normalize_text('Pecuária'),
				normalize_text('Cana-de-açúcar'),
				normalize_text('Algodão')
			);
	END LOOP;

	PERFORM set_config('app.tenant_id', '', true);
END $$;
