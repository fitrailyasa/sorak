"use client";

import { useEffect, useState } from "react";

import { IconButton, Notice } from "@/app/(admin)/admin/chrome";
import { CheckIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RequiredLabel } from "@/components/required-mark";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";
import { emailOk, passwordOk, phoneOk, textLen } from "@/lib/checks";
import type { PersonView } from "@/lib/types";

type Me = { person: PersonView | null; impersonating?: boolean };

export default function ProfilePage() {
  const [form, setForm] = useState({ displayName: "", email: "", phone: "", password: "" });
  const [impersonating, setImpersonating] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const ready = textLen(form.displayName, 1, 80) && emailOk(form.email) && phoneOk(form.phone) && (form.password === "" || passwordOk(form.password));

  useEffect(() => {
    api<Me>("/api/me")
      .then((body) => {
        if (!body.person) return;
        setForm({ displayName: body.person.displayName, email: body.person.email ?? "", phone: body.person.phone, password: "" });
        setImpersonating(Boolean(body.impersonating));
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, []);

  async function save() {
    setError("");
    setSaved(false);
    try {
      const body = await api<{ person: PersonView }>("/api/me", { method: "PATCH", body: JSON.stringify(form) });
      setForm({ displayName: body.person.displayName, email: body.person.email ?? "", phone: body.person.phone, password: "" });
      window.dispatchEvent(new CustomEvent("profile-changed", { detail: body.person.displayName || body.person.email || "Admin" }));
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Profile</CardTitle>
        <CardDescription>
          {impersonating ? "These fields belong to the account you are viewing. Roles stay as they are." : "Name, email, phone, and password. A blank password keeps the current one. Roles stay as they are."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-2">
        <Label className="grid gap-2">
          <RequiredLabel>Name</RequiredLabel>
          <Input value={form.displayName} maxLength={80} onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
        </Label>
        <Label className="grid gap-2">
          <RequiredLabel>Email</RequiredLabel>
          <Input value={form.email} maxLength={120} onChange={(event) => setForm({ ...form, email: event.target.value })} />
        </Label>
        <Label className="grid gap-2">
          <RequiredLabel>Phone</RequiredLabel>
          <Input value={form.phone} maxLength={15} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
        </Label>
        <Label className="grid gap-2">
          Password
          <Input type="password" value={form.password} maxLength={80} placeholder="Leave blank to keep the current password" onChange={(event) => setForm({ ...form, password: event.target.value })} />
        </Label>
        <div className="md:col-span-2">
          <IconButton label="Save" size="icon" disabled={!ready} onClick={() => void save()}><CheckIcon /></IconButton>
        </div>
        {saved ? <Notice tone="ok">Profile saved.</Notice> : null}
        {error ? <Notice>{error}</Notice> : null}
      </CardContent>
    </Card>
  );
}
