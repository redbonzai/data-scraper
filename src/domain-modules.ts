import { AdminAccessModule } from "@domains/admin-access";
import { ComplianceModule } from "@domains/compliance";
import { ConnectorsModule } from "@domains/connectors";
import { CrawlingModule, CrawlingWorkerModule } from "@domains/crawling";
import { DataExchangeModule } from "@domains/data-exchange";
import { DiscoveryModule, DiscoveryWorkerModule } from "@domains/discovery";
import { EnrichmentModule } from "@domains/enrichment";
import { ExtractionModule, ExtractionWorkerModule } from "@domains/extraction";
import { JobsModule, JobsWorkerModule } from "@domains/jobs";
import { LeadsModule, LeadsWorkerModule } from "@domains/leads";
import { OutreachModule, OutreachWorkerModule } from "@domains/outreach";
import { PipelineModule } from "@domains/pipeline";
import { ProjectsModule } from "@domains/projects";
import { ReportingModule } from "@domains/reporting";

/** Every bounded context, registered by both the API and the worker. */
export const DOMAIN_MODULES = [
  AdminAccessModule,
  ProjectsModule,
  DiscoveryModule,
  CrawlingModule,
  ExtractionModule,
  LeadsModule,
  JobsModule,
  ComplianceModule,
  ReportingModule,
  PipelineModule,
  DataExchangeModule,
  ConnectorsModule,
  EnrichmentModule,
  OutreachModule,
];

/** Queue processors, schedulers and event handlers that only the worker runs. */
export const WORKER_MODULES = [
  DiscoveryWorkerModule,
  CrawlingWorkerModule,
  ExtractionWorkerModule,
  LeadsWorkerModule,
  JobsWorkerModule,
  OutreachWorkerModule,
];
