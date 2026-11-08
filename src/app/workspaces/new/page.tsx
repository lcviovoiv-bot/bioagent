"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CreditCard, Users } from "lucide-react";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";

type Billing = "monthly" | "annual";

export default function NewWorkspacePage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [billing, setBilling] = useState<Billing>("monthly");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ name: name.trim() }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to create team workspace");
        return;
      }
      router.push("/workbench");
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BioAgentShell activeRail="projects">
      <div className="h-full overflow-y-auto bg-background">
        <div className="mx-auto w-full max-w-[1120px] px-6 py-8">
          <button type="button" onClick={() => router.back()} className="mb-5 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="text-3xl font-semibold tracking-tight">Create Team</h1>
          <p className="mt-2 text-sm text-muted-foreground">Start a paid team workspace with billing scoped to the workspace.</p>

          <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <section className="rounded-2xl border border-border bg-background p-6">
              <h2 className="text-xl font-semibold">Team details</h2>
              <p className="mt-1 text-sm text-muted-foreground">Create a new team workspace.</p>

              <label htmlFor="team-name" className="mt-7 block text-sm font-medium">Team name</label>
              <input
                id="team-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Acme Lab"
                className="mt-2 h-12 w-full rounded-lg border border-input bg-background px-4 text-sm outline-none transition-colors focus:border-[#c7d24a] focus:ring-2 focus:ring-[#e8ef9b]"
              />

              <p className="mt-6 text-sm font-medium">Billing</p>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setBilling("monthly")}
                  className={cn(
                    "relative rounded-xl border p-4 text-left transition-colors",
                    billing === "monthly" ? "border-[#c7d24a] bg-[#fbfce8] ring-1 ring-[#c7d24a]" : "border-border hover:bg-muted/40",
                  )}
                >
                  <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide">
                    <span className={cn("flex h-4 w-4 items-center justify-center rounded-full border", billing === "monthly" ? "border-[#3b4a12]" : "border-muted-foreground")}>
                      {billing === "monthly" ? <span className="h-2 w-2 rounded-full bg-[#3b4a12]" /> : null}
                    </span>
                    Monthly
                  </span>
                  <span className="mt-3 block text-2xl font-semibold">$100 <span className="text-sm font-normal text-muted-foreground">/seat/mo</span></span>
                  <span className="mt-1 block text-xs text-muted-foreground">Billed monthly</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBilling("annual")}
                  className={cn(
                    "relative rounded-xl border p-4 text-left transition-colors",
                    billing === "annual" ? "border-[#c7d24a] bg-[#fbfce8] ring-1 ring-[#c7d24a]" : "border-border hover:bg-muted/40",
                  )}
                >
                  <span className="absolute right-3 top-3 rounded-full bg-[#e9ef85] px-2 py-0.5 text-[10px] font-medium">Best value</span>
                  <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide">
                    <span className={cn("flex h-4 w-4 items-center justify-center rounded-full border", billing === "annual" ? "border-[#3b4a12]" : "border-muted-foreground")}>
                      {billing === "annual" ? <span className="h-2 w-2 rounded-full bg-[#3b4a12]" /> : null}
                    </span>
                    Annual
                  </span>
                  <span className="mt-3 block text-2xl font-semibold">$83.34 <span className="text-sm font-normal text-muted-foreground">/seat/mo</span></span>
                  <span className="mt-1 block text-xs text-muted-foreground">$1,000/seat/year · 2 months free</span>
                </button>
              </div>

              <p className="mt-5 text-sm">Have a coupon code?</p>
              <input
                placeholder="Coupon code"
                className="mt-2 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-[#c7d24a]"
              />

              {error ? <p className="mt-4 text-sm text-destructive">{error}</p> : null}
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={!name.trim() || busy}
                  onClick={() => void submit()}
                  className="h-11 rounded-md bg-[#f3f59a] px-5 text-sm font-medium text-[#3c4418] hover:bg-[#e9ee77] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? "Creating…" : "Continue to payment"}
                </button>
                <button type="button" onClick={() => router.back()} className="h-11 rounded-md border border-border px-5 text-sm font-medium hover:bg-muted">
                  Cancel
                </button>
              </div>
            </section>

            <aside className="rounded-2xl border border-border bg-background p-6">
              <h2 className="text-xl font-semibold">What's included</h2>
              <ul className="mt-6 space-y-5 text-sm">
                <li className="flex gap-3"><CreditCard className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" /><span><strong className="block font-semibold">$100/month per standard seat</strong><span className="text-muted-foreground">Full Pro tier access for all team members.</span></span></li>
                <li className="flex gap-3"><Check className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" /><span><strong className="block font-semibold">$50/month per academic seat</strong><span className="text-muted-foreground">Discounted pricing for eligible academic emails.</span></span></li>
                <li className="flex gap-3"><Users className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" /><span><strong className="block font-semibold">Invite team members after creation</strong><span className="text-muted-foreground">Add and manage members from the Team Settings page.</span></span></li>
              </ul>
            </aside>
          </div>
        </div>
      </div>
    </BioAgentShell>
  );
}
