export function productionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.NODE_ENV === "production" ||
    env.APP_ENV === "production" ||
    env.BIOMNI_ENV === "production" ||
    env.BIOAGENT_ENV === "production"
  );
}
