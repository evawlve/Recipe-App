-- s481 B1b-NULLABLE (Diego 2026-12-06, "yes to db migration"): FatSecret is ids only.
-- The cache validator stops storing a FatSecret record's billed grams and kcal, so both
-- columns may be empty. DROP NOT NULL only: catalog-only on PG 16, no rewrite, no scan,
-- no data change (existing rows keep their numbers until Diego's word on stored content).
-- Never re-add NOT NULL: SET NOT NULL fails once any fs_ row holds a null.
-- lock_timeout fails fast instead of queueing the validator's writes behind a long reader.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "MappingValidationVerdict" ALTER COLUMN "billedGrams" DROP NOT NULL,
ALTER COLUMN "billedKcal" DROP NOT NULL;
