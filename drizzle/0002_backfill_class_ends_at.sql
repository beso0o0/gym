-- Custom SQL migration file, put your code below! --
-- Backfill: classes created before ends_at existed are assumed to last 60 minutes.
-- Non-destructive: only fills NULLs; 0003 then adds NOT NULL and the CHECK.
UPDATE "gym_classes" SET "ends_at" = "starts_at" + interval '60 minutes' WHERE "ends_at" IS NULL;
