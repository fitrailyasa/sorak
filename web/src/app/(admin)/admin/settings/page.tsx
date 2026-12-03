"use client";

import { useEffect, useState } from "react";

import { IconButton, Notice, ToneBadge } from "@/app/(admin)/admin/chrome";
import { CheckIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { redirectOk, textLen } from "@/lib/checks";

type Settings = {
  title: string;
  description: string;
  otpEnabled: boolean;
  google: { clientId: string; clientSecret: string; redirectUri: string };
  twilio: { accountSid: string; authToken: string; from: string };
};

const empty: Settings = {
  title: "",
  description: "",
  otpEnabled: false,
  google: { clientId: "", clientSecret: "", redirectUri: "" },
  twilio: { accountSid: "", authToken: "", from: "" },
};

export default function SettingsPage() {
  const [form, setForm] = useState<Settings>(empty);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const settingsReady = textLen(form.title, 1, 80) && textLen(form.description, 1, 400) && redirectOk(form.google.redirectUri) && [form.google.clientId, form.google.clientSecret, form.twilio.accountSid, form.twilio.authToken, form.twilio.from].every((item) => item.trim().length <= 300);

  useEffect(() => {
    api<Settings>("/api/admin/settings")
      .then(setForm)
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Failed."));
  }, []);

  async function save() {
    setError("");
    setSaved(false);
    try {
      setForm(await api<Settings>("/api/admin/settings", { method: "PUT", body: JSON.stringify(form) }));
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Settings</CardTitle>
        <CardDescription>These values are saved on the server. The theme stays in this browser.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Label className="grid gap-2">
            Site title
            <Input value={form.title} maxLength={80} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </Label>
          <Label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
            <span className="grid gap-1">
              Require one-time codes
              <ToneBadge tone={form.otpEnabled ? "required" : "off"}>{form.otpEnabled ? "Required" : "Off"}</ToneBadge>
            </span>
            <Switch checked={form.otpEnabled} onCheckedChange={(checked) => setForm({ ...form, otpEnabled: checked })} />
          </Label>
        </div>
        <Label className="grid gap-2">
          Description
          <Textarea value={form.description} maxLength={400} onChange={(event) => setForm({ ...form, description: event.target.value })} />
        </Label>
        <Separator />
        <h2 className="text-lg font-medium">Google</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Label className="grid gap-2">
            Client ID
            <Input value={form.google.clientId} maxLength={300} onChange={(event) => setForm({ ...form, google: { ...form.google, clientId: event.target.value } })} />
          </Label>
          <Label className="grid gap-2">
            Client secret
            <Input value={form.google.clientSecret} maxLength={300} onChange={(event) => setForm({ ...form, google: { ...form.google, clientSecret: event.target.value } })} />
          </Label>
          <Label className="grid gap-2 md:col-span-2">
            Redirect URI
            <Input value={form.google.redirectUri} maxLength={300} onChange={(event) => setForm({ ...form, google: { ...form.google, redirectUri: event.target.value } })} />
          </Label>
        </div>
        <Separator />
        <h2 className="text-lg font-medium">Twilio</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Label className="grid gap-2">
            Account SID
            <Input value={form.twilio.accountSid} maxLength={300} onChange={(event) => setForm({ ...form, twilio: { ...form.twilio, accountSid: event.target.value } })} />
          </Label>
          <Label className="grid gap-2">
            Auth token
            <Input value={form.twilio.authToken} maxLength={300} onChange={(event) => setForm({ ...form, twilio: { ...form.twilio, authToken: event.target.value } })} />
          </Label>
          <Label className="grid gap-2 md:col-span-2">
            Sender number
            <Input value={form.twilio.from} maxLength={300} onChange={(event) => setForm({ ...form, twilio: { ...form.twilio, from: event.target.value } })} />
          </Label>
        </div>
        <div>
          <IconButton label="Save" size="icon" disabled={!settingsReady} onClick={() => void save()}><CheckIcon /></IconButton>
        </div>
        {saved ? <Notice tone="ok">Settings saved.</Notice> : null}
        {error ? <Notice>{error}</Notice> : null}
      </CardContent>
    </Card>
  );
}
