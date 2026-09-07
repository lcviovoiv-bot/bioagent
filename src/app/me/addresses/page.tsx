"use client";

import { useEffect, useState } from "react";
import { PhoneShell } from "@/components/mini/PhoneShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

type Addr = {
  id: string;
  label: string;
  receiver: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
  isDefault: boolean;
  hazardNote: string;
};

export default function AddressesPage() {
  const [list, setList] = useState<Addr[]>([]);
  const [form, setForm] = useState({
    label: "新地址",
    receiver: "",
    phone: "",
    province: "上海市",
    city: "上海市",
    district: "",
    detail: "",
    hazardNote: "",
    isDefault: false,
  });

  function load() {
    fetch("/api/addresses")
      .then((r) => r.json())
      .then(setList);
  }
  useEffect(() => {
    load();
  }, []);

  async function save() {
    const res = await fetch("/api/addresses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    if (!res.ok) {
      toast.error("保存失败");
      return;
    }
    toast.success("已保存");
    load();
  }

  return (
    <PhoneShell title="地址管理">
      <div className="space-y-3 p-3 pb-10">
        {list.length === 0 && (
          <p className="rounded-xl bg-white p-6 text-center text-sm text-neutral-500">暂无地址，请在下方添加。</p>
        )}
        {list.map((a) => (
          <div key={a.id} className="rounded-xl bg-white p-4 text-sm">
            <p className="font-medium">
              {a.label} {a.isDefault && <span className="text-[#007aff]">默认</span>}
            </p>
            <p>
              {a.receiver} {a.phone}
            </p>
            <p className="text-neutral-500">
              {a.province}
              {a.city}
              {a.district}
              {a.detail}
            </p>
            {a.hazardNote && <p className="text-xs text-amber-700">危化：{a.hazardNote}</p>}
          </div>
        ))}
        <div className="space-y-2 rounded-xl bg-white p-4">
          <p className="font-medium">新增地址</p>
          <Label>收件人</Label>
          <Input value={form.receiver} onChange={(e) => setForm({ ...form, receiver: e.target.value })} />
          <Label>电话</Label>
          <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Label>区</Label>
          <Input value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} />
          <Label>详细地址</Label>
          <Input value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} />
          <Label>危化/冷链备注</Label>
          <Input value={form.hazardNote} onChange={(e) => setForm({ ...form, hazardNote: e.target.value })} />
          <Button className="pressable rounded-full bg-[#007aff]" onClick={save}>
            保存
          </Button>
        </div>
      </div>
    </PhoneShell>
  );
}
