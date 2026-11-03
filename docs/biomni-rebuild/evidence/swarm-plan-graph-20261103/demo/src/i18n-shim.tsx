/**
 * next-intl stand-in for the demo.
 *
 * The real app resolves `taskView.*` from its server-delivered catalogue. Here
 * the same keys come from the captured JSON files plus the handful of
 * pre-existing keys the components still call (todo counter, nested-children
 * label, untitled fallback).
 */
import newKeys from "../../i18n/taskView.swarm.new-keys.json";
import preexisting from "../../i18n/taskView.taskGraph.preexisting.json";

type Values = Record<string, string | number> | undefined;

const EXTRA = {
  untitledTask: "Untitled task",
  childTaskTodos: "{done}/{total} todos",
  startedTasksNested: "{count} nested",
};

const CATALOGUE: Record<string, Record<string, string>> = {
  taskView: { ...EXTRA, ...(preexisting as Record<string, string>), ...(newKeys as Record<string, string>) },
};

/** Handles `{name}` and the one/other plural form used by swarmPlanTaskCount. */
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
