"use client";

import { useEffect, useState, type ReactNode } from "react";

import { IconButton, Notice } from "@/app/(admin)/admin/chrome";
import { CheckIcon, CopyIcon, ExternalLinkIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RequiredLabel } from "@/components/required-mark";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { useGrants } from "@/lib/grants";
import { redirectOk, textLen } from "@/lib/checks";
import { emptySocial, socialFrom, socialKeys, socialLabels, type SocialLinks } from "@/lib/social";

type Gateway = {
  active: "midtrans" | "paymenku";
  platformFeeBps: number;
  midtrans: { serverKey: string; clientKey: string; isProduction: boolean; isSanitized: boolean; is3ds: boolean; integration: "snap" | "api"; paymentType: string; apiChannel: string };
  paymenku: { baseUrl: string; token: string; webhookSecret: string; paymentChannel: string; isProduction: boolean };
};

type Smtp = { host: string; port: string; username: string; password: string; from: string; encryption: "none" | "starttls" | "tls" };

type Chain = { cluster: string; programId: string; publicKey: string; secretKey: string; source?: string };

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
  smtp: Smtp;
  payment: Gateway;
  chain: Chain;
};

type Tab = "site" | "social" | "google" | "payment" | "twilio" | "smtp" | "chain";

const tabs: { id: Tab; label: string }[] = [
  { id: "site", label: "Site" },
  { id: "social", label: "Social" },
  { id: "google", label: "Google" },
  { id: "payment", label: "Payment" },
  { id: "twilio", label: "Twilio" },
  { id: "smtp", label: "SMTP" },
  { id: "chain", label: "Chain" },
];

const channels = ["qris", "dana", "ovo", "gopay", "shopeepay", "linkaja", "bca_va", "bni_va", "bri_va", "mandiri_va", "permata_va", "cimb_va", "danamon_va", "maybank_va", "bsi_va", "muamalat_va", "alfamart", "indomaret"];

const paymentTypes = ["qris", "gopay", "shopeepay", "dana", "bank_transfer", "echannel", "cstore", "credit_card"];
const bankChannels = ["bca", "bni", "bri", "permata", "cimb", "mandiri", "danamon", "maybank", "bsi", "muamalat"];
const storeChannels = ["alfamart", "indomaret"];
const encryptions: Smtp["encryption"][] = ["starttls", "tls", "none"];

const socialSites: Record<(typeof socialKeys)[number], string> = {
  instagram: "https://www.instagram.com/",
  tiktok: "https://www.tiktok.com/",
  youtube: "https://www.youtube.com/",
  github: "https://github.com/",
  x: "https://x.com/",
  facebook: "https://www.facebook.com/",
};

function KeyField({ value, maxLength = 300, onChange, secret = true, readOnly = false, placeholder }: { value: string; maxLength?: number; onChange?: (value: string) => void; secret?: boolean; readOnly?: boolean; placeholder?: string }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }
  const action = "inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-40";
  return (
    <span className="relative block">
      <Input className={secret ? "pr-16" : "pr-9"} type={!secret || shown ? "text" : "password"} autoComplete="off" readOnly={readOnly} placeholder={placeholder} value={value} maxLength={maxLength} onChange={onChange ? (event) => onChange(event.target.value) : undefined} />
      <span className="absolute top-1/2 right-1 flex -translate-y-1/2">
        <button type="button" className={action} aria-label={copied ? "Copied" : "Copy"} disabled={!value} onClick={() => void copy()}>
          {copied ? <CheckIcon className="size-4" aria-hidden="true" /> : <CopyIcon className="size-4" aria-hidden="true" />}
        </button>
        {secret ? (
          <button type="button" className={action} aria-label={shown ? "Hide" : "Show"} onClick={() => setShown((current) => !current)}>
            {shown ? <EyeOffIcon className="size-4" aria-hidden="true" /> : <EyeIcon className="size-4" aria-hidden="true" />}
          </button>
        ) : null}
      </span>
    </span>
  );
}

function KeyLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="inline-flex items-center gap-1 text-sm font-medium text-foreground underline underline-offset-4" href={href} target="_blank" rel="noreferrer">
      {children}
      <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
    </a>
  );
}

function apiChannels(type: string): string[] {
  if (type === "bank_transfer") return bankChannels;
  if (type === "cstore") return storeChannels;
  return [];
}

const emptyPayment: Gateway = {
  active: "midtrans",
  platformFeeBps: 250,
  midtrans: { serverKey: "", clientKey: "", isProduction: false, isSanitized: true, is3ds: true, integration: "snap", paymentType: "qris", apiChannel: "" },
  paymenku: { baseUrl: "https://paymenku.com/api/v1", token: "", webhookSecret: "", paymentChannel: "qris", isProduction: false },
};

const emptySmtp: Smtp = { host: "", port: "587", username: "", password: "", from: "", encryption: "starttls" };

const emptyChain: Chain = { cluster: "memory", programId: "", publicKey: "", secretKey: "" };

const empty: Settings = {
  title: "",
  description: "",
  otpEnabled: false,
  downloadUrl: "",
  social: emptySocial(),
  google: { clientId: "", clientSecret: "", redirectUri: "" },
  twilio: { accountSid: "", authToken: "", from: "" },
  smtp: emptySmtp,
  payment: emptyPayment,
  chain: emptyChain,
};

function feeBps(value: number | undefined) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1000 ? value : 250;
}

function normalize(body: Settings): Settings {
  return {
    ...empty,
    ...body,
    downloadUrl: body.downloadUrl || "",
    social: socialFrom(body.social),
    google: { ...empty.google, ...body.google },
    twilio: { ...empty.twilio, ...body.twilio },
    smtp: { ...emptySmtp, ...body.smtp },
    chain: { ...emptyChain, ...body.chain, cluster: "memory" },
    payment: {
      ...emptyPayment,
      ...body.payment,
      platformFeeBps: feeBps(body.payment?.platformFeeBps),
      active: body.payment?.active === "paymenku" ? "paymenku" : "midtrans",
      midtrans: {
        ...emptyPayment.midtrans,
        ...body.payment?.midtrans,
        integration: body.payment?.midtrans?.integration === "api" ? "api" : "snap",
        paymentType: paymentTypes.includes(body.payment?.midtrans?.paymentType ?? "") ? (body.payment?.midtrans?.paymentType ?? "qris") : "qris",
        apiChannel: body.payment?.midtrans?.apiChannel ?? "",
      },
      paymenku: { ...emptyPayment.paymenku, ...body.payment?.paymenku },
    },
  };
}

function tabReady(tab: Tab, form: Settings): boolean {
  if (tab === "site") return textLen(form.title, 1, 80) && textLen(form.description, 1, 400) && redirectOk(form.downloadUrl);
  if (tab === "social") return socialKeys.every((key) => redirectOk(form.social[key]));
  if (tab === "google") return redirectOk(form.google.redirectUri) && [form.google.clientId, form.google.clientSecret].every((item) => item.trim().length <= 300);
  if (tab === "payment") {
    const secrets = [form.payment.midtrans.serverKey, form.payment.midtrans.clientKey, form.payment.paymenku.token, form.payment.paymenku.webhookSecret];
    return redirectOk(form.payment.paymenku.baseUrl) && secrets.every((item) => item.trim().length <= 500) && feeBps(form.payment.platformFeeBps) === form.payment.platformFeeBps;
  }
  if (tab === "smtp") {
    const port = Number(form.smtp.port);
    return Number.isInteger(port) && port > 0 && port <= 65535 && [form.smtp.host, form.smtp.username, form.smtp.password, form.smtp.from].every((item) => item.trim().length <= 300);
  }
  if (tab === "chain") return form.chain.secretKey.trim().length <= 400;
  return [form.twilio.accountSid, form.twilio.authToken, form.twilio.from].every((item) => item.trim().length <= 300);
}

