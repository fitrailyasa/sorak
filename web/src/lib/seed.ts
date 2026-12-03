import type { Attempt, Db, EventRecord, HistoryEntry, Person, Ticket, TicketClass, TicketState } from "@/lib/types";

export const SEED_VERSION = 2;
const HOUR = 60 * 60 * 1000;

function at(now: number, hoursFromNow: number): string {
  return new Date(now + hoursFromNow * HOUR).toISOString();
}

function person(
  id: string,
  phone: string,
  displayName: string,
  roles: Person["roles"],
  identityVerified: boolean,
): Person {
  return {
    id,
    phone,
    displayName,
    phoneVerified: true,
    identityVerified,
    identityMethod: identityVerified ? "linked-account" : null,
    roles,
    stepUpSatisfied: false,
  };
}

function event(input: EventRecord): EventRecord {
  return input;
}

function ticketClass(input: TicketClass): TicketClass {
  return input;
}

type Special = {
  state?: TicketState;
  holderId?: string | null;
  heldForId?: string | null;
  listingPrice?: number | null;
  holdId?: string | null;
};

function addClassTickets(
  db: Db,
  eventId: string,
  classId: string,
  prefix: string,
  quantity: number,
  specials: Record<number, Special>,
  issuedAt: string,
) {
  for (let index = 1; index <= quantity; index += 1) {
    const ticketNumber = `${prefix}${String(index).padStart(3, "0")}`;
    const special = specials[index] ?? {};
    const state = special.state ?? "issued";
    const record: Ticket = {
      id: ticketNumber,
      ticketNumber,
      classId,
      eventId,
      state,
      holderId: special.holderId ?? null,
      heldForId: special.heldForId ?? null,
      mintAddress: `sim${ticketNumber.replace(/-/g, "")}`,
      listingPrice: special.listingPrice ?? null,
      holdId: special.holdId ?? null,
    };
    db.tickets.push(record);
    db.history.push(entry(record.id, "issued", issuedAt, "Tiket diterbitkan saat acara dipublikasikan."));
    if (state === "owned" || state === "listed" || state === "redeemed") {
      db.history.push(entry(record.id, "purchased", issuedAt, "Pembelian pertama tercatat."));
    }
    if (state === "listed" && record.listingPrice) {
      db.history.push(entry(record.id, "listed", issuedAt, `Dijual kembali pada harga ${record.listingPrice}.`));
    }
    if (state === "redeemed") {
      db.history.push(entry(record.id, "redeemed", issuedAt, "Tiket sudah dipakai masuk."));
    }
    if (state === "held" && record.holdId) {
      db.history.push(entry(record.id, "purchased", issuedAt, "Pembayaran diterima. Pencatatan kepemilikan belum selesai."));
    }
  }
}

function entry(ticketId: string, type: HistoryEntry["type"], time: string, summary: string): HistoryEntry {
  return { id: `${ticketId}-${type}`, ticketId, type, time, summary };
}

function attempt(
  id: string,
  classId: string,
  outcome: Attempt["outcome"],
  requested: number,
  allowed: number,
  groupId: string | null,
  time: string,
): Attempt {
  return {
    id,
    personId: "p-wira",
    classId,
    requestedQuantity: requested,
    outcome,
    allowedQuantity: allowed,
    groupId,
    time,
  };
}

