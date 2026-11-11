import { apiError, apiJson, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { deploymentSkills, skillList } from "@/lib/api-keys/skills";

export const dynamic = "force-dynamic";

/**
 * WP7-b: `GET /experimental/skills` (SkillList).
 *
 * Returns the deployment's skill catalog in the contract shape. This deployment
 * has none, so the list is empty rather than populated with pipeline SKUs - see
 * src/lib/api-keys/skills.ts.
 */
export async function GET(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;
  return apiJson(skillList(deploymentSkills()));
}
