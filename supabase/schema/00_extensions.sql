-- ============================================================================
-- HADARNI — CLEAN REBUILD SCHEMA
-- Step 00: Extensions
-- Execution order: Run 00 -> 01 -> 02 -> 03 -> 04
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;
