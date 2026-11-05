"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  FlaskConical,
  LayoutDashboard,
  Paperclip,
  Search,
  Send,
  Shuffle,
  Sparkles,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { ComposerAddMenu } from "@/components/workbench/ComposerAddMenu";
import { AGENT_SELF_INTRO } from "@/lib/brand";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";

/* 澶嶅埢 /new锛氳惤鍦伴〉 鈥斺€?闂€?+ 澶ц緭鍏ュ崱 + BioAgent 搴旂敤 + Explore capabilities */

const APPS = [
  { id: "mjff", label: "MJFF T2T Parkinson's Atlas" },
  { id: "target-atlas", label: "Target Atlas (beta)" },
];

const CAPABILITIES = [
  {
    id: "survival-and-clinical-outcomes",
    tag: "澶氱粍瀛?,
    title: "鐢熷瓨鍒嗘瀽涓庝复搴婄粨灞€",
    desc: "Kaplan鈥揗eier 鐢熷瓨鏇茬嚎銆丆ox 鍥炲綊涓庨闄╁垎灞傘€?,
    kind: "鎶€鑳?,
  },
  {
    id: "tissue-expression-specificity-safety",
    tag: "鑽墿鍙戠幇",
    title: "缁勭粐琛ㄨ揪鐗瑰紓鎬т笌瀹夊叏鎬?,
    desc: "鍩轰簬 GTEx / HPA 鐨勮法缁勭粐琛ㄨ揪锛岃瘎浼伴澏鐐圭壒寮傛€т笌鍦ㄩ澏瀹夊叏鎬с€?,
    kind: "鎶€鑳?,
  },
  {
    id: "target-prioritization",
    tag: "鑽墿鍙戠幇",
    title: "闈剁偣浼樺厛绾ф帓搴忥紙scRNA-seq锛?,
    desc: "缁撳悎閬椾紶璇佹嵁鐨勭鍒扮鐤剧梾鍒嗘瀽锛岀敤浜庣瓫閫変紭鍏堥澏鐐广€?,
    kind: "鎶€鑳?,
  },
];