export function buildSeed(now = Date.now()): Db {
  const yesterday = at(now, -30);
  const db: Db = {
    version: SEED_VERSION,
    people: [
      person("p-sari", "081111111111", "Sari Melati", ["buyer"], true),
      person("p-studio", "081222222222", "Studio Laut", ["organizer"], true),
      person("p-raka", "081333333333", "Raka", ["door"], true),
      person("p-dewi", "081444444444", "Dewi", ["buyer"], true),
      person("p-tamu", "081555555555", "Tamu", ["buyer"], false),
      person("p-wira", "081666666699", "Wira", ["buyer"], true),
      person("p-andi", "081777777777", "Andi", ["buyer"], true),
      person("p-lain", "080000000000", "Pembeli lain", ["buyer"], true),
    ],
    events: [],
    classes: [],
    tickets: [],
    holds: [],
    history: [],
    attempts: [],
    sessions: [],
    otps: [],
  };

  db.events.push(
    event({
      id: "konser-utara",
      organizerId: "p-studio",
      name: "Konser Utara",
      description: "Konser yang sedang dijual. Ada kelas reguler dan VIP, plus satu listing jual kembali.",
      venue: "Gelora Utara",
      start: at(now, 24 * 20),
      end: at(now, 24 * 20 + 3),
      doorTime: at(now, 24 * 20 - 1),
      artwork: "Poster hitam putih",
      saleOpen: at(now, -24 * 10),
      saleClose: at(now, 24 * 18),
      status: "published",
    }),
    event({
      id: "seminar-pagi",
      organizerId: "p-studio",
      name: "Seminar Pagi",
      description: "Penjualan belum dibuka.",
      venue: "Aula Kampus",
      start: at(now, 24 * 14),
      end: at(now, 24 * 14 + 3),
      doorTime: at(now, 24 * 14 - 1),
      artwork: "",
      saleOpen: at(now, 24 * 7),
      saleClose: at(now, 24 * 13),
      status: "published",
    }),
    event({
      id: "festival-selatan",
      organizerId: "p-studio",
      name: "Festival Selatan",
      description: "Kuota utama habis. Satu tiket masih dijual kembali di bawah batas.",
      venue: "Lapangan Selatan",
      start: at(now, 24 * 4),
      end: at(now, 24 * 4 + 6),
      doorTime: at(now, 24 * 4 - 1),
      artwork: "",
      saleOpen: at(now, -24 * 20),
      saleClose: at(now, -24 * 2),
      status: "published",
    }),
    event({
      id: "turnamen-kampus",
      organizerId: "p-studio",
      name: "Turnamen Kampus",
      description: "Pintu sedang dibuka. Kode tiket Sari bisa discan.",
      venue: "Gor Kampus",
      start: at(now, -1),
      end: at(now, 4),
      doorTime: at(now, -2),
      artwork: "",
      saleOpen: at(now, -24 * 5),
      saleClose: at(now, -3),
      status: "published",
    }),
    event({
      id: "pameran-lama",
      organizerId: "p-studio",
      name: "Pameran Lama",
      description: "Acara sudah selesai.",
      venue: "Galeri Kota",
      start: at(now, -48),
      end: at(now, -40),
      doorTime: at(now, -49),
      artwork: "",
      saleOpen: at(now, -24 * 20),
      saleClose: at(now, -24 * 4),
      status: "published",
    }),
  );

  db.classes.push(
    ticketClass({
      id: "cls-konser-reguler",
      eventId: "konser-utara",
      name: "Reguler",
      quantity: 100,
      facePrice: 500_000,
      perPersonLimit: 4,
      resaleAllowed: true,
      capPercent: 110,
      issuedCount: 100,
    }),
    ticketClass({
      id: "cls-konser-vip",
      eventId: "konser-utara",
      name: "VIP",
      quantity: 20,
      facePrice: 1_000_000,
      perPersonLimit: 2,
      resaleAllowed: true,
      capPercent: 110,
      issuedCount: 20,
    }),
    ticketClass({
      id: "cls-seminar",
      eventId: "seminar-pagi",
      name: "Umum",
      quantity: 40,
      facePrice: 150_000,
      perPersonLimit: 2,
      resaleAllowed: true,
      capPercent: 110,
      issuedCount: 40,
    }),
    ticketClass({
      id: "cls-festival",
      eventId: "festival-selatan",
      name: "Festival",
      quantity: 20,
      facePrice: 350_000,
      perPersonLimit: 2,
      resaleAllowed: true,
      capPercent: 110,
      issuedCount: 20,
    }),
    ticketClass({
      id: "cls-turnamen",
      eventId: "turnamen-kampus",
      name: "Siswa",
      quantity: 30,
      facePrice: 100_000,
      perPersonLimit: 2,
      resaleAllowed: false,
      capPercent: null,
      issuedCount: 30,
    }),
    ticketClass({
      id: "cls-pameran",
      eventId: "pameran-lama",
      name: "Masuk",
      quantity: 10,
      facePrice: 75_000,
      perPersonLimit: 4,
      resaleAllowed: true,
      capPercent: 110,
      issuedCount: 10,
    }),
  );

  const konserOwned: Record<number, Special> = {};
  for (let index = 1; index <= 4; index += 1) konserOwned[index] = { state: "owned", holderId: "p-dewi" };
  konserOwned[5] = { state: "owned", holderId: "p-sari" };
  konserOwned[6] = { state: "listed", holderId: "p-sari", listingPrice: 550_000 };
  konserOwned[7] = { state: "held", heldForId: "p-sari", holdId: "hold-confirm-sari" };
  for (let index = 8; index <= 20; index += 1) konserOwned[index] = { state: "owned", holderId: "p-lain" };

  addClassTickets(db, "konser-utara", "cls-konser-reguler", "SRK-1", 100, konserOwned, yesterday);
  addClassTickets(db, "konser-utara", "cls-konser-vip", "SRK-2", 20, {}, yesterday);
  addClassTickets(db, "seminar-pagi", "cls-seminar", "SRK-3", 40, {}, yesterday);

  const festival: Record<number, Special> = {
    1: { state: "listed", holderId: "p-andi", listingPrice: 360_000 },
  };
  for (let index = 2; index <= 20; index += 1) festival[index] = { state: "owned", holderId: "p-lain" };
  addClassTickets(db, "festival-selatan", "cls-festival", "SRK-4", 20, festival, yesterday);

  addClassTickets(db, "turnamen-kampus", "cls-turnamen", "SRK-5", 30, { 1: { state: "owned", holderId: "p-sari" } }, yesterday);

  const pameran: Record<number, Special> = { 1: { state: "redeemed", holderId: "p-sari" } };
  for (let index = 2; index <= 10; index += 1) pameran[index] = { state: "redeemed", holderId: "p-lain" };
  addClassTickets(db, "pameran-lama", "cls-pameran", "SRK-6", 10, pameran, yesterday);

  db.holds.push({
    id: "hold-confirm-sari",
    personId: "p-sari",
    ticketIds: ["SRK-1007"],
    classId: "cls-konser-reguler",
    amount: 500_000,
    status: "confirming",
    kind: "primary",
    expiresAt: at(now, 24),
  });

  db.attempts.push(
    attempt("a1", "cls-konser-reguler", "step-up", 2, 2, "g-step", yesterday),
    attempt("a2", "cls-konser-reguler", "step-up", 2, 2, "g-step", yesterday),
    attempt("a3", "cls-konser-vip", "step-up", 1, 1, "g-step", yesterday),
    attempt("a4", "cls-konser-reguler", "limit", 4, 1, "g-cap", yesterday),
    attempt("a5", "cls-konser-reguler", "allow", 1, 1, null, yesterday),
    attempt("a6", "cls-konser-reguler", "allow", 2, 2, null, yesterday),
  );

  return db;
}
