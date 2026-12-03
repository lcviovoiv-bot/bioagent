import React, { type ReactNode } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

/**
 * Render a client component that calls `useRouter()` outside a real app router.
 *
 * `renderToStaticMarkup` has no router context, and `useRouter()` asserts one is
 * mounted, so a component that navigates on success cannot be rendered in a unit
 * test as-is. The stub records nothing: a test that needs to observe navigation
 * should pass its own handlers instead.
 */
const stubRouter = {
  push: () => undefined,
  replace: () => undefined,
  back: () => undefined,
  forward: () => undefined,
  refresh: () => undefined,
  prefetch: () => undefined,
  hmrRefresh: () => undefined,
};

export function withAppRouter(node: ReactNode) {
  return <AppRouterContext.Provider value={stubRouter as never}>{node}</AppRouterContext.Provider>;
}
