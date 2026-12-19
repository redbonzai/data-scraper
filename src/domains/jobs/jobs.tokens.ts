export const JOB_POSTING_REPOSITORY = Symbol("JOB_POSTING_REPOSITORY");
/** Optional clock override (tests). Unbound in production, so the default applies. */
export const JOBS_CLOCK = Symbol("JOBS_CLOCK");
export const HIRING_CONTACT_REPOSITORY = Symbol("HIRING_CONTACT_REPOSITORY");
/** BullMQ queue with one job per posting whose hiring contact is to be found (job id = contact-<postingId>). */
export const HIRING_CONTACTS_QUEUE = "hiring-contacts";
export const COMPANY_JOB_READ_REPOSITORY = Symbol("COMPANY_JOB_READ_REPOSITORY");
/** BullMQ queue with one job per crawled site whose jobs are to be read (job id = company-jobs-<siteId>). */
export const COMPANY_JOBS_QUEUE = "company-jobs";
