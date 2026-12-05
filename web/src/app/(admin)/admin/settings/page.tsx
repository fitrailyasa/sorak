"use client";

import { useEffect, useState } from "react";

import { IconButton, Notice, ToneBadge } from "@/app/(admin)/admin/chrome";
import { CheckIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { useGrants } from "@/lib/grants";
import { redirectOk, textLen } from "@/lib/checks";
import { emptySocial, socialFrom, socialKeys, socialLabels, type SocialLinks } from "@/lib/social";

type Gateway = {
  active: "midtrans" | "paymenku";
  midtrans: { serverKey: string; clientKey: string; isProduction: boolean; isSanitized: boolean; is3ds: boolean };
  paymenku: { baseUrl: string; token: string; webhookSecret: string; paymentChannel: string };
};

type Settings = {
  title: string;
  description: string;
  otpEnabled: boolean;
  downloadUrl: string;
  social: SocialLinks;
  hasLogo?: boolean;
  hasFavicon?: boolean;
  logoVersion?: number;
  faviconVersion?: number;
  google: { clientId: string; clientSecret: string; redirectUri: string };
  twilio: { accountSid: string; authToken: string; from: string };
  payment: Gateway;
};

const channels = ["qris", "dana", "ovo", "gopay", "shopeepay", "linkaja", "bca_va", "bni_va", "bri_va", "mandiri_va", "permata_va", "cimb_va", "danamon_va", "maybank_va", "bsi_va", "muamalat_va", "alfamart", "indomaret"];

const emptyPayment: Gateway = {
  active: "midtrans",
  midtrans: { serverKey: "", clientKey: "", isProduction: false, isSanitized: true, is3ds: true },
  paymenku: { baseUrl: "https://paymenku.com/api/v1", token: "", webhookSecret: "", paymentChannel: "qris" },
};

const empty: Settings = {
  title: "",
  description: "",
  otpEnabled: false,
  downloadUrl: "",
  social: emptySocial(),
  google: { clientId: "", clientSecret: "", redirectUri: "" },
  twilio: { accountSid: "", authToken: "", from: "" },
  payment: emptyPayment,
};

function BrandFile({ label, kind, hint, ready, version, canEdit, onSaved }: { label: string; kind: "logo" | "favicon"; hint: string; ready: boolean; version: number; canEdit: boolean; onSaved: () => void }) {
  const [stamp, setStamp] = useState(version);
  const [error, setError] = useState("");
  useEffect(() => setStamp(version), [version]);
  const [busy, setBusy] = useState(false);

  async function upload(file: File | null) {
    if (!file) return;
    setError("");
    if (file.size > 2 * 1024 * 1024) {
      setError("Use a JPEG or PNG under 2 MB.");
      return;
    }
    setBusy(true);
    try {
      await api(`/api/admin/settings/${kind}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" } });
      setStamp(Date.now());
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Label className="grid gap-2">
      {label}
      {ready ? <img className="h-12 w-12 border bg-white object-contain" src={`/api/brand/${kind}?v=${stamp}`} alt="" /> : null}
      <Input className="h-auto py-1" type="file" accept="image/jpeg,image/png" disabled={!canEdit || busy} onChange={(event) => void upload(event.target.files?.[0] ?? null)} />
      <span className="text-sm text-muted-foreground">{hint}</span>
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </Label>
  );
}

export default function SettingsPage() {
  const [form, setForm] = useState<Settings>(empty);
  const grants = useGrants();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const paymentSecrets = [form.payment.midtrans.serverKey, form.payment.midtrans.clientKey, form.payment.paymenku.token, form.payment.paymenku.webhookSecret];
  const settingsReady = textLen(form.title, 1, 80) && textLen(form.description, 1, 400) && redirectOk(form.downloadUrl) && socialKeys.every((key) => redirectOk(form.social[key])) && redirectOk(form.google.redirectUri) && redirectOk(form.payment.paymenku.baseUrl) && [form.google.clientId, form.google.clientSecret, form.twilio.accountSid, form.twilio.authToken, form.twilio.from].every((item) => item.trim().length <= 300) && paymentSecrets.every((item) => item.trim().length <= 500);

  useEffect(() => {
    api<Settings>("/api/admin/settings")
      .then((body) => setForm({
        ...empty,
        ...body,
        downloadUrl: body.downloadUrl || "",
        social: socialFrom(body.social),
        google: { ...empty.google, ...body.google },
        twilio: { ...empty.twilio, ...body.twilio },
        payment: {
          ...emptyPayment,
          ...body.payment,
          active: body.payment?.active === "paymenku" ? "paymenku" : "midtrans",
          midtrans: { ...emptyPayment.midtrans, ...body.payment?.midtrans },
          paymenku: { ...emptyPayment.paymenku, ...body.payment?.paymenku },
        },
      }))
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
              Require a phone code
              <span className="text-sm text-muted-foreground">Manual registration always verifies email.</span>
              <ToneBadge tone={form.otpEnabled ? "required" : "off"}>{form.otpEnabled ? "Required" : "Off"}</ToneBadge>
            </span>
            <Switch checked={form.otpEnabled} onCheckedChange={(checked) => setForm({ ...form, otpEnabled: checked })} />
          </Label>
        </div>
        <Label className="grid gap-2">
          Description
          <Textarea value={form.description} maxLength={400} onChange={(event) => setForm({ ...form, description: event.target.value })} />
        </Label>
        <Label className="grid gap-2">
          Download link
          <Input value={form.downloadUrl} maxLength={300} placeholder="https://" onChange={(event) => setForm({ ...form, downloadUrl: event.target.value })} />
          <span className="text-sm text-muted-foreground">Shown as a download icon beside Register. Leave it empty to hide the button.</span>
        </Label>
        <h2 className="text-lg font-medium">Social</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {socialKeys.map((key) => (
            <Label key={key} className="grid gap-2">
              {socialLabels[key]}
              <Input value={form.social[key]} maxLength={300} placeholder="https://" onChange={(event) => setForm({ ...form, social: { ...form.social, [key]: event.target.value } })} />
            </Label>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">Each link is optional. An empty one hides that icon in the footer.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <BrandFile label="Logo" kind="logo" hint="JPEG or PNG, up to 2 MB. Saved as a compressed WebP." ready={Boolean(form.hasLogo)} version={form.logoVersion ?? 0} canEdit={grants.can("edit-settings")} onSaved={() => setForm((current) => ({ ...current, hasLogo: true, logoVersion: Date.now() }))} />
          <BrandFile label="Favicon" kind="favicon" hint="JPEG or PNG, up to 2 MB. Saved as a compressed ICO." ready={Boolean(form.hasFavicon)} version={form.faviconVersion ?? 0} canEdit={grants.can("edit-settings")} onSaved={() => setForm((current) => ({ ...current, hasFavicon: true, faviconVersion: Date.now() }))} />
        </div>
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
        <h2 className="text-lg font-medium">Payment</h2>
        <p className="text-sm text-muted-foreground">Checkout charges rupiah through the selected gateway. The other set of keys stays saved and unused. The chain mints the ticket after that payment is confirmed.</p>
        <Label className="grid gap-2 md:max-w-sm">
          Gateway used for checkout
          <Select value={form.payment.active} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, active: value === "paymenku" ? "paymenku" : "midtrans" } })}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="midtrans">Midtrans</SelectItem>
              <SelectItem value="paymenku">Paymenku</SelectItem>
            </SelectContent>
          </Select>
        </Label>
        <h3 className="font-medium">Midtrans</h3>
        <div className="grid gap-4 md:grid-cols-2">
          <Label className="grid gap-2">
            Server key
            <Input value={form.payment.midtrans.serverKey} maxLength={500} onChange={(event) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, serverKey: event.target.value } } })} />
          </Label>
          <Label className="grid gap-2">
            Client key
            <Input value={form.payment.midtrans.clientKey} maxLength={500} onChange={(event) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, clientKey: event.target.value } } })} />
          </Label>
          <Label className="grid gap-2">
            Environment
            <Select value={form.payment.midtrans.isProduction ? "production" : "sandbox"} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, isProduction: value === "production" } } })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="sandbox">Sandbox</SelectItem>
                <SelectItem value="production">Production</SelectItem>
              </SelectContent>
            </Select>
          </Label>
          <Label className="grid gap-2">
            Sanitized
            <Select value={form.payment.midtrans.isSanitized ? "yes" : "no"} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, isSanitized: value !== "no" } } })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="yes">Yes</SelectItem>
                <SelectItem value="no">No</SelectItem>
              </SelectContent>
            </Select>
          </Label>
          <Label className="grid gap-2">
            3DS
            <Select value={form.payment.midtrans.is3ds ? "yes" : "no"} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, is3ds: value !== "no" } } })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="yes">Yes</SelectItem>
                <SelectItem value="no">No</SelectItem>
              </SelectContent>
            </Select>
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">Notification URL: <code>/api/payments/midtrans</code></p>
        <h3 className="font-medium">Paymenku</h3>
        <div className="grid gap-4 md:grid-cols-2">
          <Label className="grid gap-2 md:col-span-2">
            Base URL
            <Input value={form.payment.paymenku.baseUrl} maxLength={300} onChange={(event) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, baseUrl: event.target.value } } })} />
          </Label>
          <Label className="grid gap-2">
            Secret token
            <Input value={form.payment.paymenku.token} maxLength={500} onChange={(event) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, token: event.target.value } } })} />
          </Label>
          <Label className="grid gap-2">
            Webhook secret
            <Input value={form.payment.paymenku.webhookSecret} maxLength={500} onChange={(event) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, webhookSecret: event.target.value } } })} />
          </Label>
          <Label className="grid gap-2">
            Payment channel
            <Select value={channels.includes(form.payment.paymenku.paymentChannel) ? form.payment.paymenku.paymentChannel : "qris"} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, paymentChannel: value && channels.includes(value) ? value : "qris" } } })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {channels.map((channel) => <SelectItem key={channel} value={channel}>{channel}</SelectItem>)}
              </SelectContent>
            </Select>
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">Webhook URL: <code>/api/payments/paymenku</code>. The signature is HMAC-SHA256 of the timestamp, a dot, and the raw body.</p>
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
          {grants.can("edit-settings") ? <IconButton label="Save" size="icon" disabled={!settingsReady} onClick={() => void save()}><CheckIcon /></IconButton> : null}
        </div>
        {saved ? <Notice tone="ok">Settings saved.</Notice> : null}
        {error ? <Notice>{error}</Notice> : null}
      </CardContent>
    </Card>
  );
}
