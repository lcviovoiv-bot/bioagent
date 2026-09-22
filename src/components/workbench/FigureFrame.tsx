"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { figureScientificAlt, figureUiCaption } from "@/lib/plot/captions";

/**
 * Workbench chrome around a delivered figure.
 * The bitmap is the file bytes (axes, data, scientific title).
 * The product caption is a figcaption sibling, never part of the image.
 */
export function FigureFrame({ name, relPath }: { name: string; relPath: string }) {
  const [src, setSrc] = useState("");
  const caption = figureUiCaption(name);
  const alt = figureScientificAlt(name);

  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;
    const parts = relPath.split(/[/\\]/).map((p) => encodeURIComponent(p)).join("/");
    void fetch(`/api/files/${parts}?inline=1`, { headers: authHeaders() })
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [relPath]);

  if (!src) return null;

  return (
    <figure className="mt-2 overflow-hidden rounded-lg border border-border bg-white">
      {/* The img is only the publication file. Caption stays outside the bitmap. */}
      <img src={src} alt={alt} className="block w-full bg-white" />
      {caption ? (
        <figcaption className="border-t border-border bg-card px-2 py-1 text-[11px] text-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}
