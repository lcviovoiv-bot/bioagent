import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  assertSameOrigin,
  readJsonObject,
  requireSettingsUser,
  settingsError,
  settingsJson,
  SettingsHttpError,
} from "@/lib/settings/http";
import { readPersonalization, savePersonalization } from "@/lib/settings/personalization";
import { readExtensionPatch } from "../../_lib/preference-extensions";
import { markSwarmModeTried, readSwarmModeTried } from "../../_lib/preference-extensions-store";

export const dynamic = "force-dynamic";

const SNAKE_TO_CAMEL: Record<string, string> = {
  code_lang: "codeLang",
  image_format: "imageFormat",
  reuse_last: "reuseLast",
  auto_review: "autoReview",
  sub_agents: "subAgents",
  improve_experience: "improveExperience",
};

/**
 * `PATCH/PUT /api/users/me/preferences` (write-only; GET -> 405).
 *
 * Delegates personalization fields to `savePersonalization`, handles the
 * `improveExperience` privacy toggle, and applies the `notifications_enabled`
 * and `swarm_mode_tried` preference extensions.
 */
async function handleUpdate(req: Request) {
  try {
    const userId = await requireSettingsUser(req);
    if (userId instanceof NextResponse) return userId;
    assertSameOrigin(req);

    const body = await readJsonObject(req, 32768);
    const { patch: ext, invalid } = readExtensionPatch(body);
    if (invalid.length > 0) {
      throw new SettingsHttpError(400, `invalid_preferences:${invalid.join(",")}`);
    }

    const personalizationInput: Record<string, unknown> = {};
    let improveExperience: boolean | undefined;

    for (const [rawKey, value] of Object.entries(body)) {
      if (rawKey === "notifications_enabled" || rawKey === "swarm_mode_tried") continue;
      const key = SNAKE_TO_CAMEL[rawKey] ?? rawKey;
      if (key === "improveExperience") {
        if (typeof value !== "boolean") {
          throw new SettingsHttpError(400, "invalid_improveExperience");
        }
        improveExperience = value;
        continue;
      }
      personalizationInput[key] = value;
    }

    const hasPersonalization = Object.keys(personalizationInput).length > 0;
    const hasExtension = ext.notifications_enabled !== undefined || ext.swarm_mode_tried !== undefined;
    if (!hasPersonalization && improveExperience === undefined && !hasExtension) {
      throw new SettingsHttpError(400, "empty_preferences_patch");
    }

    const personalization = hasPersonalization
      ? await savePersonalization(userId, personalizationInput)
      : await readPersonalization(userId);

    if (improveExperience !== undefined) {
      await prisma.userPreference.upsert({
        where: { userId },
        create: { userId, improveExperience },
        update: { improveExperience },
      });
    }

    if (ext.swarm_mode_tried === true) {
      await markSwarmModeTried(userId);
    }

    const [prefRow, swarmModeTried] = await Promise.all([
      prisma.userPreference.findUnique({ where: { userId }, select: { improveExperience: true } }),
      readSwarmModeTried(userId),
    ]);

    return settingsJson({
      ...personalization,
      improveExperience: prefRow?.improveExperience ?? true,
      swarm_mode_tried: swarmModeTried,
      ...(ext.notifications_enabled !== undefined
        ? { notifications_enabled: ext.notifications_enabled }
        : {}),
    });
  } catch (error) {
    return settingsError(error);
  }
}

export async function PATCH(req: Request) {
  return handleUpdate(req);
}

export async function PUT(req: Request) {
  return handleUpdate(req);
}
