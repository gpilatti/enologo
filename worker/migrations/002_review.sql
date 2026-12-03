-- Revisão do enólogo-chefe (v2.1). Para bases criadas antes desta versão:
--   npx wrangler d1 execute enologo --remote --file=migrations/002_review.sql
ALTER TABLE analyses ADD COLUMN reviews INTEGER NOT NULL DEFAULT 0;
ALTER TABLE analyses ADD COLUMN deepened INTEGER NOT NULL DEFAULT 0;
