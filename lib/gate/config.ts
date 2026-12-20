import "server-only";
import { env } from "@/lib/env";
import type { GateSecrets } from "./token";

export const gateSecrets: GateSecrets = {
  current: env.GATE_TOKEN_SECRET,
  previous: env.GATE_TOKEN_SECRET_PREVIOUS,
  previousUntil: env.GATE_TOKEN_SECRET_PREVIOUS_UNTIL,
};

export const gateCooldownSeconds: number = env.GATE_COOLDOWN_SECONDS;
export const gateTrustedProxyHops: number = env.GATE_TRUSTED_PROXY_HOPS;
