import { redirect } from "next/navigation";

/** Bookmarks to /register open the homepage registration panel. */
export default function RegisterPage() {
  redirect("/?panel=register#register");
}