export function NewTaskView({ nickname }: { nickname?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [autoMode, setAutoMode] = useState(true);
  const [sending, setSending] = useState(false);
  const [query, setQuery] = useState("");
  const [appRowOpen, setAppRowOpen] = useState(true);
  const [capOpen, setCapOpen] = useState(true);
  const [capSeed, setCapSeed] = useState(0);
  const [nick, setNick] = useState(nickname || "");
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  /** 闄勪欢娓呭崟锛堛€?銆嶈彍鍗曚笌鏂囦欢閫夋嫨鍣ㄧ敱 ComposerAddMenu 鎻愪緵锛?*/
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);

  useEffect(() => {
    if (nickname) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { headers: authHeaders() });
        if (!res.ok) return;
        const me = await res.json();
        if (alive) setNick(me?.user?.nickname ?? "");
      } catch {
        /* 鏄电О鍙栦笉鍒板氨鐢ㄩ粯璁ょО鍛?*/
      }
    })();
    return () => {
      alive = false;
    };
  }, [nickname]);

  const name = (nick || "").trim() || "C";
  const greeting = `浣犲ソ锛?{name}`;

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(96, Math.min(260, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  const addAttachedFiles = useCallback((names: string[]) => {
    const clean = names.map((n) => n.trim()).filter(Boolean);
    if (!clean.length) return;
    setAttachedFiles((prev) => [...new Set([...prev, ...clean])]);
    requestAnimationFrame(() => areaRef.current?.focus());
  }, []);

  const goTo = useCallback(
    (href: string) => {
      router.push(href);
    },
    [router],
  );

  const send = useCallback(async () => {
    const typed = value.trim();
    if (!typed || sending) return;
    const q = [
      attachedFiles.length ? `[宸蹭笂浼犳枃浠禲 ${attachedFiles.join("銆?)}` : "",
      typed,
    ].filter(Boolean).join("\n");
    setSending(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (data?.conversationId) {
        setAttachedFiles([]);
        router.push(`/workbench/t/${encodeURIComponent(data.conversationId)}`);
        return;
      }
      setAttachedFiles([]);
      router.push("/workbench");
    } catch {
      setSending(false);
    }
  }, [attachedFiles, router, sending, value]);

  const filtered = CAPABILITIES.filter((c) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      c.title.toLowerCase().includes(q) ||
      c.desc.toLowerCase().includes(q) ||
      c.tag.toLowerCase().includes(q)
    );
  });
  const rotated = capSeed === 0 ? filtered : [...filtered].sort(() => Math.random() - 0.5);

  return (
    <div className="flex h-full flex-col">
      {/* 闈㈠寘灞戝崰浣嶏紙瀹炴祴 opacity-0锛岃瑙変笂涓嶅嚭鐜帮級 */}
      <div className="pointer-events-none flex flex-shrink-0 items-center gap-2 px-4 pb-4 pt-5 opacity-0">
        <span className="text-xl font-normal">蹇€熶换鍔?/span>
      </div>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-y-auto px-6">
          <div className="mx-auto w-full max-w-3xl space-y-4 pt-[5vh]">
            {/* 闂€?*/}
            <div className="text-left">
              <div className="mb-2 flex items-center gap-3">
                <BrandMark size={30} />
                <h1 className="text-3xl font-bold">{greeting}</h1>
              </div>
              <p className="mb-3 text-base text-muted-foreground">
                {AGENT_SELF_INTRO}
              </p>
            </div>

            {/* 杈撳叆鍗?*/}
            <div className="relative overflow-visible rounded-2xl border border-border bg-background shadow-lg">
              {attachedFiles.length ? (
                <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                  {attachedFiles.map((name) => (
                    <span
                      key={name}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-200"
                    >
                      <Paperclip className="h-3 w-3 shrink-0" />
                      <span className="truncate" title={name}>{name}</span>
                      <button
                        type="button"
                        aria-label={`绉婚櫎 ${name}`}
                        onClick={() => setAttachedFiles((prev) => prev.filter((n) => n !== name))}
                        className="ml-0.5 rounded-full p-0.5 hover:bg-sky-100 dark:hover:bg-sky-900/60"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="relative w-full">
                {!value && (
                  <div className="pointer-events-none absolute left-4 top-4 text-base text-muted-foreground">
                    浠婂ぉ鎴戣兘甯偍澶勭悊浠€涔堢敓鐗╁尰瀛︿换鍔★紵
                  </div>
                )}
                <textarea
                  ref={areaRef}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  className="w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-4 pb-2 pt-4 text-base leading-normal outline-none"
                  style={{ minHeight: 96 }}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-3 pb-3">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <ComposerAddMenu
                    onAttachFiles={addAttachedFiles}
                    onNavigate={goTo}
                    size="sm"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoMode}
                      aria-label="鑷姩"
                      onClick={() => setAutoMode((v) => !v)}
                      className={cn(
                        "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors",
                        autoMode ? "bg-primary" : "bg-input",
                      )}
                    >
                      <span
                        className={cn(
                          "pointer-events-none block h-3 w-3 rounded-full bg-background shadow-sm transition-transform",
                          autoMode ? "translate-x-3" : "translate-x-0",
                        )}
                      />
                    </button>
                    <span className="text-sm text-muted-foreground">鑷姩</span>
                    <span
                      title="鑷姩鍥炵瓟婢勬竻闂骞舵壒鍑嗚鍒掑鏍搞€?
                      className="inline-flex h-4 w-4 cursor-pointer items-center justify-center text-muted-foreground/70 hover:text-muted-foreground"
                    >
                      <CircleHelp className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    className="flex h-7 items-center gap-1 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <span className="truncate">鏍囧噯</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </button>
                  <button
                    type="button"
                    aria-label="鍙戦€?
                    disabled={sending || !value.trim()}
                    onClick={() => void send()}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Send className="h-4 w-4 stroke-[3]" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button type="button" className="text-xs text-muted-foreground">
                鎴戝湪
                <span className="text-foreground underline decoration-dotted underline-offset-4">
                  鑷姩鎵╁睍鐨勬満鍣?
                </span>
                涓婅繍琛屾偍鐨勫垎鏋愩€?
              </button>
            </div>

            {/* BioAgent 搴旂敤 */}
            <section className="space-y-2.5">
              <div className="flex min-h-8 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAppRowOpen((v) => !v)}
                  className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", !appRowOpen && "-rotate-90")}
                  />
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  BioAgent 搴旂敤
                </button>
              </div>

              {appRowOpen && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {APPS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      aria-label={a.label}
                      onClick={() => router.push(`/workbench/apps/${a.id}`)}
                      className="flex items-center gap-2.5 rounded-lg border border-border/50 bg-background px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
                    >
                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md bg-muted">
                        <LayoutDashboard className="h-[15px] w-[15px] text-muted-foreground" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-semibold text-foreground">
                          {a.label}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Explore capabilities */}
            <div className="space-y-3 pt-2">
              <div className="flex min-h-8 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCapOpen((v) => !v)}
                  className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", !capOpen && "-rotate-90")}
                  />
                  鎺㈢储 BioAgent 鑳藉姏
                </button>
                <div className="relative ml-auto w-full max-w-[180px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="鎼滅储鈥?
                    aria-label="鎼滅储鍔熻兘"
                    className="w-full rounded-full border border-border/60 bg-background py-1.5 pl-8 pr-7 text-xs outline-none transition-colors focus:border-border"
                  />
                </div>
                <button
                  type="button"
                  aria-label="闅忔満"
                  onClick={() => setCapSeed((n) => n + 1)}
                  className="flex h-7 w-7 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                </button>
              </div>

              {capOpen && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {rotated.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="group flex min-h-[112px] flex-col gap-1.5 rounded-lg border border-border/50 bg-background p-3.5 text-left transition-colors hover:bg-muted/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                            {c.tag}
                          </span>
                        </div>
                        <span className="line-clamp-2 text-sm font-semibold leading-tight">
                          {c.title}
                        </span>
                        <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                          {c.desc}
                        </p>
                        <div className="mt-auto flex h-5 items-center justify-between gap-2">
                          <span className="flex items-center gap-1 text-xs font-medium text-foreground">
                            寮€濮?
                            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
                          </span>
                          <span className="inline-flex max-w-[55%] flex-none items-center gap-1 rounded-full border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            <FlaskConical className="h-2.5 w-2.5 flex-none" />
                            <span className="truncate">{c.kind}</span>
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => router.push("/capabilities")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      娴忚鍏ㄩ儴鑳藉姏
                      <span>鈫?/span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
