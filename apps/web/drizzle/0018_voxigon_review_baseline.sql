ALTER TABLE "site_reviews" ADD COLUMN "baseline_recorded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- 復元の承認（0017 から）は依頼の時の配信中の公開版を記録している。公開の承認は基準の記録がないため false のまま（公開には使えない）
UPDATE "site_reviews" SET "baseline_recorded" = true WHERE "kind" = 'restore';
