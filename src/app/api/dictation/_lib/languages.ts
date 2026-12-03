/**
 * A08 — 听写语言偏好（用户级，非组织策略）
 *
 * INV-07 §2 E2-4：上游 `GET/PUT /v2/dictation/languages` 的 hook 挂在用户设置面板，
 * queryKey 无 `org_id`，`chosen:boolean` 表示"用户是否显式选过"。
 * 因此这里按 **userId** 存，而不是按组织。
 */
import {
  DICTATION_DEFAULT_LANGUAGES,
  DICTATION_LANGUAGE_CATALOG,
  normalizeLanguages,
  type DictationLanguagesResponse,
} from "./contract";
import { hashedKey, readStateJson, writeStateJson } from "@/app/api/account/_lib/server-store";

type StoredLanguages = { languages: string[]; chosen: boolean; updatedAt: string };

const DIR = ["dictation-languages"];

function shape(languages: string[], chosen: boolean): DictationLanguagesResponse {
  return {
    available: [...DICTATION_LANGUAGE_CATALOG.available],
    single_only: [...DICTATION_LANGUAGE_CATALOG.singleOnly],
    max_languages: DICTATION_LANGUAGE_CATALOG.maxLanguages,
    languages,
    chosen,
  };
}

export async function readDictationLanguages(userId: string): Promise<DictationLanguagesResponse> {
  const stored = await readStateJson<StoredLanguages>([...DIR, `${hashedKey(userId)}.json`]);
  if (!stored || !Array.isArray(stored.languages) || stored.languages.length === 0) {
    return shape([...DICTATION_DEFAULT_LANGUAGES], false);
  }
  // 目录随版本更新可能收窄：读时再归一化一次，保证返回的一定是当前可选集合。
  return shape(normalizeLanguages(stored.languages), stored.chosen === true);
}

export async function writeDictationLanguages(
  userId: string,
  requested: readonly string[],
): Promise<DictationLanguagesResponse> {
  const languages = normalizeLanguages(requested);
  await writeStateJson([...DIR, `${hashedKey(userId)}.json`], {
    languages,
    chosen: true,
    updatedAt: new Date().toISOString(),
  } satisfies StoredLanguages);
  return shape(languages, true);
}

/** 供 `POST /api/dictation/sessions` 取"第一条语言"当 AWS `language-code`。 */
export async function primaryDictationLanguage(userId: string): Promise<string[]> {
  const { languages } = await readDictationLanguages(userId);
  return languages;
}
