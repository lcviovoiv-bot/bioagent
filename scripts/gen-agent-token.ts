#!/usr/bin/env npx tsx
/**
 * Generates a random agent bearer token and prints the .env block to use on
 * both the control plane and the HPC agent. Idempotent: prints a fresh token.
 */
import { randomBytes } from "node:crypto";

const token = randomBytes(32).toString("hex");
console.log("BIOGENIUS_AGENT_TOKEN=" + token);
