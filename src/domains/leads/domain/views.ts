import type { ContactPointType, Provenance, Segment } from "./company-draft.js";

export interface CompanySummary {
  id: string;
  name: string;
  domain: string | null;
  segment: Segment;
  country: string | null;
  city: string | null;
  region: string | null;
  personalData: "full" | "generic_inboxes_only";
  hasEmail: boolean;
  hasPhone: boolean;
  hiring: boolean;
  pipelineStage: string | null;
  projects: string[];
  firstFoundAt: Date;
}

export interface ContactPointView {
  id: string;
  type: ContactPointType;
  value: string;
  role: string | null;
  verified: boolean;
  suppressed: boolean;
  confidence: number;
  contactId: string | null;
  provenance: Provenance[];
}

export interface LocationView {
  id: string;
  line1: string | null;
  line2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string;
  lat: null;
  lng: null;
  isHq: boolean;
}

export interface HiringSignalView {
  id: string;
  roleTitle: string;
  pageId: string | null;
  url: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

export interface ContactSummary {
  id: string;
  companyId: string;
  companyName: string;
  name: string;
  title: string | null;
  country: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
  suppressed: boolean;
}

export interface ContactView extends ContactSummary {
  linkedinUrl: string | null;
  contactPoints: ContactPointView[];
  source: string;
  lawfulBasis: string;
  consent: { marketingEmail: string; recordedAt: Date | null };
  provenance: Provenance[];
  createdAt: Date;
}

export interface CompanyView extends CompanySummary {
  industry: null;
  sizeEstimate: null;
  description: string | null;
  lastExtractedAt: Date | null;
  locations: LocationView[];
  contactPoints: ContactPointView[];
  hiringSignals: HiringSignalView[];
  contacts: ContactSummary[];
  sources: { kind: string; ref: string; at: Date }[];
  cards: never[];
}

export interface CompanyFilter {
  q?: string;
  projectSlug?: string;
  segment?: Segment;
  country?: string;
  region?: string;
  hasEmail?: boolean;
  hasPhone?: boolean;
  hiring?: boolean;
  sort?: "name" | "firstFoundAt" | "-firstFoundAt";
}

export interface ContactFilter {
  q?: string;
  companyId?: string;
  country?: string;
  hasEmail?: boolean;
  suppressed?: boolean;
}
