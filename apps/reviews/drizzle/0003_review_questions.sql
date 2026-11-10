ALTER TABLE "reviews" RENAME COLUMN "engagement" TO "interactivity";--> statement-breakpoint
ALTER TABLE "reviews" DROP COLUMN "problems";--> statement-breakpoint
ALTER TABLE "reviews" DROP COLUMN "preparation";
