/** Fixed ids of the demo rows, shared by scripts/seed.ts and the daily refresh (lib/data/demo-refresh.ts). */
export const SEED_USER_IDS = {
  // ...0001 was the old admin@gym.local demo account; it is no longer seeded (an existing row is left alone).
  owner: "10000000-0000-4000-8000-000000000002", // Mona: owner (ADMIN) and coach
  memberNour: "10000000-0000-4000-8000-000000000003",
  memberKarim: "10000000-0000-4000-8000-000000000004",
} as const;

export const SEED_MEMBERSHIP_NOUR_ID = "20000000-0000-4000-8000-000000000001";
