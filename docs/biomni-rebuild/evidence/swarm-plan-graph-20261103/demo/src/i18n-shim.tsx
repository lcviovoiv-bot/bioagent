/**
 * next-intl stand-in for the demo.
 *
 * The real app resolves `taskView.*` from its server-delivered catalogue. Here
 * the same keys come from three captured files:
 *
 *   taskView.swarm.new-keys.json        the 31 keys this delta added
 *   taskView.taskGraph.preexisting.json the 4 keys the old graph already used
 *   taskView.borrowed-by-swarm.json     the 6 older keys the new UI reuses
 *
 * The third file matters: porting only the "new" 31 keys leaves the node cards
 * rendering raw key names, because they call `untitledTask`, `childTaskTodos`
 * and `startedTasksNested` — all of which predate this release.
 */
import borrowed from "../../i18n/taskView.borrowed-by-swarm.json";
import newKeys from "../../i18n/taskView.swarm.new-keys.json";
import preexisting from "../../i18n/taskView.taskGraph.preexisting.json";

type Values = Record<string, string | number> | undefined;

const CATALOGUE: Record<string, Record<string, string>> = {
  taskView: {
    ...(borrowed as Record<string, string>),
    ...(preexisting as Record<string, string>),
    ...(newKeys as Record<string, string>),
  },
};

/** Handles `{name}` and the `{n, plural, one {…} other {…}}` form. */
function format(template: string, values?: Values): string {
  let out = template.replace(
    /\{(\w+),\s*plural,\s*one \{([^}]*)\}\s*other \{([^}]*)\}\}/g,
    (_match, key: string, one: string, other: string) => {
      const n = Number(values?.[key] ?? 0);
      return (n === 1 ? one : other).replace(/#/g, String(n));
    },
  );
  out = out.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = values?.[key];
    return value === undefined ? `{${key}}` : String(value);
  });
  return out;
}

export function useTranslations(namespace: string) {
  const table = CATALOGUE[namespace] ?? {};
  return (key: string, values?: Values): string => {
    const template = table[key];
    if (template === undefined) {
      console.warn(`[i18n-shim] missing key ${namespace}.${key}`);
      return key;
    }
    return format(template, values);
  };
}

/** Exposed so the verification script can assert full key coverage. */
export const CATALOGUE_KEYS = CATALOGUE;