function withTab(tab: Tab, saved: Settings, form: Settings): Settings {
  if (tab === "site") return { ...saved, title: form.title, description: form.description, otpEnabled: form.otpEnabled, downloadUrl: form.downloadUrl };
  if (tab === "social") return { ...saved, social: form.social };
  if (tab === "google") return { ...saved, google: form.google };
  if (tab === "payment") return { ...saved, payment: form.payment };
  if (tab === "smtp") return { ...saved, smtp: form.smtp };
  if (tab === "chain") return { ...saved, chain: form.chain };
  return { ...saved, twilio: form.twilio };
}

function keepDrafts(tab: Tab, current: Settings, next: Settings): Settings {
  return {
    ...next,
    title: tab === "site" ? next.title : current.title,
    description: tab === "site" ? next.description : current.description,
    otpEnabled: tab === "site" ? next.otpEnabled : current.otpEnabled,
    downloadUrl: tab === "site" ? next.downloadUrl : current.downloadUrl,
    social: tab === "social" ? next.social : current.social,
    google: tab === "google" ? next.google : current.google,
    payment: tab === "payment" ? next.payment : current.payment,
    twilio: tab === "twilio" ? next.twilio : current.twilio,
    smtp: tab === "smtp" ? next.smtp : current.smtp,
    chain: tab === "chain" ? next.chain : current.chain,
    logoVersion: current.logoVersion ?? next.logoVersion,
    faviconVersion: current.faviconVersion ?? next.faviconVersion,
  };
}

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

function TabSave({ tab, ready, canEdit, busy, notice, onSave }: { tab: Tab; ready: boolean; canEdit: boolean; busy: boolean; notice: { tab: Tab; tone: "ok" | "error"; text: string } | null; onSave: () => void }) {
  return (
    <div className="grid gap-3">
      {canEdit ? <IconButton label="Save" size="icon" disabled={!ready || busy} onClick={onSave}><CheckIcon /></IconButton> : null}
      {notice?.tab === tab ? <Notice tone={notice.tone}>{notice.text}</Notice> : null}
    </div>
  );
}

