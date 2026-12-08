ALTER TABLE "users" ADD COLUMN "ui_locale" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_ui_locale_check" CHECK ("ui_locale" IS NULL OR "ui_locale" IN ('ja', 'en', 'ko'));--> statement-breakpoint
-- 既存の利用者は今の日本語の表示を保つ（新しい利用者は未選択＝ブラウザの言語に従う）
UPDATE "users" SET "ui_locale" = 'ja' WHERE "ui_locale" IS NULL;
