import { AdminAccessModule } from "@domains/admin-access";
import { ComplianceModule } from "@domains/compliance";
import { ConnectorsModule } from "@domains/connectors";
import { CrawlingModule, CrawlingWorkerModule } from "@domains/crawling";
import { DataExchangeModule } from "@domains/data-exchange";
import { DiscoveryModule, DiscoveryWorkerModule } from "@domains/discovery";
import { EnrichmentModule } from "@domains/enrichment";
import { ExtractionModule, ExtractionWorkerModule } from "@domains/extraction";
import { LeadsModule, LeadsWorkerModule } from "@domains/leads";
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
  ComplianceModule,
  ReportingModule,
  PipelineModule,
  DataExchangeModule,
  ConnectorsModule,
  EnrichmentModule,
];

/** Queue processors, schedulers and event handlers that only the worker runs. */
export const WORKER_MODULES = [
  DiscoveryWorkerModule,
  CrawlingWorkerModule,
  ExtractionWorkerModule,
  LeadsWorkerModule,
];
