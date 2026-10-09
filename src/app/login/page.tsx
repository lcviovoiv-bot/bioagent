import { redirect } from "next/navigation";

type LoginSearch = {
  mode?: string | string[];
};

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Bookmarks to /login open the homepage sign-in panel. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<LoginSearch>;
}) {
  const params = await searchParams;
  const mode = first(params.mode) === "sms" ? "sms" : "password";
  const query = mode === "sms" ? "panel=login&mode=sms" : "panel=login";
  redirect(`/?${query}#login`);
}
