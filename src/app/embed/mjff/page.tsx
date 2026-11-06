"use client";
import { MjffSurface } from "@/components/workbench/biomni/atlas/MjffSurface";

export default function MjffEmbedPage() {
  return (
    <div className="h-screen w-screen overflow-hidden bg-white">
      <MjffSurface />
    </div>
  );
}
