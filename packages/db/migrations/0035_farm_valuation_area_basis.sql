ALTER TABLE "farms" ADD COLUMN "valuation_area_basis" text;--> statement-breakpoint
ALTER TABLE "farms" ADD CONSTRAINT "farms_valuation_area_basis_check" CHECK ("farms"."valuation_area_basis" in ('total', 'usable'));--> statement-breakpoint
-- Escrito à mão: a avaliação em sacas que já existia vale sobre a área total,
-- o padrão da ficha. Fora do modo sacas a base fica nula. Sem `CHECK` cruzado
-- com o modo: o release anterior grava o preço sem conhecer a coluna. Não passa
-- pelo wrapper de auditoria.
--
-- A tabela está sob RLS forçada, que vale também para o `crm_owner`: a empresa
-- ativa é aplicada a cada volta do laço. Reexecutável: só alcança base nula.
DO $$
DECLARE
	tenant record;
BEGIN
	FOR tenant IN SELECT "id" FROM "tenants" LOOP
		PERFORM set_config('app.tenant_id', tenant."id"::text, true);

		UPDATE "farms" SET "valuation_area_basis" = 'total'
		WHERE "tenant_id" = tenant."id"
			AND "pricing_mode" = 'bags'
			AND "valuation_area_basis" IS NULL;
	END LOOP;

	PERFORM set_config('app.tenant_id', '', true);
END $$;
