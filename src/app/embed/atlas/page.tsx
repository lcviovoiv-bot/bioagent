"use client";
import { AtlasSurface } from "@/components/workbench/biomni/atlas/AtlasSurface";

export default function AtlasEmbedPage() {
  return (
    <div className="h-screen w-screen overflow-hidden bg-white">
      <AtlasSurface />
    </div>
  );
}
