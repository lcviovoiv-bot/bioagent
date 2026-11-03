import Link from "next/link";
import { COMPANY_NAME, ICP_BEIAN, ICP_BEIAN_URL } from "@/lib/geo/facts";
import { BrandLogo } from "@/components/brand/brand-mark";
import { SettingsButton } from "@/components/settings/settings-sheet";

/** A quiet scientific backdrop for the standalone account pages. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main style={{ colorScheme: "light", "--primary": "hsl(161 93% 30%)", "--primary-foreground": "hsl(0 0% 100%)", "--link": "hsl(161 90% 26%)", "--link-hover": "hsl(161 92% 20%)", "--accent-hover": "hsl(152 44% 84%)" } as React.CSSProperties} className="relative isolate flex min-h-screen flex-col overflow-hidden bg-background text-foreground">
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 h-full w-full opacity-[0.36]" preserveAspectRatio="xMidYMid slice" viewBox="0 0 1440 900" fill="none">
        <g stroke="#9b9a79" strokeWidth="1.3">
          <path d="M-30 550 C120 525 120 350 280 300 M84 510 L24 455 M124 480 L102 394 M157 431 L225 446 M205 372 L250 390 M215 352 L205 275" />
          <path d="M1150 -20 C1190 140 1280 178 1470 225 M1192 85 L1260 38 M1217 132 L1170 195 M1280 178 L1310 108 M1350 200 L1390 148" />
          <circle cx="280" cy="300" r="6" /><circle cx="24" cy="455" r="5" /><circle cx="102" cy="394" r="5" /><circle cx="225" cy="446" r="5" /><circle cx="250" cy="390" r="5" /><circle cx="205" cy="275" r="5" />
          <circle cx="1260" cy="38" r="5" /><circle cx="1170" cy="195" r="5" /><circle cx="1310" cy="108" r="5" /><circle cx="1390" cy="148" r="5" />
        </g>
        <g stroke="#a9b9b7" strokeWidth="1.2" opacity=".8">
          <path d="M1000 740 C1080 650 1200 820 1280 730 S1440 700 1510 760 M1000 785 C1080 695 1200 865 1280 775 S1440 745 1510 805" />
          <path d="M1025 720 L1055 765 M1070 716 L1090 766 M1115 733 L1130 785 M1160 755 L1170 806 M1205 772 L1214 821 M1250 760 L1270 804 M1300 713 L1330 757 M1350 697 L1370 743 M1400 705 L1415 752" />
        </g>
      </svg>
      <div className="absolute right-4 top-4 z-10 sm:right-6"><SettingsButton className="text-sm" /></div>
      <div className="mx-auto flex w-full max-w-[488px] flex-1 flex-col justify-center px-5 py-12 sm:px-6">
        <Link href="/" aria-label="BioAgent 首页" className="mb-7 inline-flex self-center"><BrandLogo size={38} wordmarkClassName="text-[29px]" /></Link>
        {children}
        <footer className="mt-7 text-center text-xs leading-6 text-muted-foreground">
          <Link href="/docs" className="hover:underline">文档中心</Link><span className="mx-2">·</span><Link href="/about" className="hover:underline">关于我们</Link><span className="mx-2">·</span><Link href="/pricing" className="hover:underline">计费说明</Link><br />
          <Link href="/terms" className="hover:underline">服务条款</Link> 和 <Link href="/privacy" className="hover:underline">隐私政策</Link>
          <span className="mx-2">·</span><a href="mailto:bioagent@mail.grokbot.com" className="hover:underline">联系我们</a>
          <p className="mt-2">{COMPANY_NAME}</p>
          <a href={ICP_BEIAN_URL} target="_blank" rel="noreferrer" className="hover:underline">{ICP_BEIAN}</a>
        </footer>
      </div>
    </main>
  );
}
