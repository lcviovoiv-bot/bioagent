"use client";

import { useRef, useState } from "react";
import { Editor } from "ketcher-react";
import type { Ketcher } from "ketcher-core";
import { StandaloneStructServiceProvider } from "ketcher-standalone";
import initRDKit from "@rdkit/rdkit";
import "ketcher-react/dist/index.css";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

const provider = new StandaloneStructServiceProvider();
const buttons = {
  recognize: { hidden: true }, miew: { hidden: true }, help: { hidden: true },
  about: { hidden: true }, fullscreen: { hidden: true },
};
let chemistry: ReturnType<typeof initRDKit> | undefined;
function loadChemistry() {
  return chemistry ??= initRDKit({
    locateFile: () => new URL("@rdkit/rdkit/RDKit_minimal.wasm", import.meta.url).href,
  }).catch(error => { chemistry = undefined; throw error; });
}

export default function MoleculeDialog({ english, onAdd, onCancel }: {
  english: boolean;
  onAdd: (file: File) => Promise<boolean>;
  onCancel: () => void;
}) {
  const editor = useRef<Ketcher | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function add() {
    if (!editor.current || saving) return;
    setSaving(true);
    setError("");
    try {
      const molfile = await editor.current.getMolfile("v2000");
      const molecule = (await loadChemistry()).get_mol(molfile, JSON.stringify({ removeHs: true }));
      let smiles: string;
      try {
        if (!molecule?.is_valid() || !molecule.get_num_atoms()) {
          setError(english ? "Draw a valid structure first." : "请先绘制有效的分子结构。");
          return;
        }
        if (molecule.has_coords() !== 2) molecule.set_new_coords();
        smiles = molecule.get_smiles();
      } finally {
        molecule?.delete();
      }
      const name = "molecule-" + crypto.randomUUID().slice(0, 8) + ".smi";
      const file = new File([smiles + "\n"], name, { type: "chemical/x-daylight-smiles" });
      if (await onAdd(file)) onCancel();
      else setError(english ? "Upload failed. Try again." : "附件上传失败，请重试。");
    } catch {
      setError(english ? "The molecule wasn't saved. Try again." : "分子未保存，请重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="flex h-[min(820px,88vh)] w-[min(1280px,92vw)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <header className="flex items-center justify-between gap-2 border-b px-5 py-3">
          <DialogTitle>{english ? "Draw molecule" : "绘制分子"}</DialogTitle>
          <DialogDescription className="sr-only">{english ? "Draw a structure to attach to your message" : "绘制结构并作为消息附件添加"}</DialogDescription>
          <div className="flex items-center gap-2">
            {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
            <Button variant="outline" disabled={saving} onClick={onCancel}>{english ? "Cancel" : "取消"}</Button>
            <Button disabled={!ready || saving} onClick={add}>{english ? "Add" : "添加"}</Button>
          </div>
        </header>
        <div className="min-h-0 flex-1">
          <Editor staticResourcesUrl="" structServiceProvider={provider} buttons={buttons}
            disableMacromoleculesEditor errorHandler={message => setError(String(message))}
            onInit={instance => { editor.current = instance; setReady(true); }} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
