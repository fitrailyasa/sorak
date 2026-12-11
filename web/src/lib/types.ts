export type Role = "buyer" | "organizer" | "door" | "admin";

export type IdentityMethod = "face" | "linked-account";

export type TicketState = "issued" | "held" | "owned" | "listed" | "redeemed" | "sold";

export type HoldStatus = "open" | "paid" | "failed" | "expired" | "cancelled" | "confirming";

export type HoldKind = "primary" | "resale";

export type ScreenOutcome = "allow" | "step-up" | "limit";

export type HistoryType = "issued" | "purchased" | "listed" | "resale" | "redeemed";

export type Person = {
  id: string;
  phone: string;
  displayName: string;
  phoneVerified: boolean;
  identityVerified: boolean;
  identityMethod: IdentityMethod | null;
  roles: Role[];
  stepUpSatisfied: boolean;
};

export type PersonView = {
  id: string;
  phone: string;
  email?: string;
  displayName: string;
  phoneVerified: boolean;
  emailVerified?: boolean;
  identityVerified: boolean;
  roles: Role[];
};

export type EventRecord = {
  id: string;
  organizerId: string;
  name: string;
  description: string;
  venue: string;
  start: string;
  end: string;
  doorTime: string;
  artwork: string;
  saleOpen: string;
  saleClose: string;
  status: "draft" | "published";
};

export type TicketClass = {
  id: string;
  eventId: string;
  name: string;
  quantity: number;
  facePrice: number;
  perPersonLimit: number;
  resaleAllowed: boolean;
  capPercent: number | null;
  issuedCount: number;
};

export type Ticket = {
  id: string;
  ticketNumber: string;
  classId: string;
  eventId: string;
  state: TicketState;
  holderId: string | null;
  heldForId: string | null;
  mintAddress: string;
  listingPrice: number | null;
  holdId: string | null;
};

export type Hold = {
  id: string;
  personId: string;
  ticketIds: string[];
  classId: string;
  amount: number;
  status: HoldStatus;
  kind: HoldKind;
  expiresAt: string;
};

export type HistoryEntry = {
  id: string;
  ticketId: string;
  type: HistoryType;
  time: string;
  summary: string;
};

export type Attempt = {
  id: string;
  personId: string;
  classId: string;
  requestedQuantity: number;
  outcome: ScreenOutcome;
  allowedQuantity: number;
  groupId: string | null;
  time: string;
};

export type Session = {
  id: string;
  personId: string;
  expiresAt: string;
};

export type OtpChallenge = {
  phone: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
};

export type Db = {
  version: number;
  people: Person[];
  events: EventRecord[];
  classes: TicketClass[];
  tickets: Ticket[];
  holds: Hold[];
  history: HistoryEntry[];
  attempts: Attempt[];
  sessions: Session[];
  otps: OtpChallenge[];
};

export type SalePhase = "upcoming" | "open" | "closed" | "soldout";

export type ClassView = {
  id: string;
  name: string;
  facePrice: number;
  perPersonLimit: number;
  resaleAllowed: boolean;
  capPercent: number | null;
  maxResalePrice: number | null;
  quantity: number;
  issuedCount: number;
  remaining: number;
  sold: number;
  held: number;
  listed: number;
  redeemed: number;
  phase: SalePhase;
  ownedByViewer: number | null;
};

export type ListingView = {
  ticketId: string;
  ticketNumber: string;
  classId: string;
  className: string;
  price: number;
  sellerName: string;
  mine: boolean;
};

export type EventCard = {
  id: string;
  name: string;
  venue: string;
  start: string;
  lowestFacePrice: number;
  soldOut: boolean;
  phase: SalePhase;
  hasImage?: boolean;
};

export type PublicEvent = {
  id: string;
  name: string;
  description: string;
  venue: string;
  artwork: string;
  start: string;
  end: string;
  doorTime: string;
  saleOpen: string;
  saleClose: string;
  classes: ClassView[];
  listings: ListingView[];
};

export type ScreenResult = {
  outcome: ScreenOutcome;
  allowedQuantity: number;
  message: string;
  attemptId: string;
};

export type HoldView = {
  id: string;
  status: HoldStatus;
  kind: HoldKind;
  amount: number;
  platformFee?: number;
  total?: number;
  quantity: number;
  className: string;
  eventName: string;
  eventId: string;
  expiresAt: string;
  ticketNumbers: string[];
};

export type TicketView = {
  id: string;
  ticketNumber: string;
  state: TicketState;
  confirming: boolean;
  eventId: string;
  eventName: string;
  classId: string;
  className: string;
  facePrice: number;
  holderName: string;
  listingPrice: number | null;
  maxResalePrice: number | null;
  resaleAllowed: boolean;
  doorTime: string;
  eventStart: string;
  eventEnd: string;
  mintAddress: string;
  holdId: string | null;
  codeState: "early" | "hidden" | "live" | "redeemed" | "past";
  codePayload?: string | null;
  codeExpiresAt?: string | null;
  sold?: boolean;
  payoutStatus?: "owed" | "sent" | null;
  payoutAmount?: number | null;
};

export type TicketDetail = TicketView & {
  authenticity: string;
  history: { type: HistoryType; time: string; summary: string }[];
};

export type DoorCode = {
  payload: string;
  fallback: string;
  expiresAt: string;
  signer?: string;
};

export type DevnetCopy = {
  cluster: string;
  mint: string;
  tokenAccount: string;
  signature: string;
  state: string;
  explorer: string;
  transaction: string;
};

export type TicketProof = {
  programId: string;
  cluster: string;
  ticketAccount: string;
  mint: string;
  chainState: string | null;
  recordState: string;
  matches: boolean;
  signer: string;
  devnet: DevnetCopy | null;
  devnetStatus: "off" | "pending" | "ready" | "unfunded";
  devnetPayer: string | null;
};

export type ScanDecision = "admit" | "already_used" | "expired" | "wrong_event" | "not_valid";

export type ScanResponse = {
  result: ScanDecision;
  holderName: string | null;
  className: string | null;
  ticketNumber: string | null;
  eventName?: string | null;
};

export type ClassInput = {
  name: string;
  quantity: number;
  facePrice: number;
  perPersonLimit: number;
  resaleAllowed: boolean;
  capPercent: number | null;
};

export type EventInput = {
  name: string;
  description: string;
  venue: string;
  start: string;
  end: string;
  doorTime: string;
  artwork: string;
  saleOpen: string;
  saleClose: string;
  classes: ClassInput[];
};

export type OrganizerEvent = EventRecord & {
  classes: TicketClass[];
};

export type Overview = {
  event: EventRecord;
  classes: ClassView[];
  risk: {
    suspiciousAttempts: number;
    groups: number;
    allowed: number;
    steppedUp: number;
    limited: number;
    sentence: string;
  };
};
