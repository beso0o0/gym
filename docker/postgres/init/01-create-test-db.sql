-- Runs once, on first initialisation of the postgres volume.
-- Creates the database used by Vitest (TEST_DATABASE_URL must point at it).
CREATE DATABASE gym_test;
