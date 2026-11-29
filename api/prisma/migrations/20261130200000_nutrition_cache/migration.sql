-- USDA lookups for the AI plan generator, kept between restarts.
CREATE TABLE "nutrition_cache" (
    "query" VARCHAR(200) NOT NULL,
    "per_100g" JSONB,
    "fetched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "nutrition_cache_pkey" PRIMARY KEY ("query")
);