export default function SettingsPage() {
  const [form, setForm] = useState<Settings>(empty);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Tab>("site");
  const grants = useGrants();
  const [notice, setNotice] = useState<{ tab: Tab; tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = grants.can("edit-settings");

  useEffect(() => {
    api<Settings>("/api/admin/settings")
      .then((body) => {
        const next = normalize(body);
        setForm(next);
        setSaved(next);
      })
      .catch((caught) => setNotice({ tab: "site", tone: "error", text: caught instanceof Error ? caught.message : "Failed." }));
  }, []);

  async function save(nextTab: Tab) {
    if (!saved) return;
    setNotice(null);
    setBusy(true);
    try {
      const body = await api<Settings>("/api/admin/settings", { method: "PUT", body: JSON.stringify(withTab(nextTab, saved, form)) });
      const next = normalize(body);
      setSaved(next);
      setForm((current) => keepDrafts(nextTab, current, next));
      setNotice({ tab: nextTab, tone: "ok", text: "Settings saved." });
    } catch (caught) {
      setNotice({ tab: nextTab, tone: "error", text: caught instanceof Error ? caught.message : "Failed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl">Settings</CardTitle>
        <CardDescription>Each tab saves only its own fields. The theme stays in this browser.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs value={tab} onValueChange={(value) => { setTab(value as Tab); setNotice(null); }}>
          <TabsList>
            {tabs.map((item) => <TabsTrigger key={item.id} value={item.id}>{item.label}</TabsTrigger>)}
          </TabsList>
          <TabsContent value="site">
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                <RequiredLabel>Site title</RequiredLabel>
                <Input value={form.title} maxLength={80} onChange={(event) => setForm({ ...form, title: event.target.value })} />
              </Label>
              <Label className="grid gap-2">
                Require a phone code
                <span className="flex h-8 items-center gap-2">
                  <Switch checked={form.otpEnabled} onCheckedChange={(checked) => setForm({ ...form, otpEnabled: checked })} />
                  <span className="text-sm text-muted-foreground">{form.otpEnabled ? "Required" : "Off"}</span>
                </span>
              </Label>
            </div>
            <Label className="grid gap-2">
              <RequiredLabel>Description</RequiredLabel>
              <Textarea value={form.description} maxLength={400} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </Label>
            <Label className="grid gap-2">
              Download link
              <Input value={form.downloadUrl} maxLength={300} placeholder="https://" onChange={(event) => setForm({ ...form, downloadUrl: event.target.value })} />
              <span className="text-sm text-muted-foreground">Shown in the account menu. Leave it empty and Download opens the install prompt.</span>
            </Label>
            <div className="grid gap-4 md:grid-cols-2">
              <BrandFile label="Logo" kind="logo" hint="JPEG or PNG, up to 2 MB. Saved as a compressed WebP." ready={Boolean(form.hasLogo)} version={form.logoVersion ?? 0} canEdit={canEdit} onSaved={() => setForm((current) => ({ ...current, hasLogo: true, logoVersion: Date.now() }))} />
              <BrandFile label="Favicon" kind="favicon" hint="JPEG or PNG, up to 2 MB. Saved as a compressed ICO." ready={Boolean(form.hasFavicon)} version={form.faviconVersion ?? 0} canEdit={canEdit} onSaved={() => setForm((current) => ({ ...current, hasFavicon: true, faviconVersion: Date.now() }))} />
            </div>
            <TabSave tab="site" ready={Boolean(saved) && tabReady("site", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("site")} />
          </TabsContent>
          <TabsContent value="social">
            <p className="flex flex-wrap gap-x-4 gap-y-2">
              {socialKeys.map((key) => <KeyLink key={key} href={socialSites[key]}>Open {socialLabels[key]}</KeyLink>)}
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              {socialKeys.map((key) => (
                <Label key={key} className="grid gap-2">
                  {socialLabels[key]}
                  <Input value={form.social[key]} maxLength={300} placeholder="https://" onChange={(event) => setForm({ ...form, social: { ...form.social, [key]: event.target.value } })} />
                </Label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">Each link is optional. An empty one hides that icon in the footer.</p>
            <TabSave tab="social" ready={Boolean(saved) && tabReady("social", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("social")} />
          </TabsContent>
          <TabsContent value="google">
            <p><KeyLink href="https://console.cloud.google.com/apis/credentials">Get a client ID and secret</KeyLink></p>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Client ID
                <KeyField secret={false} value={form.google.clientId} maxLength={300} onChange={(value) => setForm({ ...form, google: { ...form.google, clientId: value } })} />
              </Label>
              <Label className="grid gap-2">
                Client secret
                <KeyField value={form.google.clientSecret} maxLength={300} onChange={(value) => setForm({ ...form, google: { ...form.google, clientSecret: value } })} />
              </Label>
              <Label className="grid gap-2 md:col-span-2">
                Redirect URI
                <Input value={form.google.redirectUri} maxLength={300} onChange={(event) => setForm({ ...form, google: { ...form.google, redirectUri: event.target.value } })} />
              </Label>
            </div>
            <TabSave tab="google" ready={Boolean(saved) && tabReady("google", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("google")} />
          </TabsContent>
          <TabsContent value="payment">
            <p className="text-sm text-muted-foreground">Checkout charges rupiah through the selected gateway. The buyer pays the ticket price plus Sorak's fee. Collected stays the ticket price. Profit on the dashboard is the fee. A checkout already open keeps the fee it started with.</p>
            <Label className="grid max-w-xs gap-2">
              Platform fee (%)
              <Input
                type="number"
                min={0}
                max={10}
                step={0.01}
                value={form.payment.platformFeeBps / 100}
                onChange={(event) => {
                  const percent = Number(event.target.value);
                  if (!Number.isFinite(percent)) return;
                  setForm({ ...form, payment: { ...form.payment, platformFeeBps: Math.round(percent * 100) } });
                }}
              />
              <span className="text-sm text-muted-foreground">0 to 10. Default 2.5. This percent of the ticket price is Sorak's profit.</span>
            </Label>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Gateway used for checkout
                <Select value={form.payment.active} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, active: value === "paymenku" ? "paymenku" : "midtrans" } })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="midtrans">Midtrans</SelectItem>
                    <SelectItem value="paymenku">Paymenku</SelectItem>
                  </SelectContent>
                </Select>
              </Label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Midtrans</h3>
              <KeyLink href="https://dashboard.midtrans.com/settings/access_keys">Get access keys</KeyLink>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <Label className="grid gap-2">
                Integration
                <Select value={form.payment.midtrans.integration} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, integration: value === "api" ? "api" : "snap" } } })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="snap">Snap</SelectItem>
                    <SelectItem value="api">API</SelectItem>
                  </SelectContent>
                </Select>
              </Label>
              {form.payment.midtrans.integration === "api" ? (
                <>
                  <Label className="grid gap-2">
                    API payment type
                    <Select value={form.payment.midtrans.paymentType} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, paymentType: value && paymentTypes.includes(value) ? value : "qris", apiChannel: "" } } })}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {paymentTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Label>
                  {apiChannels(form.payment.midtrans.paymentType).length ? (
                    <Label className="grid gap-2">
                      API channel
                      <Select value={form.payment.midtrans.apiChannel || "default"} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, apiChannel: !value || value === "default" ? "" : value } } })}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="default">Default</SelectItem>
                          {apiChannels(form.payment.midtrans.paymentType).map((channel) => <SelectItem key={channel} value={channel}>{channel}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Label>
                  ) : null}
                </>
              ) : null}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Server key
                <KeyField value={form.payment.midtrans.serverKey} maxLength={500} onChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, serverKey: value } } })} />
              </Label>
              <Label className="grid gap-2">
                Client key
                <KeyField value={form.payment.midtrans.clientKey} maxLength={500} onChange={(value) => setForm({ ...form, payment: { ...form.payment, midtrans: { ...form.payment.midtrans, clientKey: value } } })} />
              </Label>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Paymenku</h3>
              <KeyLink href="https://paymenku.com/merchant/login">Get an API key</KeyLink>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Environment
                <Select value={form.payment.paymenku.isProduction ? "production" : "sandbox"} onValueChange={(value) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, isProduction: value === "production" } } })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sandbox">Sandbox</SelectItem>
                    <SelectItem value="production">Production</SelectItem>
                  </SelectContent>
                </Select>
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
              <Label className="grid gap-2 md:col-span-2">
                Base URL
                <Input value={form.payment.paymenku.baseUrl} maxLength={300} onChange={(event) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, baseUrl: event.target.value } } })} />
              </Label>
              <Label className="grid gap-2">
                Secret token
                <KeyField value={form.payment.paymenku.token} maxLength={500} onChange={(value) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, token: value } } })} />
              </Label>
              <Label className="grid gap-2">
                Webhook secret
                <KeyField value={form.payment.paymenku.webhookSecret} maxLength={500} onChange={(value) => setForm({ ...form, payment: { ...form.payment, paymenku: { ...form.payment.paymenku, webhookSecret: value } } })} />
              </Label>
            </div>
            <p className="text-xs text-muted-foreground">Webhook URL: <code>/api/payments/paymenku</code>. The signature is HMAC-SHA256 of the timestamp, a dot, and the raw body.</p>
            <TabSave tab="payment" ready={Boolean(saved) && tabReady("payment", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("payment")} />
          </TabsContent>
          <TabsContent value="twilio">
            <p><KeyLink href="https://console.twilio.com/">Get the account SID and auth token</KeyLink></p>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Account SID
                <KeyField secret={false} value={form.twilio.accountSid} maxLength={300} onChange={(value) => setForm({ ...form, twilio: { ...form.twilio, accountSid: value } })} />
              </Label>
              <Label className="grid gap-2">
                Auth token
                <KeyField value={form.twilio.authToken} maxLength={300} onChange={(value) => setForm({ ...form, twilio: { ...form.twilio, authToken: value } })} />
              </Label>
              <Label className="grid gap-2 md:col-span-2">
                Sender number
                <Input value={form.twilio.from} maxLength={300} onChange={(event) => setForm({ ...form, twilio: { ...form.twilio, from: event.target.value } })} />
              </Label>
            </div>
            <TabSave tab="twilio" ready={Boolean(saved) && tabReady("twilio", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("twilio")} />
          </TabsContent>
          <TabsContent value="smtp">
            <p className="text-sm text-muted-foreground">Outgoing mail server for account and login codes. Port defaults to 587 with STARTTLS. <KeyLink href="https://myaccount.google.com/apppasswords">Get a Gmail app password</KeyLink></p>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Host
                <Input value={form.smtp.host} maxLength={300} placeholder="smtp.example.com" onChange={(event) => setForm({ ...form, smtp: { ...form.smtp, host: event.target.value } })} />
              </Label>
              <Label className="grid gap-2">
                Port
                <Input value={form.smtp.port} maxLength={5} inputMode="numeric" placeholder="587" onChange={(event) => setForm({ ...form, smtp: { ...form.smtp, port: event.target.value.replace(/\D/g, "") } })} />
              </Label>
              <Label className="grid gap-2">
                Username
                <Input value={form.smtp.username} maxLength={300} onChange={(event) => setForm({ ...form, smtp: { ...form.smtp, username: event.target.value } })} />
              </Label>
              <Label className="grid gap-2">
                Password
                <KeyField value={form.smtp.password} maxLength={300} onChange={(value) => setForm({ ...form, smtp: { ...form.smtp, password: value } })} />
              </Label>
              <Label className="grid gap-2">
                Sender email
                <Input value={form.smtp.from} maxLength={300} placeholder="no-reply@example.com" onChange={(event) => setForm({ ...form, smtp: { ...form.smtp, from: event.target.value } })} />
              </Label>
              <Label className="grid gap-2">
                Encryption
                <Select value={form.smtp.encryption} onValueChange={(value) => setForm({ ...form, smtp: { ...form.smtp, encryption: encryptions.includes(value as Smtp["encryption"]) ? value as Smtp["encryption"] : "starttls" } })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {encryptions.map((encryption) => <SelectItem key={encryption} value={encryption}>{encryption}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Label>
            </div>
            <TabSave tab="smtp" ready={Boolean(saved) && tabReady("smtp", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("smtp")} />
          </TabsContent>
          <TabsContent value="chain">
            <p className="text-sm text-muted-foreground">The door QR is signed by this Solana key, so a copied ticket number cannot enter. The ticket account stays on the in-memory program. {form.chain.source === "settings" ? "Door codes use the saved key." : "Door codes use a local key until a secret is saved."} Leave the secret blank to keep the current key. <KeyLink href="https://solana.com/docs/intro/installation">Create a Solana key</KeyLink></p>
            <div className="grid gap-4 md:grid-cols-2">
              <Label className="grid gap-2">
                Cluster
                <Input value={form.chain.cluster || "memory"} readOnly />
              </Label>
              <Label className="grid gap-2">
                Program
                <KeyField secret={false} readOnly value={form.chain.programId} />
              </Label>
              <Label className="grid gap-2 md:col-span-2">
                Public key
                <KeyField secret={false} readOnly value={form.chain.publicKey} placeholder="Save a Solana key" />
              </Label>
              <Label className="grid gap-2 md:col-span-2">
                Secret key
                <KeyField value={form.chain.secretKey} maxLength={400} onChange={(value) => setForm({ ...form, chain: { ...form.chain, secretKey: value } })} />
              </Label>
            </div>
            <TabSave tab="chain" ready={Boolean(saved) && tabReady("chain", form)} canEdit={canEdit} busy={busy} notice={notice} onSave={() => void save("chain")} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
