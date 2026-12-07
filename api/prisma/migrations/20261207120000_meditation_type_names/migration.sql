-- Meditation types written the admin list's way. Older seeds saved "breathing", "body_scan" and
-- "stress_relief" while the admin offers "Breathing", "Body Scan" and "Stress Relief", so one type
-- showed as two. Data only: a type that matches a listed one, ignoring case, underscores and extra
-- spaces, takes the listed spelling; any other type is left as it is.
-- Keep the list in step with admin/src/lib/meditationTypes.ts.
UPDATE "meditations" AS m
SET "type" = t.name
FROM (VALUES
  ('Guided'), ('Breathing'), ('Mindfulness'), ('Sleep'), ('Body Scan'), ('Visualization'),
  ('Mantra'), ('Walking'), ('Loving-Kindness'), ('Yoga Nidra'), ('Chakra'), ('Zen'),
  ('Transcendental'), ('Progressive Relaxation'), ('Sound Bath'), ('Gratitude'),
  ('Focus & Productivity'), ('Anxiety Relief'), ('Stress Relief'), ('Morning Energy'), ('Other')
) AS t(name)
WHERE m."type" IS NOT NULL
  AND lower(btrim(regexp_replace(replace(m."type", '_', ' '), '\s+', ' ', 'g'))) = lower(t.name)
  AND m."type" <> t.name;
